import type { ApprovalRequest, Plan, PlanRow, Project, ScheduledTask } from '../../../shared/types'
import { canMerge, lastTouched, threadApprovals, threadState, type ThreadState } from '../../../shared/threadState'

export interface Stream {
  id: string
  name: string
  sub: string
  state: ThreadState | 'sched'
  start: number
  end: number | null
  side: -1 | 1
  thin?: number
  dotted?: boolean
  after?: string
  race?: string
  made?: { name: string; image: boolean; at: number }
}
export interface RiverData { id: string; name: string; line: string; needs: string | null; streams: Stream[]; from: number }

const MAX_LABELS = 8
const DAY = 24 * 3600e3

export const activeRow = (p: Plan): PlanRow | undefined => p.rows.find((r) => r.status === 'running') ?? p.rows.at(-1)
const baseName = (f: string) => f.split('/').pop() ?? f

// The thread this one was told to follow, while that one is still open.
export const mergeWaits = (p: Plan, all: Plan[]): Plan | undefined => p.mergeAfter ? all.find((x) => x.id === p.mergeAfter && !x.mergedAt && !x.resolvedAt) : undefined

export function threadLine(p: Plan, state: ThreadState, approvals: ApprovalRequest[], all: Plan[]): string {
  if (p.waitUntil) return `Carries on at ${new Date(p.waitUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  if (state === 'need') {
    const ask = threadApprovals(p, approvals)[0]
    if (ask) return ask.questions?.length ? 'Has a question' : 'Needs your OK'
    if (p.status === 'draft') return 'Start it?'
    if (p.status === 'paused') return 'Check, then go on'
    if (p.asks?.length) return 'Has a question'
    if (p.status === 'failed') return 'Did not finish'
    if (p.race) return 'Compare the two'
    const first = mergeWaits(p, all)
    if (first) return `After ${first.title.toLowerCase()}`
    return p.checks?.state === 'failed' ? 'Checks fail' : p.cross?.state === 'failed' ? `${p.cross.engine === 'codex' ? 'Codex' : 'Claude'} found a problem` : 'Merge it?'
  }
  if (state === 'work') {
    if (p.checks?.state === 'running' || p.cross?.state === 'running') return 'Checking'
    if (p.checks?.state === 'failed' || p.cross?.state === 'failed') return 'Fixing what failed'
    const row = activeRow(p)
    const file = row?.evidence?.files.at(-1)
    const where = row?.waitReason ? 'Waiting for a free slot' : file ? `Editing ${baseName(file)}` : 'Working'
    return p.rows.length > 1 ? `Step ${p.rows.filter((r) => r.status === 'done').length + 1} of ${p.rows.length}${file ? `, ${where.toLowerCase()}` : ''}` : where
  }
  if (state === 'lined') return `After ${all.find((x) => x.id === p.after)?.title.toLowerCase() ?? 'another thread'}`
  if (state === 'ready') return p.race ? 'Compare the two' : 'Ready to look at'
  if (state === 'stopped') return 'Stopped'
  return ''
}

export const words = (n: number): string => ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] ?? String(n)

export function nextRun(t: ScheduledTask, now: number): string {
  const at = t.nextRun
  if (!at) return 'Scheduled'
  const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return new Date(at).toDateString() === new Date(now).toDateString() ? `Today at ${time}` : new Date(at).toLocaleDateString([], { weekday: 'short' }) + ` at ${time}`
}

export function projectRiver(project: Project, plans: Plan[], schedules: ScheduledTask[], approvals: ApprovalRequest[], now = Date.now()): RiverData {
  const states = new Map(plans.map((p) => [p.id, threadState(p, approvals, now)]))
  const byAge = [...plans].sort((a, b) => a.createdAt - b.createdAt)
  const open = byAge.filter((p) => !p.resolvedAt)
  const rank = { need: 0, work: 1, ready: 2, lined: 3 } as Record<string, number>
  const shown = open.filter((p) => rank[states.get(p.id)!] !== undefined).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || rank[states.get(a.id)!] - rank[states.get(b.id)!] || lastTouched(b) - lastTouched(a))
  const labelled = new Set(shown.slice(0, MAX_LABELS).map((p) => p.id))
  const quiet = [...open.filter((p) => states.get(p.id) === 'quiet'), ...shown.slice(MAX_LABELS)]
  const past = byAge.filter((p) => (p.resolvedAt || p.mergedAt) && now - (p.resolvedAt ?? p.mergedAt!) < 7 * DAY).slice(-6)
  const drawn = byAge.filter((p) => labelled.has(p.id) || past.includes(p))
  const from = Math.min(now - 3600e3, ...drawn.map((p) => p.createdAt))
  const side = new Map<string, -1 | 1>()
  drawn.forEach((p, i) => side.set(p.id, side.get(drawn.find((x) => x !== p && p.race && x.race === p.race)?.id ?? p.after ?? '') ?? (i % 2 ? 1 : -1)))
  const streams: Stream[] = drawn.map((p) => {
    const state = states.get(p.id)!
    const made = p.diff?.files.find((f) => /\.(md|pdf|docx|pptx|xlsx|csv|png|jpe?g|svg|gif)$/i.test(f.path))
    return {
      id: p.id, name: p.race ? `${activeRow(p)?.assignment.engine === 'codex' ? 'Codex' : 'Claude'}: ${p.title}` : p.title,
      sub: threadLine(p, state, approvals, plans), state, start: p.createdAt,
      end: p.resolvedAt ?? p.mergedAt ?? null, side: side.get(p.id)!, dotted: state === 'lined', after: p.after, race: p.race,
      ...(made && p.finishedAt ? { made: { name: baseName(made.path), image: /\.(png|jpe?g|svg|gif)$/i.test(made.path), at: p.finishedAt } } : {})
    }
  })
  if (quiet.length) streams.push({ id: 'quiet', name: `${quiet.length} ${quiet.length > shown.slice(MAX_LABELS).length ? 'quiet' : 'more'} thread${quiet.length === 1 ? '' : 's'}`, sub: '', state: 'quiet', start: from, end: null, side: 1, thin: 0.5 })
  for (const t of schedules.slice(0, 2)) streams.push({ id: `sched:${t.id}`, name: t.title || t.prompt.slice(0, 40), sub: nextRun(t, now), state: 'sched', start: now, end: null, side: 1, dotted: true })
  const count = (s: ThreadState) => open.filter((p) => states.get(p.id) === s)
  const [need, work, ready] = [count('need'), count('work'), count('ready')]
  const line = need.length ? `${need.length > 1 ? `${words(need.length)} threads need` : `${need[0].title} needs`} you${work.length ? `, ${work.length} working` : ''}`
    : work.length ? `${work.length > 1 ? `${words(work.length)} threads are` : `${work[0].title} is`} working`
    : ready.length ? `${ready.length > 1 ? `${words(ready.length)} threads are` : `${ready[0].title} is`} ready` : plans.length ? 'Quiet' : 'Nothing started yet'
  return { id: project.id, name: project.name, line, needs: need[0]?.id ?? null, streams, from }
}

// The time axis gives busy hours more room than empty nights. It runs from 0 to 1 and can be reversed.
export interface TimeAxis { toU: (t: number) => number; toT: (u: number) => number; marks: { u: number; label: string }[] }

export function timeAxis(from: number, now: number, events: number[]): TimeAxis {
  const points = [...new Set([from, ...events.filter((t) => t > from && t < now), now])].sort((a, b) => a - b)
  const size = points.slice(1).map((t, i) => Math.log1p((t - points[i]) / 6e5) + 0.15)
  const total = size.reduce((a, b) => a + b, 0) || 1
  const at = [0]
  for (const s of size) at.push(at.at(-1)! + s / total)
  const find = (v: number, list: number[]) => { let i = 0; while (i < list.length - 2 && v > list[i + 1]) i++; return i }
  const toU = (t: number) => { if (t >= now) return 1; const i = find(t, points); return Math.max(0, at[i] + (at[i + 1] - at[i]) * ((t - points[i]) / (points[i + 1] - points[i] || 1))) }
  const toT = (u: number) => { const i = find(u, at); return points[i] + (points[i + 1] - points[i]) * ((u - at[i]) / (at[i + 1] - at[i] || 1)) }
  const marks: TimeAxis['marks'] = []
  const day = new Date(from)
  day.setHours(24, 0, 0, 0)
  const days: number[] = []
  while (day.getTime() < now && days.length < 60) { days.push(day.getTime()); day.setDate(day.getDate() + 1) }
  const name = (t: number) => new Date(t).toDateString() === new Date(now).toDateString() ? 'Today' : now - t > 6 * DAY ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }) : new Date(t).toLocaleDateString([], { weekday: 'short' })
  for (const m of [{ u: 0, label: name(from) }, ...days.map((t) => ({ u: toU(t), label: name(t) }))]) {
    if (marks.length && m.u - marks.at(-1)!.u < 0.11) { if (marks.length > 1 || m.label === 'Today') marks[marks.length - 1] = m; continue }
    if (m.u < 0.9) marks.push(m)
  }
  marks.push({ u: 1, label: 'Now' })
  return { toU, toT, marks }
}

export function clock(t: number, now: number): string {
  const d = new Date(t)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date(now).toDateString() ? `Today ${time}` : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`
}

export interface Moment { at: number; text: string; planId?: string }

export function momentsSince(plans: Plan[], seen: number): Moment[] {
  const out: Moment[] = []
  for (const p of plans) {
    if (p.createdAt > seen) out.push({ at: p.createdAt, text: `${p.title} begins`, planId: p.id })
    if (p.finishedAt && p.finishedAt > seen && !p.waitUntil) out.push({ at: p.finishedAt, text: p.status === 'failed' ? `${p.title} did not finish` : canMerge(p) ? `${p.title} is waiting for your merge` : `${p.title} is ready`, planId: p.id })
    if (p.mergedAt && p.mergedAt > seen) out.push({ at: p.mergedAt, text: `${p.title} is merged`, planId: p.id })
  }
  return out.sort((a, b) => a.at - b.at)
}
