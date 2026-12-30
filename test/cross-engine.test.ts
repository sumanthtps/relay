import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Relay } from '../src/core/relay'
import { askedEngine, parsePlan, toSubtasks } from '../src/core/planner'
import { routePlan, routeSubtask, type RouteContext } from '../src/core/router'
import { CLAUDE_CATALOG, FALLBACK_CODEX_CATALOG } from '../src/core/catalog'
import type { EngineId, PlanSubtask } from '../src/shared/types'

const step = (o: Partial<PlanSubtask> = {}): PlanSubtask => ({ id: 's1', title: 't', kind: 'edit_small', goal: 'g', inputs: [], dependsOn: [], toolsNeeded: [], difficulty: 3, acceptance: '', suggestedTier: 'mid', ...o })
const ctx = (o: Partial<RouteContext> = {}): RouteContext => ({
  catalog: [...CLAUDE_CATALOG, ...FALLBACK_CODEX_CATALOG],
  engines: [{ engine: 'claude', state: 'available', usedPercent: 10 }, { engine: 'codex', state: 'available', usedPercent: 10 }],
  rules: [], preferEngine: 'claude', ...o
})
const LEADS = [['claude', 'sonnet', 'codex', 'gpt-6.2-sol'], ['codex', 'gpt-6.2-sol', 'claude', 'sonnet']] as [EngineId, string, EngineId, string][]

describe('naming a tool', () => {
  it.each([
    ['Ask Codex to fix the login', 'codex'], ['Fix the header, then let Claude review it', 'claude'], ['Please use codex for this', 'codex'],
    ['Fix the login. Use Codex.', 'codex'], ['can you get Claude Code to write the tests', 'claude'],
    ['Fix sign-in with Codex', null], ["Don't use Codex", null], ['Explain how Codex is started', null], ['Use Codex limits in the chart', null], ['Ask Claude to write it and ask Codex to review it', null]
  ])('%s', (text, engine) => expect(askedEngine(text)).toBe(engine))

  it('carries the tool the planner was asked for through to the step', () => {
    const raw = { title: 'T', needs_plan: true, direct_answer: null, subtasks: [{ id: 'a', title: 'A', kind: 'edit_small', goal: 'g', difficulty: 3, engine: 'codex' }, { id: 'b', title: 'B', kind: 'edit_small', goal: 'g', difficulty: 3, engine: 'either' }] }
    const steps = toSubtasks(parsePlan(raw))
    expect(steps.map((s) => s.askedEngine)).toEqual(['codex', undefined])
    expect(routeSubtask(steps[0]!, ctx())).toMatchObject({ engine: 'codex', model: 'gpt-6.2-sol', reason: 'you asked for Codex', pinned: false })
  })

  it('wins over a rule and a learned model, but not over a connector or a used-up plan', () => {
    const s = step({ askedEngine: 'codex' })
    expect(routeSubtask(s, ctx({ learned: () => 'haiku', rules: [{ id: 'r', match: { kind: 'edit_small' }, engine: 'claude', modelId: 'opus', tier: 'heavy', priority: 1 }] }))).toMatchObject({ engine: 'codex', model: 'gpt-6.2-astra' })
    expect(routeSubtask(s, ctx({ learned: () => 'haiku' })).engine).toBe('codex')
    expect(routeSubtask(s, ctx({ connectorRoute: () => ({ engine: 'claude', label: 'Slack' }) })).engine).toBe('claude')
    const out = routeSubtask(s, ctx({ engines: [{ engine: 'claude', state: 'available', usedPercent: 10 }, { engine: 'codex', state: 'exhausted', usedPercent: 100 }] }))
    expect(out).toMatchObject({ engine: 'claude' })
    expect(out.reason).toContain('Codex could not take it')
  })
})

it('does not read an unknown amount used as an empty plan', () => {
  const engines = (codex: number): RouteContext['engines'] => [{ engine: 'claude', state: 'available', usedPercent: null }, { engine: 'codex', state: 'available', usedPercent: codex }]
  expect(routePlan([step(), step({ id: 's2' })], ctx({ engines: engines(40) })).map((a) => a.engine)).toEqual(['claude', 'codex'])
})

describe('threads and chats', () => {
  let dir: string, relay: Relay
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'cross-'))
    relay = new Relay(join(dir, 'data'))
    relay.saveSettings({ autoApprove: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
    await relay.init()
  })
  afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  const project = (model: string) => relay.createSession({ projectId: relay.db.addProject(dir).id, mode: 'auto', model }).id
  const engines = (id: string) => relay.db.listPlans(id).map((p) => p.rows[0]!.assignment.engine)
  const used = (claude: number | null, codex: number) => {
    const win = (usedPercent: number) => [{ label: 'Weekly', usedPercent, resetsAt: Date.now() + 1e7, windowMins: 10080, exact: true }]
    relay.engines.statusOf('claude').windows = claude === null ? [] : win(claude)
    relay.engines.statusOf('codex').windows = win(codex)
  }

  it.each(LEADS)('takes turns when %s leads', async (lead, model, other) => {
    for (const claude of [null, 12]) {
      const id = project(model)
      used(claude, 10)
      for (const text of ['Fix the header', 'Fix the footer', 'Fix the menu']) await relay.send(id, text, { newThread: true })
      expect(engines(id)).toEqual([lead, other, lead])
    }
  })

  it.each(LEADS)('starts on the plan with more left when %s leads', async (_lead, model) => {
    const id = project(model)
    used(69, 3)
    for (const text of ['Fix the header', 'Fix the footer']) await relay.send(id, text, { newThread: true })
    expect(engines(id)).toEqual(['codex', 'codex'])
  })

  it.each(LEADS)('stays with %s when sharing is off, unless the other is named', async (lead, model, other) => {
    relay.saveSettings({ balancePlans: false })
    const id = project(model)
    used(10, 10)
    for (const text of ['Fix the header', 'Fix the footer']) await relay.send(id, text, { newThread: true })
    await relay.send(id, `Ask ${other} to look at the menu`)
    expect(engines(id)).toEqual([lead, lead, other])
  })

  it.each(LEADS)('plans a chat request that names the other tool when %s leads', async (_lead, model, other) => {
    const id = relay.createSession({ projectId: null, mode: 'auto', model }).id
    await relay.send(id, 'What is a closure?')
    expect(relay.db.listPlans(id)).toHaveLength(0)
    await relay.send(id, `Ask ${other} what a closure is`)
    expect(relay.db.listPlans(id)).toHaveLength(1)
  })

  it.each(LEADS)('runs on the model picked by hand when %s led before', async (lead, model, other, pick) => {
    const id = relay.createSession({ projectId: null, mode: 'off', model }).id
    await relay.send(id, 'hello')
    expect(relay.updateSession(id, { model: pick })).toMatchObject({ engine: other, model: pick, nativeSessionId: null })
    await relay.send(id, 'hello again')
    expect(relay.db.listMessages(id).filter((m) => m.role === 'assistant').map((m) => m.meta?.engine)).toEqual([lead, other])

    const chat = project(model)
    used(10, 10)
    await relay.send(chat, 'Fix the header', { newThread: true })
    const plan = relay.db.listPlans(chat)[0]!
    relay.setThreadModel(plan.id, { model: pick })
    await relay.approvePlan(plan.id)
    expect(relay.db.getPlan(plan.id)!.rows[0]).toMatchObject({ status: 'done', assignment: { engine: other, model: pick } })
    expect(relay.db.getPlan(plan.id)!.rows[0]!.resultSummary).toContain(`[${pick}`)
  })
})
