import { hideBrief, mergedFile, threadFiles } from '../../../shared/brief'
import { approvalAsk } from '../../../shared/sidebar'
import { threadSteps } from '../../../shared/steps'
import { lastTouched, newsAt, threadApprovals, threadGroup, threadState, type ThreadGroup } from '../../../shared/threadState'
import type { ApprovalRequest, Plan } from '../../../shared/types'
import { activeRow, threadLine } from './model'

export interface Made { path: string; name: string; at: number }
export type Sift = 'all' | 'unread' | 'files' | 'claude' | 'codex'

const SHOWN = /\.(md|pdf|docx?|pptx?|xlsx?|csv|png|jpe?g|webp|svg|gif|html?)$/i

// What a thread made that is worth a look, where it is on disk now: its own copy until it is merged.
export function madeFiles(p: Plan): Made[] {
  const gone = new Set(p.diff?.files.filter((f) => f.status === 'deleted').map((f) => f.path))
  return threadFiles(p).filter((f) => SHOWN.test(f) && !gone.has(f)).map((f) => {
    const t = p.trees?.find((x) => f.startsWith(`${x.name}/`))
    const path = f.startsWith('/') ? f : p.mergedAt || !p.tree ? mergedFile(p, f) : t ? `${t.path}/${f.slice(t.name!.length + 1)}` : `${p.tree.path}/${f}`
    return { path, name: f.split('/').pop()!, at: p.finishedAt ?? lastTouched(p) }
  })
}

const firstLine = (p: Plan) => hideBrief(p.rows.at(-1)?.resultSummary ?? '').split('\n').map((x) => x.replace(/^[#>\s*-]+|[*`]/g, '').trim()).find(Boolean)?.slice(0, 240) ?? ''

// One line: what it asks, what it is doing now, or what came of it.
export function rowLine(p: Plan, approvals: ApprovalRequest[], all: Plan[], now: number): string {
  const state = threadState(p, approvals, now)
  const ask = threadApprovals(p, approvals)[0]
  if (ask) return approvalAsk(ask)
  if (state === 'need' && p.asks?.length) return p.asks[0]!
  if (p.resolvedAt || p.mergedAt) return [p.mergedAt ? 'Merged' : 'Resolved', firstLine(p)].filter(Boolean).join('. ')
  if (state === 'work' && ![p.checks?.state, p.cross?.state].some((s) => s === 'running' || s === 'failed')) return threadSteps(p).findLast((s) => s.status === 'running')?.text ?? threadLine(p, state, approvals, all)
  if (state === 'ready' && !p.race || state === 'quiet') return firstLine(p) || threadLine(p, state, approvals, all)
  return threadLine(p, state, approvals, all)
}

export function age(at: number, now: number): string {
  const m = Math.floor(Math.max(0, now - at) / 60e3)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

export interface ThreadRow { plan: Plan; line: string; at: number; made: Made[]; unread: boolean }

export function threadGroups({ plans, approvals, now, query = '', sift = 'all', unread }: { plans: Plan[]; approvals: ApprovalRequest[]; now: number; query?: string; sift?: Sift; unread: (id: string, news: number) => boolean }): Record<ThreadGroup, ThreadRow[]> {
  const out: Record<ThreadGroup, ThreadRow[]> = { need: [], work: [], idle: [], done: [] }
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  for (const p of [...plans].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || lastTouched(b) - lastTouched(a))) {
    const group = threadGroup(p, approvals, now)
    // Two tries of one race read as one thread.
    if (p.race && out[group].some((x) => x.plan.race === p.race)) continue
    const row = { plan: p, line: rowLine(p, approvals, plans, now), at: group === 'work' ? now : lastTouched(p), made: madeFiles(p), unread: group !== 'done' && unread(p.id, newsAt(p, approvals)) }
    if (sift === 'unread' && !row.unread || sift === 'files' && !row.made.length) continue
    if ((sift === 'claude' || sift === 'codex') && activeRow(p)?.assignment.engine !== sift) continue
    const text = [p.title, p.request, row.line, ...threadFiles(p)].join('\n').toLowerCase()
    if (words.every((w) => text.includes(w))) out[group].push(row)
  }
  return out
}
