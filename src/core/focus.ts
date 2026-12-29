import type { Relay } from './relay'
import { holds, type Focus, type FocusOver } from '../shared/focus'
import { needs, reviewAsksOf } from '../shared/sidebar'
import { lastDone } from '../shared/threadState'
import type { Plan } from '../shared/types'

// Focus time. Work goes on, but nothing asks for attention until it is over. It is kept across restarts.
export class FocusTime {
  private timer: NodeJS.Timeout | undefined

  constructor(private relay: Relay) {}

  get(): Focus | null { return this.relay.db.kvGet<Focus>('focus') ?? null }

  private save(f: Focus | null): void {
    if (f) this.relay.db.kvSet('focus', f)
    else this.relay.db.kvDelete('focus')
    this.relay.emit('focus', f)
  }

  start(minutes: number | null, later: Record<string, number> = {}): Focus {
    if (minutes !== null && !(minutes > 0 && minutes <= 24 * 60)) throw new Error('Choose how long to focus.')
    const now = Date.now(), f: Focus = { since: now, until: minutes === null ? null : now + minutes * 60_000, later, missed: [] }
    this.save(f)
    this.watch()
    return f
  }

  // The clock is checked, not counted, because a sleeping Mac does not count.
  watch(): void {
    this.stop()
    if (!this.get()?.until) return
    this.timer = setInterval(() => this.tick(), 5000)
    this.timer.unref()
  }
  stop(): void { clearInterval(this.timer) }
  tick(now = Date.now()): void { const f = this.get(); if (f?.until && f.until <= now) this.end(false) }

  // News that shows nowhere else later, such as a review that began by itself.
  miss(title: string): void {
    const f = this.get()
    if (f && !f.missed.includes(title)) this.relay.db.kvSet('focus', { ...f, missed: [...f.missed, title].slice(-4) })
  }

  end(byHand = true): FocusOver | null {
    const f = this.get()
    if (!f) return null
    this.stop()
    const over = { byHand, ...this.held(f), missed: f.missed }
    this.save(null)
    this.relay.emit('focus-over', over)
    return over
  }

  private held(f: Focus): { waiting: number; finished: number } {
    const { db } = this.relay, sessions = db.listSessions(), all = db.recentPlans()
    const plans: Record<string, Plan[]> = {}
    for (const p of all) (plans[p.sessionId] ??= []).push(p)
    const list = needs({ projects: db.listProjects(), sessions, plans, approvals: this.relay.pendingApprovals(), reviews: reviewAsksOf(this.relay.codeReviewer.list()), tickets: this.relay.tickets.list(), later: f.later })
      .filter((n) => holds(f, n) && !(n.projectId && this.relay.projectMeta(n.projectId).archived))
    const asked = new Set(list.flatMap((n) => n.plans.map((p) => p.id))), open = new Set(sessions.map((s) => s.id))
    return { waiting: list.length, finished: all.filter((p) => p.status === 'done' && lastDone(p) >= f.since && open.has(p.sessionId) && !asked.has(p.id)).length }
  }
}
