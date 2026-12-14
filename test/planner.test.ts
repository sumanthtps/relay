import { describe, it, expect } from 'vitest'
import { parsePlan, autoDecide, toSubtasks, topoOrder, extractJson } from '../src/core/planner'
import { estimateSubtask, sumRanges, TokensPerPercentCalibrator, heavyEquivalent, formatRange } from '../src/core/estimator'

const good = { title: 'Fix flaky auth test', needs_plan: true, direct_answer: null, subtasks: [
  { id: 's1', title: 'Read Linear issue', kind: 'connector_read', goal: 'Get REL-214', inputs: [], depends_on: [], tools_needed: ['mcp__linear__*'], difficulty: 1, acceptance: 'issue text', suggested_tier: 'light' },
  { id: 's2', title: 'Fix the test', kind: 'debug_hard', goal: 'Fix it', inputs: ['src/auth'], depends_on: ['s1'], tools_needed: ['Edit', 'Bash'], difficulty: 4, acceptance: 'tests pass 20 times', suggested_tier: 'heavy' }
] }

describe('planner', () => {
  it('parses plans from fenced text', () => {
    const p = parsePlan('Here it is:\n```json\n' + JSON.stringify(good) + '\n```')
    expect(p.subtasks).toHaveLength(2)
    expect(toSubtasks(p)[1]).toMatchObject({ dependsOn: ['s1'], toolsNeeded: ['Edit', 'Bash'] })
  })
  it('rejects unknown deps, cycles and bad kinds', () => {
    expect(() => parsePlan({ ...good, subtasks: [{ ...good.subtasks[0], depends_on: ['zz'] }] })).toThrow('unknown')
    expect(() => parsePlan({ ...good, subtasks: [{ ...good.subtasks[0], depends_on: ['s2'] }, good.subtasks[1]] })).toThrow('cycle')
    expect(() => parsePlan({ ...good, subtasks: [{ ...good.subtasks[0], kind: 'dance' }] })).toThrow()
    expect(() => extractJson('no json here')).toThrow()
  })
  it('orders subtasks by dependency', () => {
    const subs = toSubtasks(parsePlan({ ...good, subtasks: [good.subtasks[1], good.subtasks[0]] }))
    expect(topoOrder(subs).map((s) => s.id)).toEqual(['s1', 's2'])
  })
  it('auto mode skips planning for short asks and plans connector or multi-step work', () => {
    expect(autoDecide('what does useEffect do?').plan).toBe(false)
    expect(autoDecide('rename foo to bar in utils.ts').plan).toBe(false)
    expect(autoDecide('Fix the flaky auth test (REL-214), open a PR, post in #eng-updates.').plan).toBe(true)
    expect(autoDecide('update api.ts and client.ts to use the new header').plan).toBe(true)
    expect(autoDecide('summarise my unread Slack').plan).toBe(true)
  })
})

describe('estimator', () => {
  it('uses defaults with low confidence and widens the range', () => {
    const r = estimateSubtask({ kind: 'connector_read', model: 'haiku', tier: 'light', engine: 'claude', projectId: null, history: [], tokensPerPercent: { claude: 60000, codex: 30000 } })
    expect(r.confidence).toBe('low')
    expect(r.high).toBeGreaterThan(r.low)
  })
  it('uses p10 to p90 of history once there are samples', () => {
    const history = Array.from({ length: 20 }, (_, i) => ({ kind: 'edit_small' as const, model: 'sonnet', projectId: 'p', heavyEq: (i + 1) * 3000 }))
    const r = estimateSubtask({ kind: 'edit_small', model: 'sonnet', tier: 'mid', engine: 'claude', projectId: 'p', history, tokensPerPercent: { claude: 60000, codex: 30000 } })
    expect(r.confidence).toBe('high')
    expect(r.low).toBeCloseTo(0.12, 1)
    expect(r.high).toBeCloseTo(0.92, 1)
  })
  it('sums ranges with the worst confidence', () => {
    expect(sumRanges([{ low: 1, high: 2, confidence: 'high' }, { low: 0.5, high: 1, confidence: 'low' }])).toEqual({ low: 1.5, high: 3, confidence: 'low' })
  })
  it('weights heavy equivalents by tier', () => {
    const u = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 10000, cacheWriteTokens: 0 }
    expect(heavyEquivalent(u, 'heavy')).toBe(1000 + 1000 + 500)
    expect(heavyEquivalent(u, 'light')).toBeCloseTo(2500 / 40)
  })
  it('calibrates tokens per percent from limit updates', () => {
    const c = new TokensPerPercentCalibrator(30000)
    c.observePercent(4)
    c.addUsage(100000)
    expect(c.observePercent(6)).toBe(50000)
    expect(c.value).toBeCloseTo(36000)
  })
  it('formats ranges', () => {
    expect(formatRange({ low: 0.4, high: 2.6, confidence: 'low' })).toBe('0.4–3%')
  })
})
