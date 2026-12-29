import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { Relay } from './relay'
import type { EngineId, Plan } from '../shared/types'
import { KEEPS, planResult, spareOf, type Later, type LaterJob, type LaterPrefs } from '../shared/later'
import { titleFrom } from './relay'
import { findModel, preferredModel } from './catalog'

const FRESH = 15 * 60_000
const MOST = 100

/* Small jobs that wait until a plan has something left just before it resets.
   One runs at a time on each plan, and the limit is read again before the next one. */
export class LaterJobs {
  private busy = false
  private asked: Partial<Record<EngineId, number>> = {}

  constructor(private relay: Relay) {
    relay.on('plan', (p: Plan) => { if (this.jobs().some((j) => j.planId === p.id)) this.settle() })
  }

  private jobs(): LaterJob[] { return this.relay.db.kvGet<LaterJob[]>('later') ?? [] }
  private prefs(): LaterPrefs { return { on: true, keep: 25, ...this.relay.db.kvGet<Partial<LaterPrefs>>('later-prefs') } }

  state(now = Date.now()): Later {
    const prefs = this.prefs(), pace = this.relay.limitPace(now)
    const fast = (e: EngineId) => pace.some((p) => p.engine === e && p.label === 'Weekly' && p.out !== null)
    return { jobs: this.jobs(), prefs, spare: this.relay.engines.getStatus().map((st) => spareOf(st, prefs.keep, now, fast(st.engine))) }
  }

  private put(jobs: LaterJob[]): void {
    this.relay.db.kvSet('later', jobs)
    this.relay.emit('later', this.state())
  }
  private change(id: string, patch: Partial<LaterJob>): void {
    this.put(this.jobs().map((j) => j.id === id ? { ...j, ...patch } : j))
  }

  save(o: { id?: string; prompt: string; projectId?: string | null; model?: string | null }): LaterJob {
    const prompt = o.prompt.trim().slice(0, 8000)
    if (!prompt) throw new Error('Say what should be done.')
    if (o.projectId && !this.relay.db.getProject(o.projectId)) throw new Error('That project was removed.')
    if (o.model && !findModel(this.relay.catalog(), o.model)) throw new Error('That model is not available.')
    const all = this.jobs(), old = all.find((j) => j.id === o.id)
    if (old?.state === 'running') throw new Error('This job is running.')
    if (!old && all.length >= MOST) throw new Error(`The list holds ${MOST} jobs. Remove some first.`)
    const job: LaterJob = { id: old?.id ?? randomUUID(), title: titleFrom(prompt), prompt, projectId: o.projectId ?? null, model: o.model ?? null, at: old?.at ?? Date.now(), state: 'waiting', sessionId: null }
    this.put(old ? all.map((j) => j.id === job.id ? job : j) : [...all, job])
    return job
  }

  delete(id: string): void {
    if (this.jobs().find((j) => j.id === id)?.state === 'running') throw new Error('This job is running. Stop it in its chat first.')
    this.put(this.jobs().filter((j) => j.id !== id))
  }

  set(o: Partial<LaterPrefs>): void {
    const now = this.prefs()
    this.relay.db.kvSet('later-prefs', { on: o.on ?? now.on, keep: KEEPS.find((k) => k === o.keep) ?? now.keep })
    this.relay.emit('later', this.state())
  }

  // Where each running job has got to, also after Thunder was closed in the middle of one.
  settle(): void {
    const { db } = this.relay, before = this.jobs()
    const after = before.map((j): LaterJob => {
      if (j.state === 'waiting' || !j.sessionId || j.state !== 'running' && !j.planId) return j
      if (!db.getSession(j.sessionId)) return j.state === 'running' ? { ...j, state: 'failed', says: 'Its chat was deleted.' } : j
      const plan = j.planId ? db.getPlan(j.planId) : null
      if (plan) {
        const over = !plan.waitUntil && ['done', 'failed', 'cancelled'].includes(plan.status)
        return { ...j, state: !over ? 'running' : plan.status === 'done' && plan.checks?.state !== 'failed' ? 'done' : 'failed', says: planResult(plan) }
      }
      if (this.relay.isBusy(j.sessionId) || this.starting.has(j.id)) return j
      if (this.relay.waits()[j.sessionId]) return { ...j, says: 'Reached the limit. It carries on after the reset.' }
      const last = db.listMessages(j.sessionId).at(-1)
      const error = (last?.meta as { error?: string } | null)?.error ?? (last?.role === 'system' ? last.content : last?.role === 'user' ? 'Thunder closed before it was finished.' : '')
      return error ? { ...j, state: 'failed', says: String(error).slice(0, 200) } : { ...j, state: 'done', says: undefined }
    })
    if (JSON.stringify(after) !== JSON.stringify(before)) this.put(after)
  }
  private starting = new Set<string>()

  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      this.settle()
      for (const { engine } of this.state().spare) {
        const job = this.next(engine)
        if (!job || !this.isReady(engine)) continue
        // What was read a while ago may not count work done outside Thunder.
        if (!await this.reread(engine) || !this.isReady(engine) || !this.prefs().on) continue
        const now = this.next(engine)
        if (now) void this.start(now.id, engine).catch(() => undefined)
      }
    } finally { this.busy = false }
  }

  private isReady(engine: EngineId): boolean { return this.state().spare.some((s) => s.engine === engine && s.ready) }
  private engineOf(model: string | null): EngineId | null { return model ? findModel(this.relay.catalog(), model)?.engine ?? null : null }

  private next(engine: EngineId): LaterJob | undefined {
    const all = this.jobs()
    if (!this.prefs().on || all.some((j) => j.state === 'running' && this.engineOf(this.relay.db.getSession(j.sessionId ?? '')?.model ?? null) === engine)) return
    return all.find((j) => j.state === 'waiting' && (!j.model || this.engineOf(j.model) === engine))
  }

  private async reread(engine: EngineId): Promise<boolean> {
    if (engine === 'codex') { await this.relay.engines.refreshCodex(); return true }
    const readAt = Math.max(this.asked.claude ?? 0, ...this.relay.db.latestLimits('claude').map((w) => w.readAt))
    if (Date.now() - readAt < FRESH) return true
    // Claude Code only says what is left when it answers, so ask it for one word.
    this.asked.claude = Date.now()
    const model = preferredModel(this.relay.catalog(), 'claude', 'light')
    return !!model && (await this.relay.oneShot({ engine: 'claude', model: model.id, effort: 'low', prompt: 'Reply with the word OK.' })).ok
  }

  async start(id: string, on?: EngineId): Promise<string> {
    const job = this.jobs().find((j) => j.id === id)
    if (!job) throw new Error('This job was removed.')
    if (job.state === 'running') throw new Error('This job is already running.')
    const { relay } = this, catalog = relay.catalog()
    try {
      const project = job.projectId ? relay.db.getProject(job.projectId) : null
      if (job.projectId && !project) throw new Error('Its project was removed.')
      if (project && !existsSync(project.path)) throw new Error('Its project folder is gone.')
      const engine = on ?? relay.getSettings().defaultEngine
      const model = job.model ? findModel(catalog, job.model) : preferredModel(catalog, engine, 'mid') ?? catalog.find((m) => m.engine === engine)
      if (!model) throw new Error('Its model is not available.')
      const session = relay.createSession({ projectId: job.projectId, title: job.title, model: model.id })
      this.starting.add(id)
      this.change(id, { state: 'running', sessionId: session.id, planId: null, ranAt: Date.now(), says: undefined })
      void relay.startWork(session.id, job.prompt, { model: session.model, effort: session.effort }, (planId) => this.change(id, { planId }))
        .catch((e: Error) => this.change(id, { state: 'failed', says: e.message.slice(0, 200) }))
        .finally(() => { this.starting.delete(id); this.settle() })
      return session.id
    } catch (e) {
      this.change(id, { state: 'failed', says: (e as Error).message.slice(0, 200) })
      throw e
    }
  }
}
