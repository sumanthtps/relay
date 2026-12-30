import { canMerge, lastTouched, QUIET_MS, threadApprovals, threadState, type ThreadState } from './threadState'
import type { Ticket } from './tickets'
import type { ApprovalRequest, Plan, Project, Session } from './types'

export const LATER_MS = 3600e3

export interface ReviewAsk {
  id: string
  number: number
  repo: string
  title: string
  at: number
  comments: { id: string; file: string; line: number | null; title: string }[]
}

type Read = { id: string; status: string; local?: unknown; sent?: unknown; createdAt: number; pr: { number: number; repo: string; title: string }; comments: { id: string; file: string; line?: number | null; title: string; published?: unknown; aside?: unknown; resolved?: unknown; disposition?: string }[] }
// Reviews that are read but not sent, with the comments still to send.
export const reviewAsksOf = (list: Read[]): ReviewAsk[] => list.filter((r) => r.status === 'done' && !r.local && !r.sent).map((r) => ({
  id: r.id, number: r.pr.number, repo: r.pr.repo, title: r.pr.title, at: r.createdAt,
  comments: r.comments.filter((c) => !c.published && !c.aside && !c.resolved && c.disposition !== 'false-positive').map((c) => ({ id: c.id, file: c.file, line: c.line ?? null, title: c.title }))
}))

export type NeedSource = 'projects' | 'review' | 'dia' | 'chat'
export interface Need {
  key: string
  source: NeedSource
  ask: string
  from: string
  at: number
  projectId: string | null
  sessionId?: string
  plans: Plan[]
  approvals: ApprovalRequest[]
  review?: ReviewAsk
  ticket?: Ticket
}

export type RowState = ThreadState | 'new' | 'failed'
export interface Row {
  key: string
  id: string
  session: Session
  plan?: Plan
  projectId: string | null
  title: string
  state: RowState
  at: number
  pinned: boolean
}

export const STATE_WORDS: Partial<Record<RowState, string>> = { need: 'Needs you', work: 'Working', ready: 'Ready', lined: 'Next', new: 'New', failed: 'Failed' }

export interface Source {
  projects: Project[]
  sessions: Session[]
  plans: Record<string, Plan[]>
  approvals: ApprovalRequest[]
  unread?: string[]
  reviews?: ReviewAsk[]
  tickets?: Ticket[]
  later?: Record<string, number>
  now?: number
}

const isDia = (s: Session) => !s.projectId && s.title.startsWith('Dia · ')
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function approvalAsk(a: ApprovalRequest): string {
  if (a.risks) return a.risks.changed ? `Something new runs by itself in ${a.risks.folder}` : `Open ${a.risks.folder}? It does ${a.risks.list.length === 1 ? 'one thing' : `${a.risks.list.length} things`} by itself`
  if (a.questions?.length) return a.questions[0]!.question
  const who = a.engine === 'claude' ? 'Claude' : 'Codex'
  if (a.tool === 'mcp__thunder__your_turn') return a.summary
  if (a.tool === 'mcp__thunder__bin_files') { const p = (a.input as { paths?: string[] } | undefined)?.paths ?? []; return p.length === 1 ? `Move ${p[0]} to the Bin?` : `Move ${p.length} files to the Bin?` }
  if (a.tool === 'mcp__thunder__attach_file') return `${a.summary}?`
  if (a.tool === 'mcp__thunder__run_script') return a.summary.split(':\n')[0]! + '?'
  if (a.tool === 'mcp__thunder__press') return a.summary.split('\n')[0]! + '?'
  if (a.tool === 'mcp__thunder__use_sign_in') return `Use your sign-in on ${a.summary}?`
  return a.sideEffect === 'exec' ? `Let ${who} run a command?` : a.sideEffect === 'write' ? `Let ${who} make a change?` : `Let ${who} use a tool?`
}

function planAsk(p: Plan): string {
  if (p.status === 'draft') return `Start “${p.title}”?`
  if (p.status === 'paused') return `Go on with “${p.title}”?`
  if (p.asks?.length) return p.asks[0]!
  if (canMerge(p)) return `Merge “${p.title}”?`
  return `“${p.title}” did not finish`
}

// Everything that waits for an answer, whichever page it comes from. Permissions first, because work is standing still.
export function needs({ projects, sessions, plans, approvals, reviews = [], tickets = [], later = {}, now = Date.now() }: Source): Need[] {
  const out: Need[] = []
  const project = new Map(projects.map((p) => [p.id, p]))
  const session = new Map(sessions.map((s) => [s.id, s]))
  const answered = new Set<string>()
  const races = new Map<string, Need>()
  for (const [sessionId, list] of Object.entries(plans)) {
    const s = session.get(sessionId)
    if (!s || s.archived) continue
    for (const p of list) {
      const asks = threadApprovals(p, approvals)
      for (const a of asks) answered.add(a.id)
      if (p.resolvedAt && !asks.length || threadState(p, approvals, now) !== 'need') continue
      const from = isDia(s) ? 'Dia' : project.get(s.projectId ?? '')?.name ?? s.title
      const base = { source: (isDia(s) ? 'dia' : s.projectId ? 'projects' : 'chat') as NeedSource, from, projectId: s.projectId, sessionId }
      if (asks.length) out.push({ ...base, key: `a:${asks[0]!.id}`, ask: approvalAsk(asks[0]!), at: asks[0]!.createdAt, plans: [p], approvals: asks })
      else if (p.race && list.some((x) => x !== p && x.race === p.race && !x.resolvedAt)) {
        const both = races.get(p.race)
        if (both) { both.plans.push(p); both.at = Math.max(both.at, lastTouched(p)); continue }
        const n: Need = { ...base, key: `r:${p.race}`, ask: `Pick one try at “${p.title}”`, at: lastTouched(p), plans: [p], approvals: [] }
        races.set(p.race, n)
        out.push(n)
      } else out.push({ ...base, key: `p:${p.id}:${p.status}`, ask: planAsk(p), at: lastTouched(p), plans: [p], approvals: [] })
    }
  }
  const bySession = new Map<string, ApprovalRequest[]>()
  for (const a of approvals) if (!answered.has(a.id)) bySession.set(a.sessionId, [...bySession.get(a.sessionId) ?? [], a])
  for (const [id, asks] of bySession) {
    const s = session.get(id)
    if (!s) continue
    const parent = s.parentId ? session.get(s.parentId) ?? s : s
    out.push({ key: `a:${asks[0]!.id}`, source: isDia(s) ? 'dia' : s.projectId ? 'projects' : 'chat', ask: approvalAsk(asks[0]!), from: isDia(s) ? 'Dia' : project.get(s.projectId ?? '')?.name ?? s.title, at: asks[0]!.createdAt, projectId: s.projectId, sessionId: parent.id, plans: [], approvals: asks })
  }
  for (const r of reviews) if (r.comments.length && now - r.at <= QUIET_MS)
    out.push({ key: `c:${r.id}`, source: 'review', ask: `Send ${plural(r.comments.length, 'comment')} on #${r.number}?`, from: r.title, at: r.at, projectId: null, plans: [], approvals: [], review: r })
  for (const t of tickets) {
    const s = session.get(t.sessionId)
    if (!s || s.archived || !t.draft || !['ready', 'posting', 'unsure'].includes(t.draft.state)) continue
    const plan = plans[t.sessionId]?.at(-1)
    out.push({ key: `l:${t.sessionId}:${t.draft.at}`, source: 'projects', ask: t.draft.state === 'unsure' ? `Did the update reach ${t.key}?` : `Post an update on ${t.key}?`, from: t.title, at: t.draft.at, projectId: t.projectId, sessionId: t.sessionId, plans: plan ? [plan] : [], approvals: [], ticket: t })
  }
  return out.filter((n) => !((later[n.key] ?? 0) > now)).sort((a, b) => Number(!!b.approvals.length) - Number(!!a.approvals.length) || a.at - b.at)
}

// Finished work with nothing left to do but merge it. Everything else waits for an answer first.
export const isReady = (n: Need): boolean => !n.approvals.length && !n.review && !n.ticket && n.plans.length === 1 && n.plans[0]!.status === 'done' && !n.plans[0]!.asks?.length && canMerge(n.plans[0]!)

// The chats and threads to list. A chat with open threads is reached through them, so a task is never listed twice.
export function rows({ sessions, plans, approvals, unread = [], now = Date.now() }: Source): Row[] {
  const waiting = new Set(approvals.map((a) => a.sessionId))
  const fresh = new Set(unread)
  return sessions.filter((s) => !s.parentId && !s.archived).flatMap((session): Row[] => {
    const open = session.projectId ? (plans[session.id] ?? []).filter((p) => !p.resolvedAt) : []
    if (open.length) return open.map((plan) => ({ key: `t:${plan.id}`, id: plan.id, session, plan, projectId: session.projectId, title: plan.title, state: threadState(plan, approvals, now), at: lastTouched(plan), pinned: !!plan.pinned }))
    const own = (plans[session.id] ?? []).filter((p) => !p.resolvedAt).map((p) => threadState(p, approvals, now))
    const state: RowState = waiting.has(session.id) || session.status === 'awaiting_approval' || own.includes('need') ? 'need' : ['running', 'planning'].includes(session.status) || own.includes('work') ? 'work' : fresh.has(session.id) ? 'new' : session.status === 'error' ? 'failed' : 'quiet'
    return [{ key: `s:${session.id}`, id: session.id, session, projectId: session.projectId, title: session.title, state, at: session.updatedAt, pinned: session.pinned }]
  }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
}

// In focus time a row does not say that it waits.
export const hush = (list: Row[], on: boolean): Row[] => on ? list.map((r) => r.state === 'need' && !isDia(r.session) ? { ...r, state: 'quiet' } : r) : list

// Three days without a change, as in Projects. Pinned, busy, waiting and unread ones stay where they are.
export const isOlder = (r: Row, now = Date.now()): boolean => !r.pinned && !['need', 'work', 'lined', 'new'].includes(r.state) && now - r.at > QUIET_MS

export function strongest(list: Row[]): RowState {
  const states = new Set(list.map((r) => r.state))
  return (['need', 'work', 'new', 'ready'] as const).find((s) => states.has(s)) ?? 'quiet'
}
