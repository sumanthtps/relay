import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const chats = [
  { id: 'a', projectId: 'pa', parentId: null },
  { id: 'b', projectId: 'pb', parentId: null },
  { id: 'c', projectId: 'pc', parentId: null }
]
const plan = { id: 'plan-a', sessionId: 'a', status: 'done' }
const detail = (id: string) => ({
  session: chats.find((x) => x.id === id) ?? null,
  plans: id === 'a' ? [plan] : [],
  messages: [], events: [], approvals: []
})
let saved: { sessionId: string; planId: string | null }
let delay: Promise<ReturnType<typeof detail>> | undefined
let lookup: typeof plan | null
let call: ReturnType<typeof vi.fn>
const load = () => import('../src/renderer/src/store')
beforeEach(() => {
  vi.resetModules()
  saved = { sessionId: 'a', planId: plan.id }
  delay = undefined
  lookup = plan
  call = vi.fn(async (action: string, arg?: unknown) => {
    if (action === 'state') return { sessions: chats, settings: {}, projects: [], engines: [], catalog: [], approvals: [] }
    if (action === 'sessionDetail') return arg === 'a' && delay ? delay : detail(arg as string)
    if (action === 'recentPlans' || action === 'schedules') return []
    if (action === 'lastView') return saved
    if (action === 'setLastView') saved = arg as typeof saved
    if (action === 'getPlan') return lookup
    return null
  })
  vi.stubGlobal('window', { relay: { call } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

describe('navigation state', () => {
  it('restores the saved thread through two independent startups without replacing it', async () => {
    for (let i = 0; i < 2; i++) {
      vi.resetModules()
      const store = await load()
      await store.loadState()
      expect(store.getState()).toMatchObject({ currentSessionId: 'a', openPlanId: plan.id, pane: 'panel' })
    }
    expect(call.mock.calls.some(([method]) => method === 'setLastView')).toBe(false)
  })

  it('ignores a saved session that is not present on startup', async () => {
    saved = { sessionId: 'missing', planId: plan.id }
    const store = await load()
    await store.loadState()
    expect(store.getState()).toMatchObject({ currentSessionId: null, openPlanId: null })
    expect(call.mock.calls.some(([method]) => method === 'sessionDetail')).toBe(false)
  })

  it('keeps a newer chat selection when an older open-thread request resolves late', async () => {
    const store = await load()
    await store.loadState(undefined, false)
    let finish!: (d: ReturnType<typeof detail>) => void
    delay = new Promise((resolve) => { finish = resolve })
    const first = store.openThread('a', plan.id)
    await store.openSession('b')
    finish(detail('a'))
    await first
    expect(store.getState()).toMatchObject({ currentSessionId: 'b', openPlanId: null, currentProjectId: 'pb' })
    expect(saved).toEqual({ sessionId: 'b', planId: null })
  })

  it('skips deleted history rather than adding its thread to a different session', async () => {
    const store = await load()
    await store.loadState(undefined, false)
    await store.openSession('c')
    await store.openThread('a', plan.id)
    await store.openSession('b')
    store.set({ sessions: store.getState().sessions.filter((x) => x.id !== 'a') })
    store.goBack()
    expect(store.getState()).toMatchObject({ currentSessionId: 'c', openPlanId: null })
  })

  it('treats missing or unmatched detached links as unavailable without restoring main view', async () => {
    const store = await load()
    lookup = null
    await expect(store.loadDetachedThread(plan.id)).resolves.toBeNull()
    lookup = { ...plan, sessionId: 'b' }
    await expect(store.loadDetachedThread(plan.id)).resolves.toBeNull()
    lookup = plan
    await expect(store.loadDetachedThread(plan.id)).resolves.toEqual(plan)
    expect(call.mock.calls.some(([method]) => method === 'lastView' || method === 'setLastView')).toBe(false)
  })
})
