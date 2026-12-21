import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { captureEvidence, checkOutcome } from '../src/core/build'
import { parsePlan } from '../src/core/planner'
import { WorkerQueue } from '../src/core/scheduler'
import { failed } from '../src/core/turn-guard'
import { downstreamDepth, nextWave, setSkipped, waves } from '../src/shared/waves'
import type { PlanRow } from '../src/shared/types'

function step(id: string, ...dependsOn: string[]): PlanRow {
  return { id, dependsOn, status: 'pending' } as PlanRow
}
const success = { ...failed(''), ok: true, text: 'done' }

describe('plan contracts', () => {
  const row = { id: ' a ', title: 'task', kind: 'edit_small', goal: ' fix ', difficulty: 3 }
  const plan = { title: 'work', subtasks: [row] }

  it('normalizes records and duplicate edges before scheduling', () => {
    const parsed = parsePlan({ ...plan, subtasks: [row, { ...row, id: 'b', depends_on: ['a', ' a '], inputs: ['file', 'file'], tools_needed: ['Read', ' Read '] }] })
    expect(parsed.subtasks[0]).toMatchObject({ goal: 'fix', id: 'a' })
    expect(parsed.subtasks[1]).toMatchObject({ depends_on: ['a'], inputs: ['file'], tools_needed: ['Read'] })
  })

  it('handles code fences inside a structured direct answer', () => {
    const answer = 'A code block\n```ts\nx\n```'
    expect(parsePlan(JSON.stringify({ ...plan, needs_plan: false, direct_answer: answer, subtasks: [] })).direct_answer).toBe(answer)
  })

  it('rejects conflicting modes, invalid identifiers and oversized goals', () => {
    expect(() => parsePlan({ ...plan, needs_plan: false })).toThrow(/tool work/)
    expect(() => parsePlan({ ...plan, direct_answer: 'skip' })).toThrow(/direct answer/)
    for (const change of [{ id: 'x/y' }, { goal: ' ' }, { goal: 'a'.repeat(12001) }]) {
      expect(() => parsePlan({ ...plan, subtasks: [{ ...row, ...change }] })).toThrow()
    }
  })

  it('pinpoints cycles and dangling edges', () => {
    expect(() => waves([step('a', 'b'), step('b', 'a')])).toThrow(/a → b → a/)
    expect(() => waves([step('a', 'b')])).toThrow(/a depends on unknown b/)
    expect(() => waves([step('x'), step('x')])).toThrow(/duplicate/)
  })

  it('groups unsorted parallel branches and favors the longest chain', () => {
    const rows = [step('join', 'left', 'right'), step('right'), step('finish', 'join'), step('left', 'start'), step('start')]
    expect(waves(rows).map((g) => g.map((r) => r.id))).toEqual([['right', 'start'], ['left'], ['join'], ['finish']])
    expect(downstreamDepth(rows).get('start')).toBe(3)
    expect(downstreamDepth(rows).get('right')).toBe(2)
    rows[1].status = rows[4].status = 'done'
    expect(nextWave(rows)).toBe(2)
  })

  it('restores only inherited skips, and keeps review downstream of all included work', () => {
    const rows = [step('a'), step('b', 'a'), step('c', 'b'), step('d'), step('review', 'a', 'b', 'c', 'd')]
    rows[4].role = 'evaluator'
    setSkipped(rows, rows[2], true)
    setSkipped(rows, rows[0], true)
    expect(rows.map((r) => r.status)).toEqual(['skipped', 'skipped', 'skipped', 'pending', 'pending'])
    expect(rows[4].dependsOn).toEqual(['d'])
    setSkipped(rows, rows[0], false)
    expect(rows.map((r) => r.status)).toEqual(['pending', 'pending', 'skipped', 'pending', 'pending'])
    expect(rows[4].dependsOn).toEqual(['a', 'b', 'd'])
    setSkipped(rows, rows[2], false)
    expect(rows[4].dependsOn).toContain('c')
  })
})

describe('worker evidence', () => {
  it('correlates commands and file writes by ID and ignores incomplete, denied and failed edits', () => {
    const row = step('work')
    const emit = captureEvidence(row, () => {})
    for (const id of [1, 2, 3]) emit('tool_call', { id, tool: 'Bash', input: { command: 'npm test ' + id } })
    emit('tool_result', { id: 2, isError: true, exitCode: null })
    emit('tool_result', { id: 3, isError: true, content: 'Permission denied' })
    emit('tool_result', { id: 1, isError: false })
    emit('tool_call', { id: 4, tool: 'Write', input: { file_path: 'unwritten' } })
    emit('tool_result', { id: 4, isError: true })
    emit('diff', { isError: true, files: [{ path: 'declined' }] })
    emit('diff', { isError: false, files: [{ path: 'x' }, { path: 'x' }] })
    expect(row.evidence).toMatchObject({ files: ['x'], checks: [{ command: 'npm test 1', passed: true }] })
  })

  it.each(['npm test && false', 'npm test; false', 'echo red', 'npm test $(false)', 'npm test\nfalse', 'npm test ' + 'x'.repeat(500)])('ignores unsupported observations %s', (command) => {
    const oracle = step('a')
    oracle.role = 'oracle'
    oracle.evidence = { checks: [{ command, passed: false }], files: [] }
    expect(checkOutcome(oracle, [oracle], success)).toMatchObject({ ok: false, retryBlocked: true })
  })

  it('requires a failing test followed by an identical passing rerun', () => {
    const a = step('a')
    const b = step('b', 'a')
    a.role = 'oracle'
    a.status = 'done'
    b.role = 'implementer'
    a.evidence = { checks: [{ command: 'npx vitest run cart', passed: true }], files: [] }
    expect(checkOutcome(a, [a, b], success).ok).toBe(false)
    a.evidence.checks[0].passed = false
    expect(checkOutcome(a, [a, b], success).ok).toBe(true)
    b.evidence = { checks: [{ command: 'npx vitest run other', passed: true }], files: [] }
    expect(checkOutcome(b, [a, b], success).ok).toBe(false)
    b.evidence.checks[0].command = 'npx vitest run cart'
    expect(checkOutcome(b, [a, b], success).ok).toBe(true)
  })

  it('keeps a passing Oracle rerun valid after later checks fill the command history', () => {
    const oracle = step('oracle')
    oracle.role = 'oracle'
    oracle.status = 'done'
    const implementer = step('implementation', oracle.id)
    implementer.role = 'implementer'
    const command = 'npx vitest run cart'
    oracle.evidence = { checks: [{ command, passed: false }], files: [] }
    const emit = captureEvidence(implementer, () => {})
    const observe = (id: number, command: string, isError = false) => {
      emit('tool_call', { id, tool: 'Bash', input: { command } })
      emit('tool_result', { id, isError })
    }

    observe(0, command)
    for (let id = 1; id <= 16; id++) observe(id, `npx vitest run suite-${id}`)
    expect(implementer.evidence?.checks).toHaveLength(16)
    expect(implementer.evidence?.checks.some((check) => check.command === command)).toBe(false)
    expect(checkOutcome(implementer, [oracle, implementer], success).ok).toBe(true)

    observe(17, command, true)
    observe(18, 'npm test')
    expect(checkOutcome(implementer, [oracle, implementer], success)).toMatchObject({ ok: false, retryBlocked: true })
  })

  it('rejects a failing Oracle run caused by test setup', () => {
    const oracle = step('oracle')
    oracle.role = 'oracle'
    oracle.evidence = { checks: [{ command: 'npm test', passed: false, output: 'No tests found' }], files: [] }
    expect(checkOutcome(oracle, [oracle], success)).toMatchObject({ ok: false, error: expect.stringContaining('failed on setup') })
  })

  it.each([null, { verdict: 'pass' }, { verdict: 'pass', reason: ' ' }, { verdict: 'insufficient', reason: 'missing tests' }, { verdict: 'pass', reason: 'ok', extra: true }])('refuses ambiguous verdict %j', (structured) => {
    const r = step('judge')
    r.role = 'evaluator'
    expect(checkOutcome(r, [r], { ...success, structured })).toMatchObject({ ok: false, retryBlocked: true })
  })

  it('rejects an evaluator that attempts to run tools', () => {
    const r = step('judge')
    r.role = 'evaluator'
    captureEvidence(r, () => {})('tool_call', { id: 'a', tool: 'Bash' })
    expect(checkOutcome(r, [r], { ...success, structured: { verdict: 'pass', reason: 'ok' } }).ok).toBe(false)
  })
})

it('serializes writers under aliases and nested roots without starving unrelated reads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-queue-'))
  try {
    mkdirSync(join(dir, 'root'))
    mkdirSync(join(dir, 'root', 'child'))
    symlinkSync(join(dir, 'root'), join(dir, 'alias'))
    const q = new WorkerQueue(() => 1)
    const signal = new AbortController().signal
    const first = await q.acquire('claude', join(dir, 'root'), signal)
    const reasons: string[] = []
    const queued = q.acquire('codex', join(dir, 'alias', 'child'), signal, (why) => reasons.push(why))
    const read = await q.acquire('codex', null, signal)
    expect(reasons).toEqual(['workspace'])
    first!()
    expect(reasons).toEqual(['workspace', 'provider'])
    read!()
    const release = await queued
    release!()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
