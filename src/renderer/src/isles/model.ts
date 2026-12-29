import type { CodeReview, ReviewComment } from '../../../core/codereview'
import type { PullQueueItem, QueueReviewer } from '../../../core/pullQueues'
import type { FileRisk } from '../../../shared/reviewRisk'
import { splitDiffByFile } from '../../../shared/reviewDiff'
import { HILLS } from './shader'

export type Tab = 'all' | 'needs' | 'mine' | 'reviewed' | 'merged' | 'history'
export type Queues = Partial<Record<'requested' | 'awaiting' | 'reviewed' | 'merged', PullQueueItem[]>>
export interface Leaf { path: string; name: string; order: number; kind: FileRisk['kind']; why: string; added: number; removed: number; read: boolean }
export interface Hill { path: string; name: string; x: number; z: number; r: number; h: number; quiet: boolean; read: boolean }
export interface Light { id: string; path: string; level: 1 | 2 | 3 | 4; open: boolean }
export interface Isle {
  key: string; url: string; title: string; repo: string; number: number; author: string; mine: boolean; asked: boolean; at: number
  added: number; removed: number; count: number; reviewers: QueueReviewer[]; review: CodeReview | null; tag: string; group: string | null; later?: number
}

export const openComment = (c: ReviewComment) => !c.published && !c.resolved && c.disposition !== 'false-positive'
export const level = (c: ReviewComment): 1 | 2 | 3 | 4 => c.published || c.resolved ? 4 : c.severity === 'high' ? 1 : c.severity === 'medium' ? 2 : 3
export const fileName = (path: string) => path.split('/').pop() || path
export const commentsOf = (isle: Pick<Isle, 'review' | 'tag'>) => (isle.review?.comments ?? []).filter((c) => !isle.tag || c.file.startsWith(isle.tag))
export const toLookAt = (isle: Pick<Isle, 'review' | 'tag'>) => commentsOf(isle).filter((c) => openComment(c) && !c.aside)

export function leavesOf(isle: Isle, diff: string): Leaf[] {
  const rated = new Map((isle.review?.files ?? []).map((f) => [f.path, f]))
  const files = diff ? splitDiffByFile(diff) : (isle.review?.files ?? []).map((f) => ({ path: f.path, added: f.added ?? 0, removed: f.removed ?? 0 }))
  return files.filter((f) => !isle.tag || f.path.startsWith(isle.tag)).map((f, i) => {
    const risk = rated.get(f.path)
    return { path: f.path, name: fileName(f.path), order: risk?.order ?? i, kind: risk?.kind ?? 'normal', why: risk?.note || risk?.why || '', added: f.added, removed: f.removed, read: risk?.read ?? false }
  }).sort((a, b) => a.order - b.order)
}

const noise = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296 }

// The path starts at the front of the island and winds to the back. Only the files that matter most become hills.
export function hillsOf(isle: Isle, leaves: Leaf[]): Hill[] {
  const marked = new Set(commentsOf(isle).map((c) => c.file))
  const known: Leaf[] = leaves.length ? leaves : Array.from({ length: Math.max(1, Math.min(isle.count || 3, 5)) }, (_, i) => {
    const share = 0.4 + noise(isle.key + i)
    return { path: String(i), name: '', order: i, kind: 'normal', why: '', added: isle.added * share / 3, removed: isle.removed * share / 3, read: false }
  })
  const kept = known.length <= HILLS ? known : [...known].sort((a, b) => +marked.has(b.path) - +marked.has(a.path) || a.order - b.order).slice(0, HILLS).sort((a, b) => a.order - b.order)
  const most = Math.max(...kept.map((f) => f.added + f.removed), 12)
  const turn = noise(isle.key) * 0.9 - 0.45
  return kept.map((f, i) => {
    const t = kept.length === 1 ? 0.5 : i / (kept.length - 1), size = Math.sqrt((f.added + f.removed + 2) / most), quiet = f.kind === 'quiet'
    const along = 0.42 * (t - 0.5), side = Math.sin(t * Math.PI * 2.2 + turn * 2) * (kept.length < 3 ? 0.05 : 0.15), jitter = (noise(f.path + isle.key) - 0.5) * 0.05
    const c = Math.cos(turn), s = Math.sin(turn)
    return { path: f.path, name: f.name, x: 0.5 + along * c - side * s + jitter, z: 0.52 + along * s * 0.7 + side * c - jitter, r: Math.min(1, 0.55 + size * 0.5) * (kept.length > 5 ? 0.09 : 0.115), h: quiet ? 0.05 : 0.09 + size * 0.2, quiet, read: f.read }
  })
}

const STATES = { approved: 'approved', changes: 'asked for changes', commented: 'commented', waiting: 'has not reviewed yet' }
export const says = (v: QueueReviewer, me: string) => v.name === me ? v.state === 'waiting' ? 'You have not reviewed yet' : `You ${STATES[v.state]}` : `${v.name} ${STATES[v.state]}`

export function stateOf(isle: Isle, me: string): { text: string; tone: '' | 'need' | 'ok' } {
  const r = isle.review
  if (r?.status === 'running') return { text: 'Being read', tone: '' }
  if (isle.later) return { text: `Later, ${new Date(isle.later).toLocaleDateString([], { weekday: 'long' })}`, tone: '' }
  if (r?.status === 'failed') return { text: 'Stopped', tone: 'need' }
  const left = toLookAt(isle), serious = left.some((c) => c.severity === 'high')
  if (isle.mine) {
    if (isle.reviewers.length) return { text: isle.reviewers.map((v) => says(v, me)).join(', '), tone: isle.reviewers.some((v) => v.state === 'changes') ? 'need' : isle.reviewers.every((v) => v.state === 'approved') ? 'ok' : '' }
    if (!r || r.quick) return { text: 'Nobody is asked yet', tone: '' }
  }
  if (r?.sent) return { text: r.sent.event === 'APPROVE' ? 'You approved' : r.sent.event === 'REQUEST_CHANGES' ? 'You asked for changes' : 'You commented', tone: 'ok' }
  if (!r || (r.quick && !left.length)) return { text: 'Not read yet', tone: '' }
  return left.length ? { text: `${left.length} to look at`, tone: serious ? 'need' : '' } : { text: 'Nothing left', tone: 'ok' }
}

// The order to merge them in, once the reviewers know it.
export function together(r: CodeReview) {
  const all = [r.pr, ...(r.related ?? [])], at = (p: CodeReview['pr']) => { const i = r.order?.indexOf(`${p.repo}#${p.number}`) ?? -1; return i < 0 ? 99 : i }
  return all.length > 1 ? [...all].sort((a, b) => at(a) - at(b)) : all
}

const WEEK = 7 * 86400e3
export function islesOf(reviews: CodeReview[], queues: Queues, keep: string | null, now = Date.now()): { isles: Isle[]; me: string } {
  const me = queues.awaiting?.[0]?.author ?? ''
  const rows = new Map<string, PullQueueItem>()
  for (const kind of ['reviewed', 'merged', 'requested', 'awaiting'] as const) for (const p of queues[kind] ?? []) rows.set(p.url.toLowerCase(), { ...rows.get(p.url.toLowerCase()), ...p, reviewers: p.reviewers.length ? p.reviewers : rows.get(p.url.toLowerCase())?.reviewers ?? [] })
  const requested = new Set((queues.requested ?? []).map((p) => p.url.toLowerCase())), awaiting = new Set((queues.awaiting ?? []).map((p) => p.url.toLowerCase()))
  const out = new Map<string, Isle>()
  const order = [...reviews].sort((a, b) => +(b.id === keep) - +(a.id === keep) || +!!a.quick - +!!b.quick || b.createdAt - a.createdAt)
  for (const r of order) {
    if (r.local ? r.id !== keep && r.status !== 'running' : false) continue
    const all = [r.pr, ...(r.related ?? [])]
    for (const pr of all) {
      const key = r.local ? `local:${r.id}` : pr.url.toLowerCase()
      if (out.has(key)) continue
      const row = rows.get(key), live = requested.has(key) || awaiting.has(key)
      if (r.id !== keep && r.status !== 'running' && !live && (r.quick || r.sent || now - r.createdAt > WEEK)) continue
      out.set(key, {
        key, url: r.local ? '' : pr.url, title: r.local ? pr.title : row?.title ?? (pr.title.startsWith('http') ? `${pr.repo} #${pr.number}` : pr.title), repo: r.local ? pr.repo : `${pr.owner}/${pr.repo}`, number: pr.number,
        author: row?.author ?? pr.author, mine: awaiting.has(key) || (!!me && (row?.author ?? pr.author) === me), asked: requested.has(key), at: Math.max(r.createdAt, row ? Date.parse(row.updatedAt) : 0),
        added: pr.additions || row?.added || 0, removed: pr.deletions || row?.removed || 0, count: pr.changedFiles || row?.files || 0, reviewers: row?.reviewers ?? [], review: r,
        tag: all.length > 1 ? `${pr.repo}#${pr.number}/` : '', group: all.length > 1 ? r.id : null
      })
    }
  }
  for (const [key, row] of rows) if (!out.has(key) && (requested.has(key) || awaiting.has(key))) out.set(key, {
    key, url: row.url, title: row.title, repo: row.repo, number: row.number, author: row.author, mine: awaiting.has(key), asked: requested.has(key), at: Date.parse(row.updatedAt),
    added: row.added, removed: row.removed, count: row.files, reviewers: row.reviewers, review: null, tag: '', group: null
  })
  const rank = (i: Isle) => i.review?.status === 'running' ? 0 : i.review && !i.review.quick && !i.review.sent ? 1 : i.asked ? 2 : 3
  const isles = [...out.values()].sort((a, b) => rank(a) - rank(b) || (a.group && a.group === b.group ? 0 : b.at - a.at))
  // Pull requests that were read together sit side by side, in the order to merge them.
  return { me, isles: isles.flatMap((i, at) => !i.group ? [i] : isles.findIndex((x) => x.group === i.group) === at ? together(i.review!).flatMap((p) => isles.find((x) => x.group === i.group && x.key === p.url.toLowerCase()) ?? []) : []) }
}

export function inTab(isle: Isle, tab: Tab) {
  return tab === 'all' || (tab === 'needs' ? !isle.later && (isle.asked || (!isle.mine && !!isle.review && !isle.review.sent && !isle.review.quick)) : tab === 'mine' && isle.mine)
}

export function ago(at: number, now = Date.now()) {
  const m = Math.max(0, Math.round((now - at) / 60000))
  return m < 1 ? 'Now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : m < 43200 ? `${Math.round(m / 1440)} d` : new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })
}
