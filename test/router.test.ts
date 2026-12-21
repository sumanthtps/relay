import { describe, it, expect } from 'vitest'
import { routeSubtask, routePlan, failoverAssignment, escalateAssignment, type RouteContext } from '../src/core/router'
import { CLAUDE_CATALOG, FALLBACK_CODEX_CATALOG, codexCatalog, codexTier } from '../src/core/catalog'
import type { PlanSubtask } from '../src/shared/types'

const st = (o: Partial<PlanSubtask>): PlanSubtask => ({ id: 's1', title: 't', kind: 'edit_small', goal: 'g', inputs: [], dependsOn: [], toolsNeeded: [], difficulty: 3, acceptance: '', suggestedTier: 'mid', ...o })
const ctx = (o: Partial<RouteContext> = {}): RouteContext => ({
  catalog: [...CLAUDE_CATALOG, ...FALLBACK_CODEX_CATALOG],
  engines: [{ engine: 'claude', state: 'available', usedPercent: 10 }, { engine: 'codex', state: 'available', usedPercent: 10 }],
  rules: [],
  preferEngine: 'claude',
  ...o
})

describe('router', () => {
  it('routes connector reads to the light tier with low effort', () => {
    const a = routeSubtask(st({ kind: 'connector_read', toolsNeeded: ['mcp__linear__*'], difficulty: 1 }), ctx())
    expect(a).toMatchObject({ engine: 'claude', model: 'haiku', tier: 'light', effort: 'low' })
    expect(a.reason).toContain('connector')
  })
  it('routes hard work to heavy with high effort and difficulty 5 to xhigh', () => {
    expect(routeSubtask(st({ kind: 'debug_hard', difficulty: 4 }), ctx())).toMatchObject({ model: 'opus', effort: 'high' })
    expect(routeSubtask(st({ kind: 'refactor', difficulty: 5 }), ctx())).toMatchObject({ model: 'opus', effort: 'xhigh' })
  })
  it('keeps Chrome work at mid tier', () => {
    expect(routeSubtask(st({ kind: 'connector_read', toolsNeeded: ['mcp__chrome__*'] }), ctx()).tier).toBe('mid')
  })
  it('moves work to the other plan when one is exhausted or much fuller', () => {
    const ex = ctx({ engines: [{ engine: 'claude', state: 'exhausted', usedPercent: 100 }, { engine: 'codex', state: 'available', usedPercent: 5 }] })
    expect(routeSubtask(st({ kind: 'connector_read' }), ex)).toMatchObject({ engine: 'codex', model: 'gpt-6-luna' })
    const full = ctx({ engines: [{ engine: 'claude', state: 'available', usedPercent: 70 }, { engine: 'codex', state: 'available', usedPercent: 10 }] })
    expect(routeSubtask(st({ kind: 'edit_small' }), full)).toMatchObject({ engine: 'codex', model: 'gpt-6.2-sol' })
  })
  it.each(['claude', 'codex'] as const)('balances eligible steps with a %s planner', (preferEngine) => {
    const other = preferEngine === 'claude' ? 'codex' : 'claude'
    const steps = ['a', 'b', 'c', 'd'].map((id) => st({ id }))
    const plan = routePlan(steps, ctx({ preferEngine }))
    expect(plan.map((a) => a.engine)).toEqual([preferEngine, other, preferEngine, other])
    expect(routePlan([steps[1]], ctx({ preferEngine }), [plan[0]])).toEqual([plan[1]])
  })
  it.each(['near_limit', 'exhausted'] as const)('does not balance onto a %s provider', (state) => {
    const context = ctx()
    context.engines[1].state = state
    const plan = routePlan([st({ id: 'a' }), st({ id: 'b' })], context)
    expect(plan.map((a) => a.engine)).toEqual(['claude', 'claude'])
  })
  it('applies user rules first', () => {
    const a = routeSubtask(st({ kind: 'connector_read', toolsNeeded: ['mcp__linear__list'] }), ctx({ rules: [{ id: 'r', match: { connector: 'linear' }, engine: 'codex', modelId: 'gpt-6-luna', tier: 'light', priority: 1 }] }))
    expect(a).toMatchObject({ engine: 'codex', model: 'gpt-6-luna', reason: 'your rule' })
  })
  it('reviews on the other tool than the one that wrote the code', () => {
    const plan = routePlan([st({ id: 'a', kind: 'edit_multi' }), st({ id: 'b', kind: 'review', dependsOn: ['a'] })], ctx())
    expect(plan[0].engine).toBe('claude')
    expect(plan[1].engine).toBe('codex')
    expect(plan[1].reason).toContain('other tool reviews')
  })
  it('honours pinned engines', () => {
    const a = routeSubtask(st({ kind: 'review' }), ctx({ pinnedEngine: () => 'codex' }))
    expect(a).toMatchObject({ engine: 'codex', pinned: true })
  })
  it('keeps an explicitly selected connector model during fallback and escalation', () => {
    const context = ctx({ connectorRoute: () => ({ engine: 'codex', model: 'gpt-6.2-sol', label: 'Slack' }) })
    const assignment = routeSubtask(st({ kind: 'connector_read', toolsNeeded: ['mcp__slack__*'] }), context)
    expect(assignment).toMatchObject({ engine: 'codex', model: 'gpt-6.2-sol', pinned: true, modelPinned: true })
    expect(failoverAssignment(assignment, context)).toBeNull()
    expect(escalateAssignment(assignment, context)).toBeNull()
  })
  it('fails over to the same tier on the other tool', () => {
    const a = routeSubtask(st({ kind: 'edit_small' }), ctx())
    const moved = failoverAssignment(a, ctx())
    expect(moved).toMatchObject({ engine: 'codex', model: 'gpt-6.2-sol', tier: 'mid' })
    expect(failoverAssignment(a, ctx({ engines: [{ engine: 'claude', state: 'available', usedPercent: 0 }, { engine: 'codex', state: 'exhausted', usedPercent: 100 }] }))).toBeNull()
  })
  it('escalates one tier and stops at heavy', () => {
    const a = routeSubtask(st({ kind: 'summarize' }), ctx())
    const up = escalateAssignment(a, ctx())!
    expect(up).toMatchObject({ tier: 'mid', model: 'sonnet' })
    expect(escalateAssignment(escalateAssignment(up, ctx())!, ctx())).toBeNull()
  })
  it('maps codex model ids to tiers and builds a catalog from model/list', () => {
    expect(codexTier('gpt-6-luna')).toBe('light')
    expect(codexTier('gpt-6.2-sol')).toBe('mid')
    expect(codexTier('gpt-6.2-astra')).toBe('heavy')
    const cat = codexCatalog([{ id: 'gpt-6-luna', displayName: 'GPT-6-Luna', hidden: false, isDefault: false, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }], inputModalities: ['text', 'image'] }])
    expect(cat[0]).toMatchObject({ id: 'gpt-6-luna', tier: 'light', efforts: ['low'], images: true })
  })
})

it('uses the writer on the reviewed branch, even across intervening reads and unrelated writes', () => {
  const plan = routePlan([st({ id: 'a' }), st({ id: 'b' }), st({ id: 'c', kind: 'summarize', dependsOn: ['a'] }), st({ id: 'd', kind: 'review', dependsOn: ['c'] })],
    ctx({ pinnedEngine: (s) => s.id === 'b' ? 'codex' : null }))
  expect(plan.map((a) => a.engine)).toEqual(['claude', 'codex', 'claude', 'codex'])
})

it('ignores a stale rule model belonging to a different provider', () => {
  const a = routeSubtask(st({}), ctx({ rules: [{ id: 'r', match: { kind: 'edit_small' }, engine: 'claude', modelId: 'gpt-6-luna', tier: 'mid', priority: 1 }] }))
  expect(a).toMatchObject({ engine: 'claude', model: 'sonnet' })
})
