import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Relay } from '../src/core/relay'
import { diaApi } from '../src/main/dia'

const fake = vi.hoisted(() => ({
  open: vi.fn(async () => ''),
  resolve: vi.fn(async () => '/synthetic/Calculator.app'),
  spawn: vi.fn(),
  calls: [] as { stopped: boolean; ended: (reason: string) => void }[]
}))
vi.mock('../src/core/dia/realtime', () => ({ DiaCall: class {
  stopped = false
  constructor(_bin: string, readonly ended: (reason: string) => void) { fake.calls.push(this) }
  async answer() { return 'answer' }
  stop() { this.stopped = true }
} }))
vi.mock('node:child_process', async (actual) => ({ ...await actual<typeof import('node:child_process')>(), spawn: fake.spawn }))
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => '/synthetic/home' },
  desktopCapturer: { getSources: async () => [{ id:'screen:1:0', display_id:'1',name:'Synthetic display' }] },
  screen: { getAllDisplays: () => [{id:1}] },
  shell: { openPath: fake.open },
  powerMonitor: { on: vi.fn() },
  globalShortcut: { register: vi.fn(), isRegistered: () => false, unregister: vi.fn() },
  systemPreferences: {},
  Tray: class { setTitle() {} setToolTip() {} setContextMenu() {} destroy() {} },
  Menu: { buildFromTemplate: vi.fn() }, nativeImage: { createEmpty: vi.fn() }, BrowserWindow: class {}, dialog: {}, Notification: class {}
}))
vi.mock('../src/core/dia/apps', () => ({ findApplication: fake.resolve }))

beforeEach(() => { vi.clearAllMocks(); fake.calls.length = 0 })

function controller() {
  const relay = {
    on: vi.fn(),
    dataDir: mkdtempSync(join(tmpdir(), 'dia-ipc-')),
    engines: { codexCli: { path: '/synthetic/codex' }, statusOf: vi.fn((_engine: string) => ({ signedIn: true })) },
    dia: { store: { settings: {}, all: () => [] }, recording: '', changed: vi.fn() },
    oneShot: vi.fn(async (_request: { signal?: AbortSignal; tools?: boolean; prompt: string }) => ({ ok:true, text:JSON.stringify({
      kind:'open_app', value:'Calculator', explanation:'Open the test app'
    }) }))
  }
  const emit = vi.fn()
  const emitTo = vi.fn()
  const api = diaApi(relay as unknown as Relay, emit, emitTo, { trust: vi.fn(), untrust: vi.fn() })
  return { api, emit, emitTo, relay }
}

async function suggest(api: ReturnType<typeof diaApi>, sender: number) {
  const proposal = await api.diaSuggest('Open the test app', '/9j/synthetic', false, 'haiku', sender)
  if (!('review' in proposal) || !proposal.review) throw Error('Expected a review token')
  return proposal.review.id
}

describe('Dia main-process review and capture ownership', () => {
  it('binds availability and approval to the sharing renderer, consuming the token once', async () => {
    const {api,relay} = controller()
    await api.diaShare('screen:1:0', 100)
    await expect(suggest(api,101)).rejects.toThrow('this Dia panel')
    expect(relay.oneShot).not.toHaveBeenCalled()
    const id = await suggest(api,100)
    api.diaInterrupt(101)
    await expect(api.diaApply(id,101)).rejects.toThrow('another Dia panel')
    expect(fake.open).not.toHaveBeenCalled()
    await expect(api.diaApply(id,100)).resolves.toBe(true)
    await expect(api.diaApply(id,100)).rejects.toThrow('stale')
    expect(fake.open).toHaveBeenCalledTimes(1)
  })

  it('invalidates an old proposal on capture takeover and notifies only the former owner', async () => {
    const {api,emit,emitTo} = controller()
    await api.diaShare('screen:1:0',100)
    const id = await suggest(api,100)
    await api.diaShare('screen:1:0',101)
    expect(emitTo).toHaveBeenCalledExactlyOnceWith(100,'dia-paused',null)
    expect(emit).not.toHaveBeenCalled()
    await expect(api.diaApply(id,100)).rejects.toThrow('stale')
    api.diaPauseIfOwner(100)
    const next = await suggest(api,101)
    api.diaPauseIfOwner(101)
    expect(emitTo).toHaveBeenLastCalledWith(101,'dia-paused',null)
    await expect(api.diaApply(next,101)).rejects.toThrow('stale')
    expect(fake.open).not.toHaveBeenCalled()
  })

  it('lets only the sharing window start or end live voice, and ends it with the share', async () => {
    const { api, emitTo } = controller()
    const offer = 'm=audio m=video '
    await expect(api.diaLiveStart('call', offer, 100)).rejects.toThrow('Share a window')
    await api.diaShare('screen:1:0', 100)
    await expect(api.diaLiveStart('call', offer, 101)).rejects.toThrow('Share a window')
    await expect(api.diaLiveStart('call', 'm=audio ', 100)).rejects.toThrow('media tracks')
    await expect(api.diaLiveStart('call', offer, 100)).resolves.toBe('answer')
    await expect(api.diaLiveStart('again', offer, 100)).rejects.toThrow('other audio')
    await expect(api.diaListen('voice', '0', randomUUID(), 100)).rejects.toThrow('Audio unavailable')
    api.diaLiveEnd('call', 101)
    expect(fake.calls[0].stopped).toBe(false)
    api.diaPauseIfOwner(100)
    expect(fake.calls[0].stopped).toBe(true)

    await api.diaShare('screen:1:0', 100)
    await api.diaLiveStart('next', offer, 100)
    fake.calls[1].ended('Dropped')
    expect(emitTo).toHaveBeenLastCalledWith(100, 'dia-live-ended', { id: 'next', reason: 'Dropped' })
    api.diaLiveEnd('next', 100)
  })

  it('finalizes local speech on stop and delivers the command only to its requesting window', async () => {
    const { api, emit, emitTo } = controller()
    const helper = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    fake.spawn.mockReturnValueOnce(helper)
    const token = randomUUID()

    await api.diaListen('voice', '0', token, 100)
    helper.stdout.write('READY\n')
    expect(emitTo).toHaveBeenLastCalledWith(100, 'dia-voice-ready', { token })

    api.diaStopVoice(token, false, 101)
    expect(helper.stdin.writableEnded).toBe(false)
    api.diaStopVoice(token, true, 100)
    helper.stdout.write('You: Open Calculator.\n')
    helper.emit('close', 0)

    expect(emitTo).toHaveBeenLastCalledWith(100, 'dia-voice-result', {
      token, text: 'Open Calculator.', error: '', cancelled: false
    })
    expect(emit).not.toHaveBeenCalled()
  })

  it('discards finalized speech after its owner cancels', async () => {
    const { api, emitTo } = controller()
    const helper = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    fake.spawn.mockReturnValueOnce(helper)
    const token = randomUUID()

    await api.diaListen('voice', '0', token, 100)
    api.diaStopVoice(token, false, 100)
    helper.stdout.write('You: Open Calculator.\n')
    helper.emit('close', 0)

    expect(emitTo).toHaveBeenLastCalledWith(100, 'dia-voice-result', { token, text: '', error: '', cancelled: true })
  })
})

describe('Dia text answers', () => {
  it('passes bounded conversation to the available provider without images or tools', async () => {
    const { api, relay } = controller()
    relay.engines.statusOf.mockImplementation((engine) => ({ signedIn: engine === 'claude' }))
    relay.oneShot.mockResolvedValueOnce({ ok: true, text: '**A useful answer**' })
    const result = await api.diaAnswer('Make it shorter', [{ prompt: 'Write a draft', reply: 'The first draft' }], 'gpt-6-luna', 100)
    expect(result).toEqual({ engine: 'claude', model: 'haiku', reply: '**A useful answer**' })
    expect(relay.oneShot).toHaveBeenCalledWith(expect.objectContaining({
      tools: false, prompt: expect.stringContaining('The first draft')
    }))
    expect(relay.oneShot.mock.calls[0][0]).not.toHaveProperty('images')
    await expect(api.diaAnswer('x'.repeat(8001), [], 'haiku', 100)).rejects.toThrow()
    expect(relay.oneShot).toHaveBeenCalledTimes(1)
  })

  it('ignores cancellation from another renderer and drops late output after its owner stops', async () => {
    const { api, relay } = controller()
    let finish!: (result: { ok: boolean; text: string }) => void
    relay.oneShot.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const answer = api.diaAnswer('What is next?', [], 'haiku', 100)
    const request = relay.oneShot.mock.calls[0][0]
    api.diaCancelAnswer(101)
    expect(request.signal?.aborted).toBe(false)
    api.diaCancelAnswer(100)
    expect(request.signal?.aborted).toBe(true)
    finish({ ok: true, text: 'Late answer' })
    await expect(answer).resolves.toBeNull()
  })
})
