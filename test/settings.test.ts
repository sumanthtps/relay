import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { firstOut, pace } from '../src/shared/pace'
import { shouldStayAwake } from '../src/shared/awake'
import { pickDia } from '../src/core/dia/model'
import { CLAUDE_CATALOG, FALLBACK_CODEX_CATALOG } from '../src/core/catalog'
import { Relay } from '../src/core/relay'
import { RelayDb } from '../src/core/db'
import type { ApprovalRequest, EngineId, EngineStatus } from '../src/shared/types'

const min = 60_000, now = 1_800_000_000_000

describe('pace', () => {
  const at = (used: number, ago: number) => ({ used, at: now - ago * min })
  it('says when a plan runs out before its reset', () => {
    // 30% in the last hour, 40% left: 80 minutes.
    const p = pace('claude', '5-hour', [at(30, 60), at(45, 30), at(60, 0)], 60, now + 150 * min, now)
    expect(p).toMatchObject({ known: true, out: now + 80 * min })
  })
  it('says it lasts when the reset comes first, and when nothing was used', () => {
    expect(pace('claude', '5-hour', [at(30, 60), at(60, 0)], 60, now + 60 * min, now)).toMatchObject({ known: true, out: null })
    expect(pace('codex', '5-hour', [at(60, 50)], 60, now + 200 * min, now)).toMatchObject({ known: true, out: null })
  })
  it('counts from the last reset, and measures an old reading from the start of the hour', () => {
    expect(pace('claude', '5-hour', [at(90, 55), at(0, 20), at(20, 0)], 20, now + 280 * min, now).out).toBe(now + 80 * min)
    expect(pace('claude', '5-hour', [at(40, 200), at(70, 0)], 70, now + 100 * min, now).out).toBe(now + 60 * min)
  })
  it('does not guess from a few minutes', () => {
    expect(pace('claude', '5-hour', [at(10, 5), at(30, 0)], 30, now + 200 * min, now)).toMatchObject({ known: false, out: null })
    expect(pace('codex', 'Weekly', [at(10, 60), at(30, 0)], 30, now + 9000 * min, now).known).toBe(false)
  })
  it('puts the earliest one first', () => {
    const a = pace('claude', '5-hour', [at(30, 60)], 60, now + 150 * min, now), b = pace('codex', '5-hour', [at(20, 60)], 80, now + 150 * min, now)
    expect(firstOut([a, b])?.engine).toBe('codex')
    expect(firstOut([])).toBeNull()
  })
})

it('keeps the Mac awake only while work runs, and on battery only when asked', () => {
  expect([shouldStayAwake('power', true, false), shouldStayAwake('power', true, true), shouldStayAwake('always', true, true)]).toEqual([true, false, true])
  expect([shouldStayAwake('always', false, false), shouldStayAwake('never', true, false)]).toEqual([false, false])
})

describe('Dia’s model', () => {
  const catalog = [...CLAUDE_CATALOG, ...FALLBACK_CODEX_CATALOG]
  const status = (over: Partial<Record<EngineId, Partial<EngineStatus>>>) => (e: EngineId) => ({ signedIn: true, state: 'available', resetsAt: null, ...over[e] }) as EngineStatus
  it('uses the model that was picked', () => {
    expect(pickDia({ model: 'opus', out: 'other' }, catalog, status({}))).toMatchObject({ engine: 'claude', model: 'opus' })
    expect(pickDia({ model: 'opus', out: 'other' }, catalog, status({})).moved).toBeUndefined()
  })
  it('moves to the other plan’s light model and says why, or waits', () => {
    const used = status({ codex: { state: 'exhausted', resetsAt: now } })
    expect(pickDia({ model: 'gpt-6.2-astra', out: 'other' }, catalog, used)).toMatchObject({ engine: 'claude', model: 'haiku', moved: { why: expect.stringContaining('ChatGPT plan is used up') } })
    expect(() => pickDia({ model: 'gpt-6.2-astra', out: 'wait' }, catalog, used)).toThrow('used up until')
    expect(() => pickDia({ model: 'gpt-6-luna', out: 'other' }, catalog, status({ codex: { state: 'exhausted' }, claude: { state: 'exhausted' } }))).toThrow('used up')
  })
  it('falls back to Luna when the picked model no longer exists', () => {
    expect(pickDia({ model: 'gone', out: 'other' }, catalog, status({})).model).toBe('gpt-6-luna')
  })
})

describe('credits', () => {
  let dir: string, relay: Relay
  const asks: ApprovalRequest[] = []
  vi.setConfig({ testTimeout: 30_000 })
  afterAll(() => vi.resetConfig())
  beforeEach(async () => {
    asks.length = 0
    dir = mkdtempSync(join(tmpdir(), 'relay-credits-'))
    const db = new RelayDb(join(dir, 'relay.db'))
    db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), failover: false, onboarded: true })
    db.close()
    relay = new Relay(dir)
    await relay.init()
  })
  afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  const usedUp = () => {
    relay.engines.recordClaudeRateLimit({ status: 'rejected', resetsAt: Date.now() + 3_600_000, limitType: 'five_hour', utilization: 1 })
    relay.engines.recordClaudeOverage({ status: 'allowed', reason: null, using: false })
  }
  const answer = (pick: number) => relay.on('approval', (r: ApprovalRequest) => { asks.push(r); setTimeout(() => relay.answerQuestions(r.id, [[r.questions![0].options[pick].label]])) })
  const chat = () => relay.createSession({ projectId: null, mode: 'off', model: 'haiku', effort: 'low' })
  const last = (id: string) => relay.sessionDetail(id).messages.findLast((m) => m.role === 'assistant')!

  it('asks before spending, and spends nothing on a no', async () => {
    usedUp()
    answer(1)
    const s = chat()
    await relay.send(s.id, 'hello')
    expect(asks[0].questions![0]).toMatchObject({ question: expect.stringContaining('Your Claude plan is used up'), options: [{ label: 'Use up to $5' }, { label: 'Wait' }] })
    expect(last(s.id).content).toContain('No credits were used')
  })
  it('asks once, then again when the amount is spent', async () => {
    usedUp()
    answer(0)
    const s = chat()
    await relay.send(s.id, 'EXTRA_USAGE one')
    await relay.send(s.id, 'EXTRA_USAGE two')
    expect(asks).toHaveLength(1)
    await relay.send(s.id, 'EXTRA_USAGE three')
    expect(asks).toHaveLength(2)
    expect(asks[1].questions![0].question).toContain('That used about $6')
  })
  it('notices extra usage that began during a reply, and asks before the next one', async () => {
    answer(1)
    const s = chat()
    await relay.send(s.id, 'EXTRA_USAGE one')
    expect(last(s.id).content).toBe('Paid with credits')
    expect(relay.engines.statusOf('claude').state).toBe('exhausted')
    await relay.send(s.id, 'two')
    expect(asks).toHaveLength(1)
  })
  it('never spends for work in the background', async () => {
    usedUp()
    answer(0)
    const res = await relay.oneShot({ engine: 'claude', model: 'haiku', effort: 'low', prompt: 'digest' })
    expect(res.ok).toBe(false)
    expect(asks).toHaveLength(0)
  })
  it('stops cleanly while the question is open', async () => {
    usedUp()
    const s = chat(), sent = relay.send(s.id, 'hello')
    await vi.waitFor(() => expect(relay.pendingApprovals()).toHaveLength(1))
    expect(relay.working()).toBe(false)
    relay.stop(s.id)
    await sent
    expect(relay.pendingApprovals()).toHaveLength(0)
  })
  it('gives run-out times for both plans from what was saved', () => {
    expect(relay.limitPace().map((p) => `${p.engine} ${p.label}`)).toEqual(expect.arrayContaining(['codex 5-hour', 'codex Weekly']))
  })
})
