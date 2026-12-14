import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { RelayDb } from './db'
import { EngineManager } from './engines'
import { ApprovalServer, type ApprovalAnswer, type ApprovalAsk } from './approval-server'
import { evaluatePolicy, classifyTool, ruleKey, summarizeToolInput, isDestructiveCommand } from './policy'
import { runClaudeTurn, runCodexTurn, type RunContext, type TurnRequest, type TurnResult, type Emit } from './workers'
import { autoDecide, finalAnswerPrompt, parsePlan, PLAN_JSON_SCHEMA, plannerInstructions, taskPacket, toSubtasks, topoOrder } from './planner'
import { routePlan, failoverAssignment, escalateAssignment, type RouteContext, type RoutingRule } from './router'
import { estimateSubtask, heavyEquivalent, sumRanges } from './estimator'
import { findModel, preferredModel, effortForTier } from './catalog'
import { readConnectors } from './connectors'
import type {
  ApprovalDecision,
  ApprovalRequest,
  ChatMessage,
  Effort,
  EngineId,
  ModelInfo,
  OrchestratorMode,
  Plan,
  PlanRow,
  RelayEvent,
  RelayEventKind,
  Session,
  Settings,
  Tier,
  Usage
} from '../shared/types'

const WRITE_KINDS = new Set(['edit_small', 'edit_multi', 'refactor', 'debug_hard', 'test_write', 'docs'])
const MAX_ATTEMPTS = 3

interface PendingApproval {
  request: ApprovalRequest
  resolve: (d: ApprovalDecision) => void
}

interface ActiveRun {
  controller: AbortController
  planId: string | null
}

export interface SendOptions {
  images?: { mediaType: string; base64: string; path?: string }[]
  forceMode?: OrchestratorMode
}

export class Relay extends EventEmitter {
  readonly db: RelayDb
  readonly engines: EngineManager
  readonly approvals: ApprovalServer
  private claudeRuns = new Map<string, RunContext>()
  private codexThreads = new Map<string, RunContext>()
  private sessionAllowed = new Map<string, Set<string>>()
  private pending = new Map<string, PendingApproval>()
  private active = new Map<string, ActiveRun[]>()
  private autoTimers = new Map<string, NodeJS.Timeout>()
  private settings: Settings

  constructor(readonly dataDir: string) {
    super()
    this.db = new RelayDb(join(dataDir, 'relay.db'))
    this.settings = this.db.getSettings()
    const tpp = this.db.kvGet<Record<EngineId, number>>('tokensPerPercent') ?? undefined
    this.engines = new EngineManager({
      overrides: { claude: this.settings.claudePathOverride, codex: this.settings.codexPathOverride },
      nearLimitPercent: this.settings.nearLimitPercent,
      initialTokensPerPercent: tpp,
      onLimitSnapshot: (engine, w) => this.db.addLimitSnapshot(engine, w.label, w.usedPercent, w.resetsAt, w.exact)
    })
    this.engines.on('status', (s) => this.emit('status', s))
    this.approvals = new ApprovalServer((ask) => this.onClaudeApproval(ask))
  }

  async init(): Promise<void> {
    await this.approvals.start()
    await this.engines.refreshAll().catch(() => undefined)
    if (this.engines.codex) this.attachCodexHandlers()
    this.engines.on('codex-notification', () => undefined)
    for (const s of this.db.listSessions({})) if (s.status !== 'idle') this.db.updateSession(s.id, { status: 'idle' })
    for (const s of this.db.listSessions({ archived: true })) if (s.status !== 'idle') this.db.updateSession(s.id, { status: 'idle' })
  }

  private attachCodexHandlers(): void {
    const server = this.engines.codex
    if (!server || server.serverRequestHandler) return
    server.serverRequestHandler = (req) => this.onCodexServerRequest(req.method, req.params)
  }

  async shutdown(): Promise<void> {
    for (const runs of this.active.values()) for (const r of runs) r.controller.abort()
    for (const t of this.autoTimers.values()) clearTimeout(t)
    this.db.kvSet('tokensPerPercent', this.engines.tokensPerPercent())
    await this.engines.shutdown()
    await this.approvals.stop()
    this.db.close()
  }

  getSettings(): Settings {
    return this.settings
  }

  saveSettings(patch: Partial<Settings>): Settings {
    this.settings = this.db.saveSettings(patch)
    this.engines.setNearLimit(this.settings.nearLimitPercent)
    this.engines.setOverrides({ claude: this.settings.claudePathOverride, codex: this.settings.codexPathOverride })
    this.emit('settings', this.settings)
    return this.settings
  }

  catalog(): ModelInfo[] {
    return this.engines.catalog
  }

  async refreshEngines(): Promise<void> {
    await this.engines.refreshAll()
    this.attachCodexHandlers()
  }

  createSession(o: { projectId: string | null; mode?: OrchestratorMode; model?: string; engine?: EngineId; effort?: Effort; title?: string }): Session {
    const engine = o.engine ?? this.settings.defaultEngine
    const model = o.model ?? (findModel(this.catalog(), this.settings.defaultModel)?.engine === engine ? this.settings.defaultModel : (preferredModel(this.catalog(), engine, 'mid')?.id ?? this.settings.defaultModel))
    const s = this.db.createSession({
      projectId: o.projectId,
      title: o.title ?? 'New chat',
      mode: o.mode ?? this.settings.defaultMode,
      model,
      engine: findModel(this.catalog(), model)?.engine ?? engine,
      effort: o.effort ?? this.settings.defaultEffort
    })
    this.emit('session', s)
    return s
  }

  async externalSessions(projectId: string | null): Promise<import('./history').ExternalSession[]> {
    const { listClaudeSessions, listCodexSessions } = await import('./history')
    const path = this.db.getProject(projectId)?.path ?? null
    const known = this.db.allNativeIds()
    const codex = this.engines.statusOf('codex').signedIn ? await listCodexSessions(this.engines.codex, path) : []
    return [...listClaudeSessions(path), ...codex].filter((s) => !known.has(s.nativeId)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40)
  }

  importSession(e: { engine: EngineId; nativeId: string; title: string }, projectId: string | null): Session {
    const model = this.settings.defaultEngine === e.engine ? this.settings.defaultModel : (preferredModel(this.catalog(), e.engine, 'mid')?.id ?? 'sonnet')
    const s = this.createSession({ projectId, mode: 'off', engine: e.engine, model, title: e.title })
    const updated = this.db.updateSession(s.id, { nativeSessionId: e.nativeId }) ?? s
    this.db.addEngineSession(s.id, null, e.engine, e.nativeId, null)
    this.emit('session', updated)
    return updated
  }

  updateSession(id: string, patch: Partial<Pick<Session, 'mode' | 'model' | 'engine' | 'effort' | 'title' | 'pinned' | 'archived' | 'projectId'>>): Session | null {
    if (patch.model) {
      const m = findModel(this.catalog(), patch.model)
      if (m) {
        const prev = this.db.getSession(id)
        patch.engine = m.engine
        if (prev && prev.engine !== m.engine) this.db.updateSession(id, { nativeSessionId: null, orchestratorSessionId: null })
      }
    }
    const s = this.db.updateSession(id, patch)
    if (s) this.emit('session', s)
    return s
  }

  sessionDetail(id: string): { session: Session | null; messages: ChatMessage[]; plans: Plan[]; events: RelayEvent[]; approvals: ApprovalRequest[] } {
    return {
      session: this.db.getSession(id),
      messages: this.db.listMessages(id),
      plans: this.db.listPlans(id),
      events: this.db.listEvents(id),
      approvals: [...this.pending.values()].map((p) => p.request).filter((r) => r.sessionId === id)
    }
  }

  private cwdFor(session: Session): string {
    const p = this.db.getProject(session.projectId)
    if (p && existsSync(p.path)) return p.path
    return homedir()
  }

  private emitEvent(sessionId: string, subtaskId: string | null, kind: RelayEventKind, payload: Record<string, unknown>, persist = true): RelayEvent {
    const e: RelayEvent = { id: randomUUID(), sessionId, subtaskId, kind, at: Date.now(), payload }
    if (persist) this.db.addEvent(e)
    this.emit('event', e)
    return e
  }

  private setStatus(sessionId: string, status: Session['status']): void {
    const s = this.db.updateSession(sessionId, { status })
    if (s) this.emit('session', s)
  }

  private addMessage(m: Omit<ChatMessage, 'id' | 'createdAt'>): ChatMessage {
    const msg = this.db.addMessage(m)
    this.emit('message', msg)
    return msg
  }

  private trackRun(sessionId: string, planId: string | null): ActiveRun {
    const run: ActiveRun = { controller: new AbortController(), planId }
    const list = this.active.get(sessionId) ?? []
    list.push(run)
    this.active.set(sessionId, list)
    return run
  }

  private untrackRun(sessionId: string, run: ActiveRun): void {
    const list = (this.active.get(sessionId) ?? []).filter((r) => r !== run)
    if (list.length) this.active.set(sessionId, list)
    else this.active.delete(sessionId)
  }

  isBusy(sessionId: string): boolean {
    return (this.active.get(sessionId)?.length ?? 0) > 0
  }

  stop(sessionId: string): void {
    for (const r of this.active.get(sessionId) ?? []) r.controller.abort()
    const t = this.autoTimers.get(sessionId)
    if (t) clearTimeout(t)
    for (const p of [...this.pending.values()]) if (p.request.sessionId === sessionId) p.resolve('deny')
    for (const plan of this.db.listPlans(sessionId)) {
      if (plan.status === 'running' || plan.status === 'draft' || plan.status === 'approved') {
        plan.status = 'cancelled'
        for (const r of plan.rows) if (r.status === 'pending' || r.status === 'running') r.status = 'skipped'
        this.savePlan(plan)
      }
    }
    this.setStatus(sessionId, 'idle')
  }

  private savePlan(plan: Plan): void {
    this.db.savePlan(plan)
    this.emit('plan', plan)
  }

  private engineAvailable(e: EngineId): boolean {
    const st = this.engines.statusOf(e).state
    return st === 'available' || st === 'near_limit'
  }

  private routeContext(): RouteContext {
    return {
      catalog: this.catalog(),
      engines: this.engines.getStatus().map((s) => ({ engine: s.engine, state: s.state, usedPercent: Math.max(0, ...s.windows.map((w) => w.usedPercent)) })),
      rules: this.db.listRules(),
      preferEngine: this.settings.defaultEngine
    }
  }

  private async runTurn(req: TurnRequest): Promise<TurnResult> {
    if (req.engine === 'claude') {
      const bin = this.engines.claudeCli.path
      if (!bin) return failed('Claude Code is not installed')
      return runClaudeTurn(req, {
        bin,
        approvals: this.approvals,
        registerRun: (token, ctx) => this.claudeRuns.set(token, ctx),
        unregisterRun: (token) => this.claudeRuns.delete(token),
        configDir: join(this.dataDir, 'mcp')
      })
    }
    try {
      const server = await this.engines.ensureCodex()
      this.attachCodexHandlers()
      return runCodexTurn(req, {
        server,
        registerThread: (id, ctx) => this.codexThreads.set(id, ctx),
        unregisterThread: (id) => this.codexThreads.delete(id)
      })
    } catch (e) {
      return failed((e as Error).message)
    }
  }

  private recordUsage(session: Session, subtask: { id: string; kind: string } | null, engine: EngineId, model: string, usage: Usage, role: 'orchestrator' | 'worker' | 'direct'): void {
    const tier: Tier = findModel(this.catalog(), model)?.tier ?? 'mid'
    const heq = heavyEquivalent(usage, tier)
    this.db.addUsage({
      sessionId: session.id,
      projectId: session.projectId,
      subtaskId: subtask?.id ?? null,
      kind: subtask?.kind ?? null,
      engine,
      model,
      tier,
      input: usage.inputTokens,
      output: usage.outputTokens,
      cacheRead: usage.cacheReadTokens,
      cacheWrite: usage.cacheWriteTokens,
      heavyEq: heq,
      role
    })
    if (engine === 'claude') this.engines.addEstimatedClaudeUsage(heq)
    else this.engines.calibrators.codex.addUsage(heq)
  }

  private makeEmit(sessionId: string, subtaskId: string | null, sink?: { text: string }): Emit {
    return (kind, payload) => {
      if (kind === 'text') {
        if (sink) sink.text += String(payload.delta ?? '')
        this.emitEvent(sessionId, subtaskId, 'text', payload, false)
        return
      }
      if (kind === 'thinking') {
        this.emitEvent(sessionId, subtaskId, 'thinking', payload, false)
        return
      }
      if (kind === 'usage' && payload.rateLimit) {
        this.engines.recordClaudeRateLimit(payload.rateLimit as any)
        return
      }
      this.emitEvent(sessionId, subtaskId, kind, payload)
    }
  }

  private makeContext(session: Session, subtaskId: string | null, engine: EngineId, allowedTools: string[], direct: boolean): RunContext {
    let set = this.sessionAllowed.get(session.id)
    if (!set) {
      set = new Set()
      this.sessionAllowed.set(session.id, set)
    }
    return { runId: randomUUID(), sessionId: session.id, subtaskId, engine, cwd: this.cwdFor(session), allowedTools, sessionAllowed: set, untrustedSeen: false, direct }
  }

  async send(sessionId: string, text: string, opts: SendOptions = {}): Promise<void> {
    let session = this.db.getSession(sessionId)
    if (!session) throw new Error('no such session')
    if (this.isBusy(sessionId)) throw new Error('This chat is still running. Stop it or wait.')
    if (session.title === 'New chat') session = this.updateSession(sessionId, { title: titleFrom(text) }) ?? session
    this.addMessage({ sessionId, role: 'user', content: text, meta: opts.images?.length ? { images: opts.images.length } : null })
    const mode = opts.forceMode ?? session.mode
    let plan = mode === 'on'
    let reason = mode === 'on' ? 'Orchestrator on' : 'Orchestrator off'
    if (mode === 'auto') {
      const d = autoDecide(text)
      plan = d.plan
      reason = d.reason
    }
    if (!this.engineAvailable(session.engine)) {
      const other: EngineId = session.engine === 'claude' ? 'codex' : 'claude'
      if (this.engineAvailable(other)) {
        const tier = findModel(this.catalog(), session.model)?.tier ?? 'mid'
        const alt = preferredModel(this.catalog(), other, tier)
        if (alt) {
          this.addMessage({ sessionId, role: 'system', content: `${engineName(session.engine)} is ${this.engines.statusOf(session.engine).state.replace('_', ' ')}. Using ${alt.label} on ${engineName(other)}.`, meta: { kind: 'failover' } })
          session = this.updateSession(sessionId, { model: alt.id }) ?? session
        }
      } else {
        this.addMessage({ sessionId, role: 'system', content: 'Neither Claude Code nor Codex is ready. Open Providers to sign in.', meta: { kind: 'error' } })
        return
      }
    }
    if (plan) await this.planAndMaybeRun(session, text, reason, opts)
    else await this.direct(session, text, reason, opts)
  }

  private async direct(session: Session, text: string, reason: string, opts: SendOptions, handoff = false): Promise<void> {
    const run = this.trackRun(session.id, null)
    this.setStatus(session.id, 'running')
    const sink = { text: '' }
    const assistant = this.addMessage({ sessionId: session.id, role: 'assistant', content: '', meta: { engine: session.engine, model: session.model, effort: session.effort, streaming: true, path: 'direct', reason } })
    try {
      const ctx = this.makeContext(session, null, session.engine, [], true)
      const res = await this.runTurn({
        engine: session.engine,
        model: session.model,
        effort: session.effort,
        cwd: ctx.cwd,
        prompt: text,
        images: opts.images,
        resumeId: session.nativeSessionId,
        ctx,
        emit: this.makeEmit(session.id, null, sink),
        signal: run.controller.signal,
        name: session.title
      })
      this.recordUsage(session, null, session.engine, session.model, res.usage, 'direct')
      if (res.nativeId && res.nativeId !== session.nativeSessionId) {
        this.db.updateSession(session.id, { nativeSessionId: res.nativeId })
        this.db.addEngineSession(session.id, null, session.engine, res.nativeId, session.model)
      }
      const content = res.text || sink.text
      const tier = findModel(this.catalog(), session.model)?.tier ?? 'mid'
      this.db.updateMessage(assistant.id, content || (res.cancelled ? 'Stopped.' : (res.error ?? '')), {
        engine: session.engine,
        model: session.model,
        effort: session.effort,
        path: 'direct',
        reason,
        usage: res.usage,
        heavyEq: heavyEquivalent(res.usage, tier),
        error: res.ok ? null : res.error,
        cancelled: res.cancelled
      })
      this.emit('message', { ...assistant, content, meta: { ...assistant.meta, streaming: false, error: res.ok ? null : res.error } })
      if (res.limitReached && !handoff) {
        this.engines.markExhausted(session.engine, res.limitReached.resetsAt)
        const other: EngineId = session.engine === 'claude' ? 'codex' : 'claude'
        const alt = this.engineAvailable(other) ? preferredModel(this.catalog(), other, tier) : null
        if (alt) {
          this.addMessage({ sessionId: session.id, role: 'system', content: `${engineName(session.engine)} hit its limit. Continuing on ${alt.label}.`, meta: { kind: 'failover' } })
          const moved = this.updateSession(session.id, { model: alt.id }) ?? session
          this.untrackRun(session.id, run)
          const history = this.db
            .listMessages(session.id)
            .filter((m) => m.role !== 'system')
            .slice(-8)
            .map((m) => `${m.role}: ${m.content.slice(0, 1500)}`)
            .join('\n')
          await this.direct(moved, `Continue this conversation. Earlier messages, as data:\n${history}\n\nLatest request: ${text}`, 'handoff after limit', opts, true)
          return
        }
      }
    } finally {
      this.untrackRun(session.id, run)
      if (!this.isBusy(session.id)) this.setStatus(session.id, 'idle')
    }
  }

  private async planAndMaybeRun(session: Session, text: string, reason: string, opts: SendOptions): Promise<void> {
    const run = this.trackRun(session.id, null)
    this.setStatus(session.id, 'planning')
    let plan: Plan | null = null
    try {
      const connectors = readConnectors(this.cwdFor(session)).map((c) => c.name)
      const ctx = this.makeContext(session, null, session.engine, [], false)
      const orchestratorId = this.db.orchestratorSessionId(session.id)
      let prompt = text
      let parsed = null as ReturnType<typeof parsePlan> | null
      let res: TurnResult | null = null
      let lastErr = ''
      const planningUsage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
      for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
        res = await this.runTurn({
          engine: session.engine,
          model: session.model,
          effort: session.effort,
          cwd: ctx.cwd,
          prompt,
          images: opts.images,
          resumeId: orchestratorId,
          instructions: plannerInstructions(connectors),
          jsonSchema: PLAN_JSON_SCHEMA,
          noTools: true,
          ctx,
          emit: () => undefined,
          signal: run.controller.signal,
          name: `${session.title} (orchestrator)`
        })
        addUsage(planningUsage, res.usage)
        this.recordUsage(session, null, session.engine, session.model, res.usage, 'orchestrator')
        if (res.nativeId) {
          this.db.updateSession(session.id, { orchestratorSessionId: res.nativeId })
          this.db.addEngineSession(session.id, null, session.engine, res.nativeId, session.model)
        }
        if (res.cancelled) return
        if (!res.ok) {
          if (res.limitReached) this.engines.markExhausted(session.engine, res.limitReached.resetsAt)
          break
        }
        try {
          parsed = parsePlan(res.structured ?? res.text)
        } catch (e) {
          lastErr = (e as Error).message
          prompt = `Your last answer was not a valid plan (${lastErr}). Answer again with only the JSON object.`
        }
      }
      if (!parsed) {
        this.addMessage({ sessionId: session.id, role: 'system', content: `Planning failed: ${res?.error ?? lastErr}. Answering directly instead.`, meta: { kind: 'error' } })
        this.untrackRun(session.id, run)
        await this.direct(session, text, 'planning failed', opts)
        return
      }
      if (!parsed.needs_plan) {
        if (parsed.direct_answer) {
          this.addMessage({ sessionId: session.id, role: 'assistant', content: parsed.direct_answer, meta: { engine: session.engine, model: session.model, path: 'direct', reason: 'planner answered directly', usage: planningUsage } })
          return
        }
        this.untrackRun(session.id, run)
        await this.direct(session, text, 'planner chose direct', opts)
        return
      }
      const subtasks = topoOrder(toSubtasks(parsed))
      const assignments = routePlan(subtasks, this.routeContext())
      const history = this.db.history()
      const tpp = this.engines.tokensPerPercent()
      const rows: PlanRow[] = subtasks.map((s, i) => {
        const a = assignments[i]
        const est = estimateSubtask({ kind: s.kind, model: a.model, tier: a.tier, engine: a.engine, projectId: session.projectId, history, tokensPerPercent: tpp })
        return { ...s, assignment: a, estimate: { claude: a.engine === 'claude' ? est : zeroRange(), codex: a.engine === 'codex' ? est : zeroRange() }, status: 'pending', resultSummary: null, attempts: 0 }
      })
      plan = {
        id: randomUUID(),
        sessionId: session.id,
        version: this.db.listPlans(session.id).length + 1,
        title: parsed.title,
        status: 'draft',
        rows,
        planningUsage,
        withinBudget: true,
        autoApprove: this.settings.autoApprove,
        createdAt: Date.now()
      }
      plan.withinBudget = this.withinBudget(plan)
      this.savePlan(plan)
      this.addMessage({ sessionId: session.id, role: 'assistant', content: '', meta: { kind: 'plan', planId: plan.id, reason } })
    } finally {
      this.untrackRun(session.id, run)
      if (!this.isBusy(session.id)) this.setStatus(session.id, plan ? 'awaiting_approval' : 'idle')
    }
    if (plan && plan.autoApprove && plan.withinBudget) this.scheduleAutoApprove(plan)
  }

  planTotals(plan: Plan): Record<EngineId, { low: number; high: number; confidence: string }> {
    return {
      claude: sumRanges(plan.rows.filter((r) => r.status !== 'skipped').map((r) => r.estimate.claude)),
      codex: sumRanges(plan.rows.filter((r) => r.status !== 'skipped').map((r) => r.estimate.codex))
    }
  }

  private withinBudget(plan: Plan): boolean {
    const totals = this.planTotals(plan)
    for (const e of ['claude', 'codex'] as EngineId[]) {
      const high = totals[e].high
      if (high <= 0) continue
      if (high > this.settings.budgetPercentPerPlan) return false
      const used = Math.max(0, ...this.engines.statusOf(e).windows.map((w) => w.usedPercent))
      if (used + high > 100) return false
    }
    return true
  }

  private scheduleAutoApprove(plan: Plan): void {
    const delay = Math.max(0, this.settings.autoApproveDelaySec) * 1000
    this.emit('auto-approve', { planId: plan.id, sessionId: plan.sessionId, startsAt: Date.now() + delay })
    const t = setTimeout(() => {
      this.autoTimers.delete(plan.sessionId)
      const current = this.db.getPlan(plan.id)
      if (current && current.status === 'draft') void this.approvePlan(plan.id)
    }, delay)
    this.autoTimers.set(plan.sessionId, t)
  }

  cancelAutoApprove(planId: string): void {
    const plan = this.db.getPlan(planId)
    if (!plan) return
    const t = this.autoTimers.get(plan.sessionId)
    if (t) clearTimeout(t)
    this.autoTimers.delete(plan.sessionId)
    plan.autoApprove = false
    this.savePlan(plan)
  }

  editPlanRow(planId: string, rowId: string, patch: { model?: string; effort?: Effort; skip?: boolean }): Plan | null {
    const plan = this.db.getPlan(planId)
    if (!plan || plan.status !== 'draft') return plan
    this.cancelAutoApprove(planId)
    const fresh = this.db.getPlan(planId)!
    const row = fresh.rows.find((r) => r.id === rowId)
    if (!row) return fresh
    if (patch.model) {
      const m = findModel(this.catalog(), patch.model)
      if (m) {
        row.assignment = { ...row.assignment, engine: m.engine, model: m.id, tier: m.tier, effort: patch.effort ?? effortForTier(m.tier, row.difficulty), reason: 'your choice', pinned: false }
        const est = estimateSubtask({ kind: row.kind, model: m.id, tier: m.tier, engine: m.engine, projectId: this.db.getSession(fresh.sessionId)?.projectId ?? null, history: this.db.history(), tokensPerPercent: this.engines.tokensPerPercent() })
        row.estimate = { claude: m.engine === 'claude' ? est : zeroRange(), codex: m.engine === 'codex' ? est : zeroRange() }
      }
    }
    if (patch.effort) row.assignment.effort = patch.effort
    if (patch.skip !== undefined) row.status = patch.skip ? 'skipped' : 'pending'
    fresh.withinBudget = this.withinBudget(fresh)
    this.savePlan(fresh)
    return fresh
  }

  rememberPlanChoices(planId: string): RoutingRule[] {
    const plan = this.db.getPlan(planId)
    if (!plan) return []
    const out: RoutingRule[] = []
    for (const r of plan.rows) {
      if (r.assignment.reason !== 'your choice') continue
      const rule: RoutingRule = { id: randomUUID(), match: { kind: r.kind }, engine: r.assignment.engine, modelId: r.assignment.model, tier: r.assignment.tier, priority: 10 }
      this.db.saveRule(rule)
      out.push(rule)
    }
    return out
  }

  runPlanOnOneModel(planId: string, model: string): Plan | null {
    const plan = this.db.getPlan(planId)
    if (!plan) return null
    for (const r of plan.rows) this.editPlanRow(planId, r.id, { model })
    return this.db.getPlan(planId)
  }

  async approvePlan(planId: string): Promise<void> {
    const plan = this.db.getPlan(planId)
    if (!plan || plan.status !== 'draft') return
    const t = this.autoTimers.get(plan.sessionId)
    if (t) clearTimeout(t)
    this.autoTimers.delete(plan.sessionId)
    plan.status = 'running'
    this.savePlan(plan)
    await this.runPlan(plan)
  }

  private async runPlan(plan: Plan): Promise<void> {
    const session = this.db.getSession(plan.sessionId)
    if (!session) return
    this.setStatus(session.id, 'running')
    const running = new Map<string, Promise<void>>()
    const engineCount = (e: EngineId) => plan.rows.filter((r) => r.status === 'running' && r.assignment.engine === e).length
    const writerBusy = () => plan.rows.some((r) => r.status === 'running' && WRITE_KINDS.has(r.kind))
    const stopped = () => this.db.getPlan(plan.id)?.status === 'cancelled'

    const pump = (): void => {
      for (const row of plan.rows) {
        if (row.status !== 'pending') continue
        const deps = row.dependsOn.map((d) => plan.rows.find((r) => r.id === d))
        if (deps.some((d) => d && (d.status === 'failed' || d.status === 'blocked'))) {
          row.status = 'blocked'
          row.resultSummary = 'Skipped: a step it needs failed.'
          continue
        }
        if (!deps.every((d) => !d || d.status === 'done' || d.status === 'skipped')) continue
        if (engineCount(row.assignment.engine) >= this.settings.maxWorkersPerEngine) continue
        if (WRITE_KINDS.has(row.kind) && writerBusy()) continue
        row.status = 'running'
        this.savePlan(plan)
        const p = this.runRow(session, plan, row).finally(() => {
          running.delete(row.id)
        })
        running.set(row.id, p)
      }
    }

    pump()
    while (running.size) {
      await Promise.race(running.values())
      if (stopped()) break
      this.savePlan(plan)
      pump()
    }
    if (stopped()) {
      this.setStatus(session.id, 'idle')
      return
    }
    const anyFailed = plan.rows.some((r) => r.status === 'failed' || r.status === 'blocked')
    plan.status = anyFailed ? 'failed' : 'done'
    this.savePlan(plan)
    await this.finalAnswer(session, plan)
    this.setStatus(session.id, 'idle')
  }

  private async runRow(session: Session, plan: Plan, row: PlanRow): Promise<void> {
    const run = this.trackRun(session.id, plan.id)
    try {
      while (row.attempts < MAX_ATTEMPTS) {
        row.attempts++
        const a = row.assignment
        if (!this.engineAvailable(a.engine)) {
          const moved = failoverAssignment(a, this.routeContext())
          if (!moved) {
            row.status = 'failed'
            row.resultSummary = `${engineName(a.engine)} is not available and there is no other plan to use.`
            this.emitEvent(session.id, row.id, 'status', { state: 'failed', reason: row.resultSummary })
            return
          }
          row.assignment = moved
          this.emitEvent(session.id, row.id, 'status', { state: 'rerouted', model: moved.model, engine: moved.engine, reason: moved.reason })
          this.savePlan(plan)
        }
        const deps = row.dependsOn
          .map((d) => plan.rows.find((r) => r.id === d))
          .filter((r): r is PlanRow => !!r && r.status === 'done')
          .map((r) => ({ title: r.title, summary: r.resultSummary ?? '' }))
        const ctx = this.makeContext(session, row.id, row.assignment.engine, row.toolsNeeded, false)
        const sink = { text: '' }
        this.emitEvent(session.id, row.id, 'status', { state: 'running', model: row.assignment.model, engine: row.assignment.engine, effort: row.assignment.effort, attempt: row.attempts })
        const res = await this.runTurn({
          engine: row.assignment.engine,
          model: row.assignment.model,
          effort: row.assignment.effort,
          cwd: ctx.cwd,
          prompt: taskPacket(row, deps, true) + (row.attempts > 1 && row.resultSummary ? `\n\nThe previous attempt failed: ${row.resultSummary}` : ''),
          ctx,
          emit: this.makeEmit(session.id, row.id, sink),
          signal: run.controller.signal,
          name: `${session.title}: ${row.title}`
        })
        this.recordUsage(session, { id: row.id, kind: row.kind }, row.assignment.engine, row.assignment.model, res.usage, 'worker')
        if (res.nativeId) this.db.addEngineSession(session.id, row.id, row.assignment.engine, res.nativeId, row.assignment.model)
        const text = res.text || sink.text
        if (text) this.emitEvent(session.id, row.id, 'text', { text, final: true })
        if (res.cancelled) {
          row.status = 'skipped'
          row.resultSummary = 'Stopped.'
          return
        }
        if (res.ok) {
          row.status = 'done'
          row.resultSummary = text.slice(0, 3000)
          this.emitEvent(session.id, row.id, 'status', { state: 'done', usage: res.usage })
          return
        }
        row.resultSummary = (res.error ?? 'failed').slice(0, 1000)
        if (res.limitReached) {
          this.engines.markExhausted(row.assignment.engine, res.limitReached.resetsAt)
          const moved = failoverAssignment(row.assignment, this.routeContext())
          if (moved) {
            row.assignment = moved
            row.attempts--
            this.emitEvent(session.id, row.id, 'status', { state: 'rerouted', model: moved.model, engine: moved.engine, reason: moved.reason })
            this.savePlan(plan)
            continue
          }
          row.status = 'failed'
          this.emitEvent(session.id, row.id, 'status', { state: 'failed', reason: 'Both plans are at their limit.' })
          return
        }
        const up = row.attempts < MAX_ATTEMPTS ? escalateAssignment(row.assignment, this.routeContext()) : null
        if (!up) break
        this.emitEvent(session.id, row.id, 'status', { state: 'escalated', from: row.assignment.model, model: up.model, reason: row.resultSummary.slice(0, 200) })
        row.assignment = up
        this.savePlan(plan)
      }
      row.status = 'failed'
      this.emitEvent(session.id, row.id, 'status', { state: 'failed', reason: row.resultSummary })
    } finally {
      this.untrackRun(session.id, run)
    }
  }

  private async finalAnswer(session: Session, plan: Plan): Promise<void> {
    const run = this.trackRun(session.id, plan.id)
    const sink = { text: '' }
    const msg = this.addMessage({ sessionId: session.id, role: 'assistant', content: '', meta: { kind: 'final', planId: plan.id, streaming: true, engine: session.engine, model: session.model } })
    try {
      const engine = this.engineAvailable(session.engine) ? session.engine : session.engine === 'claude' ? 'codex' : 'claude'
      const model = engine === session.engine ? session.model : (preferredModel(this.catalog(), engine, 'mid')?.id ?? session.model)
      const ctx = this.makeContext(session, null, engine, [], false)
      const res = await this.runTurn({
        engine,
        model,
        effort: 'low',
        cwd: ctx.cwd,
        prompt: finalAnswerPrompt(this.db.listMessages(session.id).filter((m) => m.role === 'user').pop()?.content ?? plan.title, plan.rows.map((r) => ({ title: r.title, status: r.status, summary: r.resultSummary ?? '' }))),
        resumeId: engine === 'claude' && engine === session.engine ? this.db.orchestratorSessionId(session.id) : null,
        persist: engine === 'claude',
        noTools: true,
        ctx,
        emit: this.makeEmit(session.id, '__final__', sink),
        signal: run.controller.signal
      })
      this.recordUsage(session, null, engine, model, res.usage, 'orchestrator')
      const content = res.text || sink.text || plan.rows.map((r) => `${r.title}: ${r.status}`).join('\n')
      this.db.updateMessage(msg.id, content, { kind: 'final', planId: plan.id, engine, model, usage: res.usage, error: res.ok ? null : res.error })
      this.emit('message', { ...msg, content, meta: { kind: 'final', planId: plan.id, engine, model, streaming: false } })
    } finally {
      this.untrackRun(session.id, run)
    }
  }

  private async decide(ctx: RunContext, tool: string, input: any): Promise<{ allow: boolean; decidedBy: string }> {
    const verdict = evaluatePolicy({
      tool,
      input,
      cwd: ctx.cwd,
      allowedTools: ctx.direct ? [] : ctx.allowedTools.length ? ctx.allowedTools : ['Read', 'Edit', 'Write', 'Bash'],
      sessionAllowed: ctx.sessionAllowed,
      alwaysAllowed: this.db.allowRules(),
      untrustedSeen: ctx.untrustedSeen,
      writeNeedsApproval: true
    })
    const sideEffect = classifyTool(tool)
    if (verdict.decision === 'allow') {
      this.db.audit({ sessionId: ctx.sessionId, subtaskId: ctx.subtaskId, engine: ctx.engine, tool, sideEffect, decision: 'allow', decidedBy: verdict.reason })
      return { allow: true, decidedBy: verdict.reason }
    }
    const request: ApprovalRequest = {
      id: randomUUID(),
      sessionId: ctx.sessionId,
      subtaskId: ctx.subtaskId,
      engine: ctx.engine,
      tool,
      summary: `${summarizeToolInput(tool, input)}${verdict.reason ? ` · ${ctx.direct ? verdict.reason.replace(/ not in the plan$/, ' needs your OK') : verdict.reason}` : ''}`,
      input,
      sideEffect,
      createdAt: Date.now()
    }
    const decision = await new Promise<ApprovalDecision>((resolve) => {
      this.pending.set(request.id, { request, resolve })
      this.emitEvent(ctx.sessionId, ctx.subtaskId, 'approval', { id: request.id, tool, summary: request.summary, state: 'asked' })
      this.emit('approval', request)
    })
    this.pending.delete(request.id)
    this.emit('approval-resolved', { id: request.id, decision })
    this.emitEvent(ctx.sessionId, ctx.subtaskId, 'approval', { id: request.id, tool, summary: request.summary, state: decision })
    const key = ruleKey(tool, input)
    if (decision === 'allow_session') ctx.sessionAllowed.add(key)
    if (decision === 'always' && !(classifyTool(tool) === 'exec' && isDestructiveCommand(String(input?.command ?? '')))) this.db.addAllowRule(key)
    const allow = decision !== 'deny'
    this.db.audit({ sessionId: ctx.sessionId, subtaskId: ctx.subtaskId, engine: ctx.engine, tool, sideEffect, decision: allow ? 'allow' : 'deny', decidedBy: 'you' })
    return { allow, decidedBy: 'you' }
  }

  resolveApproval(id: string, decision: ApprovalDecision): void {
    this.pending.get(id)?.resolve(decision)
  }

  pendingApprovals(): ApprovalRequest[] {
    return [...this.pending.values()].map((p) => p.request)
  }

  private async onClaudeApproval(ask: ApprovalAsk): Promise<ApprovalAnswer> {
    const ctx = this.claudeRuns.get(ask.runToken)
    if (!ctx) return { behavior: 'deny', message: 'Relay has no active run for this request.' }
    const { allow } = await this.decide(ctx, ask.toolName, ask.input)
    return allow ? { behavior: 'allow', updatedInput: ask.input } : { behavior: 'deny', message: 'The user declined this in Relay.' }
  }

  private async onCodexServerRequest(method: string, params: any): Promise<unknown> {
    const threadId = params?.threadId ?? params?.conversationId
    const ctx = threadId ? this.codexThreads.get(threadId) : undefined
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        if (!ctx) return { decision: 'decline' }
        const { allow } = await this.decide(ctx, 'Bash', { command: params.command ?? '', cwd: params.cwd, reason: params.reason })
        return { decision: allow ? 'accept' : 'decline' }
      }
      case 'item/fileChange/requestApproval': {
        if (!ctx) return { decision: 'decline' }
        const { allow } = await this.decide(ctx, 'Edit', { file_path: params.grantRoot ?? ctx.cwd, reason: params.reason })
        return { decision: allow ? 'accept' : 'decline' }
      }
      case 'execCommandApproval': {
        if (!ctx) return { decision: 'denied' }
        const { allow } = await this.decide(ctx, 'Bash', { command: (params.command ?? []).join(' '), cwd: params.cwd })
        return { decision: allow ? 'approved' : 'denied' }
      }
      case 'applyPatchApproval': {
        if (!ctx) return { decision: 'denied' }
        const { allow } = await this.decide(ctx, 'Edit', { file_path: Object.keys(params.fileChanges ?? {})[0] ?? ctx.cwd })
        return { decision: allow ? 'approved' : 'denied' }
      }
      case 'item/permissions/requestApproval': {
        if (!ctx) return { permissions: {}, scope: 'turn' }
        const { allow } = await this.decide(ctx, 'Permissions', { reason: params.reason, permissions: params.permissions })
        return allow ? { permissions: params.permissions ?? {}, scope: 'turn' } : { permissions: {}, scope: 'turn' }
      }
      case 'mcpServer/elicitation/request': {
        if (!ctx) return { action: 'decline', content: null, _meta: null }
        const { allow } = await this.decide(ctx, `mcp__${params.serverName}__elicitation`, { message: params.message, url: params.url })
        return { action: allow ? 'accept' : 'decline', content: allow ? {} : null, _meta: null }
      }
      case 'item/tool/requestUserInput':
        return { answers: {} }
      default:
        throw new Error(`Relay does not handle ${method}`)
    }
  }

  usageReport(): { since: number; rows: ReturnType<RelayDb['usageSummary']>; savedVsHeavy: number | null } {
    const since = Date.now() - 7 * 24 * 3600_000
    const rows = this.db.usageSummary(since)
    const actual = rows.reduce((a, r) => a + r.heavyEq, 0)
    const allHeavy = rows.reduce((a, r) => a + r.heavyEq / (r.tier === 'light' ? 1 / 40 : r.tier === 'mid' ? 0.5 : 1), 0)
    return { since, rows, savedVsHeavy: allHeavy > 0 ? 1 - actual / allHeavy : null }
  }
}

function failed(error: string): TurnResult {
  return { ok: false, text: '', structured: null, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, nativeId: null, limitReached: null, error, cancelled: false }
}

function addUsage(a: Usage, b: Usage): void {
  a.inputTokens += b.inputTokens
  a.outputTokens += b.outputTokens
  a.cacheReadTokens += b.cacheReadTokens
  a.cacheWriteTokens += b.cacheWriteTokens
}

function zeroRange() {
  return { low: 0, high: 0, confidence: 'high' as const }
}

export function engineName(e: EngineId): string {
  return e === 'claude' ? 'Claude Code' : 'Codex'
}

export function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const words = clean.split(' ').slice(0, 7).join(' ')
  return (words.length > 48 ? words.slice(0, 48) + '…' : words) || 'New chat'
}
