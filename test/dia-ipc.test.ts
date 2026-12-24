import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Relay } from '../src/core/relay'
import { diaApi } from '../src/main/dia'
import { DiaLight } from '../src/main/dia-light'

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
  desktopCapturer: {}, screen: {},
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
    db: { kvGet: () => undefined, kvSet: vi.fn() }
  }
  const emit = vi.fn()
  const emitTo = vi.fn()
  const api = diaApi(relay as unknown as Relay, emit, emitTo, { trust: vi.fn(), untrust: vi.fn() })
  return { api, emit, emitTo, relay }
}

describe('Dia voice in the main process', () => {
  it('starts a call only for the light', async () => {
    const { api } = controller()
    await expect(api.diaLiveStart('call', 'm=audio ', 100)).rejects.toThrow('Open Dia to talk')
    expect(fake.calls).toHaveLength(0)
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

describe('sending a draft from Dia daily', () => {
  const setup = (held: boolean, busy = false) => {
    const { api, relay } = controller()
    let item: any = { id: 'a', title: 'Answer Leah', source: 'gmail', url: '', status: 'open' }
    Object.assign(relay.dia.store, { get: () => item, put: (_: string, x: any) => { item = x } })
    const runs: any[] = []
    vi.spyOn(DiaLight.prototype, 'busy', 'get').mockReturnValue(busy)
    vi.spyOn(DiaLight.prototype, 'runs').mockImplementation(() => runs)
    const from = vi.spyOn(DiaLight.prototype, 'from').mockImplementation(async () => { runs.unshift({ id: 'r', ok: true, say: 'Sent.', steps: [{ app: 'Mail', say: 'Send', ...(held ? { held } : {}) }] }) })
    return { api, from, item: () => item }
  }
  it('shows proof only after the user agreed to the send', async () => {
    const agreed = setup(true)
    await agreed.api.diaSendDraft('a', 'Tuesday works.')
    expect(agreed.item()).toMatchObject({ status: 'open', proof: { text: 'Sent.' } })
    const never = setup(false)
    await never.api.diaSendDraft('a', 'Tuesday works.')
    expect(never.item().proof).toBeUndefined()
  })
  it('never slips a draft into a task that is already running', async () => {
    const { api, from, item } = setup(true, true)
    await expect(api.diaSendDraft('a', 'Tuesday works.')).rejects.toThrow('Dia is busy')
    expect(from).not.toHaveBeenCalled()
    expect(item().draft).toBe('Tuesday works.')
  })
})
