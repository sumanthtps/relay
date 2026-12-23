import type { Plan, PlanRow, PlanSubtask, Usage } from './types'

type Node = Pick<PlanSubtask, 'id' | 'dependsOn'>

// Preserve planner order within a wave. Validate again when loading a saved
// plan so a missing prerequisite can never silently become a runnable step.
export function waves<T extends Node>(rows: T[]): T[][] {
  const nodes = new Map(rows.map((r) => [r.id, r]))
  if (nodes.size !== rows.length) throw new Error('duplicate subtask ids')
  const levels = new Map<string, number>()
  const stack: string[] = []
  const depth = (id: string): number => {
    const known = levels.get(id)
    if (known !== undefined) return known
    const row = nodes.get(id)
    if (!row) throw new Error(`subtask ${stack.at(-1)} depends on unknown ${id}`)
    if (stack.includes(id)) throw new Error(`dependency cycle in plan: ${[...stack.slice(stack.indexOf(id)), id].join(' → ')}`)
    stack.push(id)
    const level = row.dependsOn.length ? 1 + Math.max(...row.dependsOn.map(depth)) : 0
    stack.pop()
    levels.set(id, level)
    return level
  }
  const layers: T[][] = []
  for (const row of rows) (layers[depth(row.id)] ??= []).push(row)
  return layers
}

// Prefer ready work that unlocks the longest remaining chain, without
// imposing a global barrier between waves during normal execution.
export function downstreamDepth(rows: PlanRow[]): Map<string, number> {
  const depth = new Map<string, number>()
  for (const row of waves(rows).flat().reverse()) {
    if (row.status !== 'pending') continue
    const length = depth.get(row.id) ?? 0
    for (const id of row.dependsOn) depth.set(id, Math.max(length + 1, depth.get(id) ?? 0))
  }
  return depth
}

export function setSkipped(rows: PlanRow[], row: PlanRow, skip: boolean): void {
  // An Oracle exists solely for its implementation. Never leave a worker
  // writing failing tests for work that has been excluded from this run.
  if (row.role === 'implementer') {
    const oracle = rows.find((r) => r.role === 'oracle' && row.dependsOn.includes(r.id))
    if (oracle && oracle.status !== 'done') row = oracle
  }
  row.skipRequested = skip
  refreshSkips(rows)
}

export function refreshSkips(rows: PlanRow[]): void {
  const excluded = new Set<string>()
  const ordered = waves(rows).flat()
  for (const step of ordered.sort((a, b) => Number(a.role === 'evaluator') - Number(b.role === 'evaluator'))) {
    if (step.status !== 'pending' && step.status !== 'skipped') continue
    step.skipRequested ??= step.status === 'skipped'
    if (step.role === 'evaluator') {
      // Evaluate all included steps even when the draft was edited after adding review.
      step.dependsOn = rows.filter((r) => r !== step && r.status !== 'skipped').map((r) => r.id)
    }
    const blocked = step.role === 'evaluator' ? !step.dependsOn.length : step.dependsOn.some((id) => excluded.has(id))
    step.status = step.skipRequested || blocked ? 'skipped' : 'pending'
    if (step.status === 'skipped') excluded.add(step.id)
  }
}

export function nextWave(rows: PlanRow[]): number {
  return waves(rows).findIndex((group) => group.some((r) => r.status === 'pending')) + 1
}

// Old saved plans can predate graph validation. Keep the rest of the chat
// usable if one of those plans is invalid.
export function previewWaves(rows: PlanRow[]) {
  try {
    const groups = waves(rows)
    const wave = groups.findIndex((group) => group.some((r) => r.status === 'pending')) + 1
    return { groups, wave, error: '' }
  } catch (e) {
    return { groups: [], wave: 0, error: (e as Error).message }
  }
}

export const implementationKinds = new Set(['edit_small', 'edit_multi', 'debug_hard', 'refactor'])

export function roleLabel(row: PlanRow): string {
  if (row.role === 'oracle') return 'Oracle'
  if (row.role === 'evaluator') return 'Evaluator'
  if (row.role === 'implementer') return 'Implementer'
  return row.kind.replaceAll('_', ' ')
}

export function usageTokens(usage?: Usage): number {
  if (!usage) return 0
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
}

export function totalTokens(row: PlanRow): number {
  return usageTokens(row.usage)
}

export function canSteer(plan: Plan): boolean {
  if (plan.rows.length === 1) return ['done', 'failed'].includes(plan.status)
  return plan.status === 'done' && plan.rows.at(-1)?.status === 'done' && !plan.rows.some((r) => r.role)
}
