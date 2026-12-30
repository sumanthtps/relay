import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RelayDb } from '../src/core/db'
import { Relay } from '../src/core/relay'
import { lookBack } from '../src/core/week'
import { focusLine, holds, holdsSession, overLine } from '../src/shared/focus'
import { shareText, weekStart } from '../src/shared/week'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
let dir = '', relay: Relay, projectId = '', chat = ''
const over = vi.fn()
const thread = (id: string, o: any = {}) => relay.db.savePlan({ id, sessionId: chat, version: 1, title: id, status: 'done', planningUsage: null, withinBudget: true, autoApprove: false, createdAt: Date.now(), finishedAt: Date.now(), rows: [{ id: 'r', title: id, status: o.status ?? 'done', dependsOn: [], attempts: 1, resultSummary: o.said ?? 'Done.' }], ...o } as any)
const use = (o: any) => relay.db.addUsage({ sessionId: chat, projectId, subtaskId: null, kind: null, engine: 'claude', model: 'sonnet', tier: 'mid', input: 0, output: 1000, cacheRead: 0, cacheWrite: 0, heavyEq: 1, role: 'direct', ...o })

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'thunder-focus-'))
  mkdirSync(join(dir, 'shop'))
  const db = new RelayDb(join(dir, 'relay.db'))
  db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
  db.close()
  relay = new Relay(dir)
  await relay.init()
  projectId = relay.db.addProject(join(dir, 'shop')).id
  chat = relay.db.createSession({ projectId, title: 'Shop work', mode: 'auto', model: 'sonnet', engine: 'claude', effort: 'medium' } as any).id
  over.mockReset(); relay.on('focus-over', over)
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

describe('focus time', () => {
  it('counts what waited and what finished, and ends once', () => {
    thread('Old', { finishedAt: Date.now() - 60_000 })
    relay.focusTime.start(30)
    thread('Draft', { status: 'draft', finishedAt: undefined, rows: [] })
    thread('Later', { status: 'draft', finishedAt: undefined, rows: [] })
    thread('Fine')
    relay.focusTime.miss('Checks failed'); relay.focusTime.miss('Checks failed')
    expect(relay.focusTime.end()).toEqual({ byHand: true, waiting: 2, finished: 1, missed: ['Checks failed'] })
    expect(relay.focusTime.end()).toBeNull()
    expect(over).toHaveBeenCalledTimes(1)
  })
  it('leaves out what was put off before it began', () => {
    thread('Draft', { status: 'draft', finishedAt: undefined, rows: [] })
    relay.focusTime.start(null, { 'p:Draft:draft': Date.now() + 60_000 })
    expect(relay.focusTime.end()!.waiting).toBe(0)
  })
  it('ends by the clock, and only then', () => {
    const f = relay.focusTime.start(30)
    relay.focusTime.tick(f.until! - 1); expect(over).not.toHaveBeenCalled()
    relay.focusTime.tick(f.until!); expect(over).toHaveBeenCalledWith(expect.objectContaining({ byHand: false }))
    relay.focusTime.start(null); relay.focusTime.tick(Date.now() + 9e9); expect(relay.focusTime.get()).not.toBeNull()
    expect(() => relay.focusTime.start(0)).toThrow()
  })
  it('never holds Dia, who works in front of the person', () => {
    const f = { since: 0, until: null, later: {}, missed: [] }
    expect([holds(f, { source: 'dia' }), holds(f, { source: 'chat' }), holds(null, { source: 'chat' })]).toEqual([false, true, false])
    expect([holdsSession(f, { title: 'Dia · Book', projectId: null }), holdsSession(f, { title: 'Book', projectId: null })]).toEqual([false, true])
  })
  it('says it in plain words', () => {
    expect(overLine({ waiting: 1, finished: 2, missed: [] })).toBe('1 thing needs you, 2 threads finished.')
    expect(overLine({ waiting: 0, finished: 0, missed: [] })).toBe('Nothing came up.')
    expect(focusLine({ since: 0, until: null, later: {}, missed: [] }, 3)).toBe('Focus time · 3 held')
  })
})

describe('the weekly look back', () => {
  it('sorts the week into finished and failed, with the reason', () => {
    const before = weekStart(Date.now()) - 1000
    thread('Search'); thread('Pay', { status: 'failed', said: '**The tests** did not pass.\nMore.' }); thread('Draft', { status: 'draft', finishedAt: undefined, rows: [] }); thread('Old', { finishedAt: before })
    const now = lookBack(relay), last = lookBack(relay, -1)
    expect(now.done.map((t) => t.title)).toEqual(['Search'])
    expect(now.failed.map((t) => [t.title, t.why, t.from])).toEqual([['Pay', 'The tests did not pass.', 'shop']])
    expect(last.done.map((t) => t.title)).toEqual(['Old'])
    expect(last.end).toBe(now.start)
  })
  it('shares out what each plan was used for', () => {
    thread('Search')
    use({ subtaskId: 'Search/r', output: 3000 }); use({ output: 1000 }); use({ engine: 'codex', model: 'nobody-knows', output: 10 }); use({ sessionId: 'gone', output: 4000 })
    relay.db.addLimitSnapshot('claude', 'Weekly', 41, null, true); relay.db.addLimitSnapshot('claude', 'Weekly', 63, null, true); relay.db.addLimitSnapshot('claude', '5-hour', 99, null, true)
    const w = lookBack(relay)
    expect(w.plans.map((p) => p.engine)).toEqual(['claude', 'codex'])
    expect(w.plans[0]!.peak).toBe(63)
    expect(w.plans[0]!.top.map((u) => [u.title, u.share])).toEqual([['Deleted chats and threads', 0.5], ['Search', 0.375], ['Shop work', 0.125]])
    expect(w.plans[1]!.top[0]!.share).toBe(1)
    expect(lookBack(relay, -1).plans).toEqual([])
  })
  it('starts on Monday, also across a clock change', () => {
    expect(new Date(weekStart(new Date(2026, 11, 27, 23).getTime())).getDate()).toBe(21)
    expect(new Date(weekStart(new Date(2026, 11, 28).getTime())).getDate()).toBe(28)
    expect(new Date(weekStart(new Date(2026, 9, 28).getTime(), -1)).getHours()).toBe(0)
    expect([shareText(0.004), shareText(0.375)]).toEqual(['<1%', '38%'])
  })
})
