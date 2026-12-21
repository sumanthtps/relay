import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Relay } from '../src/core/relay'
import { diaApi } from '../src/main/dia'

const fake = vi.hoisted(() => ({
  open: vi.fn(async () => ''),
  resolve: vi.fn(async () => '/synthetic/Calculator.app')
}))
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => '/synthetic/home' },
  desktopCapturer: { getSources: async () => [{ id:'screen:1:0', display_id:'1',name:'Synthetic display' }] },
  screen: { getAllDisplays: () => [{id:1}] },
  shell: { openPath: fake.open },
  powerMonitor: { on: vi.fn() },
  globalShortcut: { register: vi.fn(), isRegistered: () => false, unregister: vi.fn() },
  systemPreferences: {},
  Tray: class {}, Menu: {}, nativeImage: {}, BrowserWindow: class {}, dialog: {}, Notification: class {}
}))
vi.mock('../src/core/dia/apps', () => ({ findApplication: fake.resolve }))
vi.mock('../src/core/dia/realtime', () => ({ DiaCall: class {} }))

beforeEach(() => vi.clearAllMocks())

function controller() {
  const relay = {
    on: vi.fn(),
    dia: { store: { settings: {} }, recording: '' },
    oneShot: vi.fn(async () => ({ ok:true, text:JSON.stringify({
      kind:'open_app', value:'Calculator', explanation:'Open the test app'
    }) }))
  }
  const emit = vi.fn()
  const emitTo = vi.fn()
  const api = diaApi(relay as unknown as Relay, emit, emitTo)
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
})
