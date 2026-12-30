import type { Relay } from './relay'
import { hideBrief } from '../shared/brief'
import { addSpend, allTokens, noSpend, type Spend } from '../shared/prices'
import { lastDone } from '../shared/threadState'
import type { Plan } from '../shared/types'
import { weekStart, type Week, type WeekThread, type WeekUse } from '../shared/week'

const TOP = 4
const firstLine = (p: Plan) => hideBrief(p.rows.findLast((r) => r.status === 'failed')?.resultSummary ?? p.rows.at(-1)?.resultSummary ?? '').replace(/[*_`#>]/g, '').split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 160)

// One week from what Thunder already keeps. No model reads it, so it costs nothing to open.
export function lookBack(relay: Relay, weeks = 0, now = Date.now()): Week {
  const { db } = relay, start = weekStart(now, weeks), end = weekStart(now, weeks + 1)
  const names = new Map(db.listProjects().map((p) => [p.id, p.name]))
  const sessions = new Map<string, ReturnType<typeof db.getSession>>()
  const session = (id: string) => { if (!sessions.has(id)) sessions.set(id, db.getSession(id)); return sessions.get(id) ?? null }
  const service = db.kvGet<string>('service:session')

  const done: WeekThread[] = [], failed: WeekThread[] = []
  for (const p of db.plansTouched(start)) {
    const at = lastDone(p), s = session(p.sessionId)
    if (!s || at < start || at >= end || s.title.startsWith('Dia · ') || !['done', 'failed'].includes(p.status)) continue
    const row: WeekThread = { id: p.id, sessionId: s.id, projectId: s.projectId, title: p.title, from: names.get(s.projectId ?? '') ?? 'Chat', at }
    if (p.status === 'done') done.push({ ...row, merged: !!p.mergedAt })
    else failed.push({ ...row, why: firstLine(p) })
  }
  const newest = (a: WeekThread, b: WeekThread) => b.at - a.at

  const plans = (['claude', 'codex'] as const).map((engine) => {
    const by = new Map<string, Spend & Omit<WeekUse, 'share'>>()
    for (const u of db.usageRows(start, {}, end)) {
      if (u.engine !== engine) continue
      const s = session(u.sessionId), plan = u.planId ? db.getPlan(u.planId) : null
      const dia = !!s && !s.projectId && s.title.startsWith('Dia · '), own = u.sessionId === service, gone = !s || !!u.planId && !plan
      const id = own ? 'own' : dia ? 'dia' : gone ? 'gone' : plan?.id ?? s.id
      if (!by.has(id)) by.set(id, { ...noSpend(), id, planId: plan?.id ?? null, sessionId: u.sessionId, projectId: s?.projectId ?? null, gone: own || dia || gone,
        title: own ? 'Thunder’s small jobs' : dia ? 'Dia' : gone ? 'Deleted chats and threads' : plan?.title ?? s!.title, from: own || dia || gone ? '' : names.get(s!.projectId ?? '') ?? 'Chat' })
      addSpend(by.get(id)!, u.engine, u.model, u.tokens)
    }
    // Price stands in for how heavy a turn was. A model without a price counts by its tokens, and only when none has one.
    const rows = [...by.values()], priced = rows.some((r) => r.usd > 0), weight = (r: Spend) => priced ? r.usd : allTokens(r.tokens)
    const total = rows.reduce((a, r) => a + weight(r), 0)
    const sorted = rows.filter((r) => weight(r) > 0).sort((a, b) => weight(b) - weight(a))
    const peak = db.limitPeak(engine, start, end)
    return { engine, peak: peak?.used ?? null, exact: peak?.exact ?? true, more: Math.max(0, sorted.length - TOP),
      top: sorted.slice(0, TOP).map((r): WeekUse => ({ id: r.id, planId: r.planId, sessionId: r.sessionId, projectId: r.projectId, title: r.title, from: r.from, gone: r.gone, share: weight(r) / total })) }
  }).filter((p) => p.top.length || p.peak !== null)

  return { start, end, done: done.sort(newest), failed: failed.sort(newest), chats: db.chatsAnswered(start, end), plans, earlier: (db.firstSessionAt() ?? now) < start }
}
