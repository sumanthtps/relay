import type { ApprovalRequest, Plan } from './types'

export type ThreadState = 'work' | 'need' | 'ready' | 'quiet' | 'lined' | 'merged' | 'stopped'
export const QUIET_MS = 3 * 24 * 3600e3

export const canMerge = (p: Plan): boolean => !!p.tree && !p.mergedAt && !!p.diff?.files.length && ['done', 'failed'].includes(p.status)

export function lastTouched(p: Plan): number {
  return Math.max(p.createdAt, p.startedAt ?? 0, p.finishedAt ?? 0, p.mergedAt ?? 0, ...p.rows.map((r) => r.finishedAt ?? 0))
}

// When the work itself last ended. Making, starting or merging it does not count.
export const lastDone = (p: Plan): number => Math.max(p.finishedAt ?? 0, ...p.rows.map((r) => r.finishedAt ?? 0))

export const threadApprovals = (p: Plan, approvals: ApprovalRequest[]): ApprovalRequest[] =>
  approvals.filter((a) => a.sessionId === p.sessionId && a.subtaskId?.startsWith(p.id + '/'))

// One answer to "what is this thread doing", shared by every screen.
export function threadState(p: Plan, approvals: ApprovalRequest[] = [], now = Date.now()): ThreadState {
  if (threadApprovals(p, approvals).length) return 'need'
  if (p.status === 'running' || p.status === 'approved') return 'work'
  if (p.status === 'cancelled') return 'stopped'
  if (p.asks?.length && !p.waitUntil && now - lastTouched(p) <= QUIET_MS) return 'need'
  if (p.mergedAt) return 'merged'
  if (p.after && p.status === 'draft' || p.waitUntil) return 'lined'
  if (now - lastTouched(p) > QUIET_MS) return 'quiet'
  if (['draft', 'paused', 'failed'].includes(p.status) || canMerge(p)) return 'need'
  return 'ready'
}

// The four groups a list of threads falls into.
export type ThreadGroup = 'need' | 'work' | 'idle' | 'done'
export function threadGroup(p: Plan, approvals: ApprovalRequest[] = [], now = Date.now()): ThreadGroup {
  const state = threadState(p, approvals, now)
  if (p.resolvedAt && !threadApprovals(p, approvals).length || state === 'merged') return 'done'
  return state === 'need' || state === 'work' ? state : 'idle'
}

// When a thread last did something worth reading: it finished a turn, or it asked.
export function newsAt(p: Plan, approvals: ApprovalRequest[] = []): number {
  return Math.max(p.finishedAt ?? 0, ...p.rows.map((r) => r.finishedAt ?? 0), ...threadApprovals(p, approvals).map((a) => a.createdAt))
}

export function projectState(plans: Plan[], approvals: ApprovalRequest[] = [], now = Date.now()): ThreadState {
  const states = new Set(plans.filter((p) => !p.resolvedAt).map((p) => threadState(p, approvals, now)))
  return (['need', 'work', 'ready'] as const).find((s) => states.has(s)) ?? 'quiet'
}

// Running or unmerged threads that changed the same file.
export function sharedFiles(plans: Plan[], filesOf: (p: Plan) => string[]): { a: Plan; b: Plan; files: string[] }[] {
  const live = plans.filter((p) => !p.resolvedAt && !p.mergedAt && (p.status === 'running' || canMerge(p)))
  const out: { a: Plan; b: Plan; files: string[] }[] = []
  live.forEach((a, i) => {
    const mine = new Set(filesOf(a))
    for (const b of live.slice(i + 1)) {
      if (a.race && a.race === b.race) continue
      const files = filesOf(b).filter((f) => mine.has(f))
      if (files.length) out.push({ a, b, files })
    }
  })
  return out
}
