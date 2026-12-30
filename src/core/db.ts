import type { Outcome } from '../shared/learn'
import type { TokenCount } from '../shared/prices'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ChatMessage, Plan, Project, RelayEvent, Session, Settings } from '../shared/types'
import { DEFAULT_SETTINGS } from '../shared/types'
import type { RoutingRule } from './router'
import type { HistorySample } from './estimator'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, pinned INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY, project_id TEXT, title TEXT NOT NULL, mode TEXT NOT NULL, model TEXT NOT NULL, engine TEXT NOT NULL, effort TEXT NOT NULL,
  status TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, native_session_id TEXT, orchestrator_session_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, meta TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS message_session ON message(session_id, created_at);
CREATE TABLE IF NOT EXISTS plan (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, approved_at INTEGER);
CREATE INDEX IF NOT EXISTS plan_session ON plan(session_id, created_at);
CREATE TABLE IF NOT EXISTS event (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, subtask_id TEXT, kind TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS event_session ON event(session_id, at);
CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, session_id TEXT, project_id TEXT, subtask_id TEXT, kind TEXT, engine TEXT NOT NULL, model TEXT NOT NULL, tier TEXT NOT NULL,
  input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL, heavy_eq REAL NOT NULL, role TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS usage_at ON usage(at);
CREATE TABLE IF NOT EXISTS engine_session (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, subtask_id TEXT, engine TEXT NOT NULL, native_id TEXT NOT NULL, model TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS limit_snapshot (id TEXT PRIMARY KEY, engine TEXT NOT NULL, window TEXT NOT NULL, used_pct REAL NOT NULL, resets_at INTEGER, exact INTEGER NOT NULL, read_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS routing_rule (id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS allow_rule (key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tool_call (id TEXT PRIMARY KEY, session_id TEXT, subtask_id TEXT, engine TEXT, tool TEXT NOT NULL, side_effect TEXT, decision TEXT NOT NULL, decided_by TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS outcome (key TEXT PRIMARY KEY, grp TEXT NOT NULL, model TEXT NOT NULL, ok INTEGER NOT NULL, usd REAL NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pinned_item (id TEXT PRIMARY KEY, project_id TEXT, kind TEXT NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL);
`

const json = (v: unknown) => JSON.stringify(v)

export class RelayDb {
  readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.db.exec(SCHEMA)
    const cols = (this.db.prepare('PRAGMA table_info(session)').all() as any[]).map((c) => c.name)
    if (!cols.includes('parent_id')) this.db.exec('ALTER TABLE session ADD COLUMN parent_id TEXT')
    if (!cols.includes('perm_mode')) this.db.exec("ALTER TABLE session ADD COLUMN perm_mode TEXT NOT NULL DEFAULT 'manual'")
    if (!(this.db.prepare('PRAGMA table_info(usage)').all() as any[]).some((c) => c.name === 'cache_write_long')) this.db.exec('ALTER TABLE usage ADD COLUMN cache_write_long INTEGER NOT NULL DEFAULT 0')
  }

  recoverInterrupted(): void {
    // Recover only work which could not have survived a process restart.
    const plans = this.db.prepare("SELECT body FROM plan WHERE status IN ('running','approved','draft')").all()
    for (const row of plans) {
      const plan = JSON.parse(String(row.body)) as Plan
      plan.autoApprove = false
      if (plan.status !== 'draft') {
        // Only the checks were cut short, so the work itself still counts.
        const checking = plan.checks?.state === 'running' || plan.cross?.state === 'running'
        if (plan.checks?.state === 'running') plan.checks.state = 'skipped'
        if (plan.cross?.state === 'running') plan.cross.state = 'skipped'
        plan.status = checking && plan.rows.every((r) => r.status === 'done') ? 'done' : 'failed'
        for (const step of plan.rows) if (step.status === 'running') { step.status = 'failed'; step.resultSummary = 'Interrupted when Thunder closed. Check the folder for partial changes before retrying.' }
      }
      this.savePlan(plan)
    }
    this.db.exec(`UPDATE message SET content = CASE WHEN content = '' THEN 'Interrupted when Thunder closed.' ELSE content END,
      meta = json_set(meta, '$.streaming', json('false'), '$.cancelled', json('true'))
      WHERE role = 'assistant' AND json_extract(meta, '$.streaming') = 1;
      UPDATE message SET meta = json_set(meta, '$.second.state', 'failed', '$.second.error', 'Thunder closed before it finished.')
      WHERE json_extract(meta, '$.second.state') = 'working';
      UPDATE session SET status = 'idle' WHERE status != 'idle';
      UPDATE session SET status = 'awaiting_approval' WHERE id IN (SELECT session_id FROM plan WHERE status = 'paused')`)
  }

  get open(): boolean {
    return this.db.isOpen
  }

  close(): void {
    this.db.close()
  }

  getSettings(): Settings {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get('settings') as { value: string } | undefined
    return { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.value) : {}) }
  }

  saveSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch }
    this.db.prepare('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('settings', json(next))
    return next
  }

  kvGet<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
    return row ? (JSON.parse(row.value) as T) : null
  }

  kvDelete(key: string): void {
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(key)
  }

  kvSet(key: string, value: unknown): void {
    this.db.prepare('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, json(value))
  }

  addProject(path: string, name?: string): Project {
    const existing = this.db.prepare('SELECT * FROM project WHERE path = ?').get(path) as any
    if (existing) return this.rowToProject(existing)
    const p: Project = { id: randomUUID(), name: name ?? path.split('/').filter(Boolean).pop() ?? path, path, pinned: false, createdAt: Date.now() }
    this.db.prepare('INSERT INTO project(id, name, path, pinned, created_at) VALUES(?,?,?,?,?)').run(p.id, p.name, p.path, 0, p.createdAt)
    return p
  }

  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM project ORDER BY pinned DESC, created_at DESC').all() as any[]).map((r) => this.rowToProject(r))
  }

  getProject(id: string | null): Project | null {
    if (!id) return null
    const r = this.db.prepare('SELECT * FROM project WHERE id = ?').get(id) as any
    return r ? this.rowToProject(r) : null
  }

  moveProject(id: string, path: string): void {
    if (this.db.prepare('SELECT 1 FROM project WHERE path = ? AND id != ?').get(path, id)) throw new Error('Another project already uses this folder.')
    this.db.prepare('UPDATE project SET path = ? WHERE id = ?').run(path, id)
  }

  updateProject(id: string, patch: Partial<Pick<Project, 'name' | 'pinned'>>): void {
    if (patch.name !== undefined) this.db.prepare('UPDATE project SET name = ? WHERE id = ?').run(patch.name, id)
    if (patch.pinned !== undefined) this.db.prepare('UPDATE project SET pinned = ? WHERE id = ?').run(patch.pinned ? 1 : 0, id)
  }

  removeProject(id: string): void {
    this.db.prepare('DELETE FROM project WHERE id = ?').run(id)
    this.db.prepare('UPDATE session SET project_id = NULL WHERE project_id = ?').run(id)
  }

  private rowToProject(r: any): Project {
    return { id: r.id, name: r.name, path: r.path, pinned: !!r.pinned, createdAt: r.created_at }
  }

  createSession(s: Omit<Session, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'pinned' | 'archived' | 'nativeSessionId' | 'parentId' | 'permMode'> & { parentId?: string | null; permMode?: Session['permMode'] }): Session {
    const now = Date.now()
    const full: Session = { ...s, permMode: s.permMode ?? 'manual', parentId: s.parentId ?? null, id: randomUUID(), status: 'idle', pinned: false, archived: false, nativeSessionId: null, createdAt: now, updatedAt: now }
    this.db
      .prepare('INSERT INTO session(id, project_id, title, mode, model, engine, effort, status, pinned, archived, native_session_id, parent_id, perm_mode, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(full.id, full.projectId, full.title, full.mode, full.model, full.engine, full.effort, full.status, 0, 0, null, full.parentId, full.permMode, now, now)
    return full
  }

  getSession(id: string): Session | null {
    const r = this.db.prepare('SELECT * FROM session WHERE id = ?').get(id) as any
    return r ? this.rowToSession(r) : null
  }

  listSessions(opts: { projectId?: string | null; archived?: boolean; search?: string; parentId?: string } = {}): Session[] {
    const where: string[] = ['archived = ?', opts.parentId ? 'parent_id = ?' : 'parent_id IS NULL']
    const args: any[] = [opts.archived ? 1 : 0]
    if (opts.parentId) args.push(opts.parentId)
    if (opts.projectId !== undefined) {
      if (opts.projectId === null) where.push('project_id IS NULL')
      else {
        where.push('project_id = ?')
        args.push(opts.projectId)
      }
    }
    if (opts.search) {
      where.push('(title LIKE ? OR id IN (SELECT session_id FROM message WHERE content LIKE ?))')
      args.push(`%${opts.search}%`, `%${opts.search}%`)
    }
    return (this.db.prepare(`SELECT * FROM session WHERE ${where.join(' AND ')} ORDER BY pinned DESC, updated_at DESC LIMIT 500`).all(...args) as any[]).map((r) =>
      this.rowToSession(r)
    )
  }

  updateSession(id: string, patch: Partial<Session> & { orchestratorSessionId?: string | null }): Session | null {
    const cols: Record<string, string> = {
      projectId: 'project_id',
      title: 'title',
      mode: 'mode',
      model: 'model',
      engine: 'engine',
      effort: 'effort',
      permMode: 'perm_mode',
      status: 'status',
      pinned: 'pinned',
      archived: 'archived',
      nativeSessionId: 'native_session_id',
      orchestratorSessionId: 'orchestrator_session_id'
    }
    const sets: string[] = []
    const args: any[] = []
    for (const [k, v] of Object.entries(patch)) {
      const col = cols[k]
      if (!col) continue
      sets.push(`${col} = ?`)
      args.push(typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null))
    }
    sets.push('updated_at = ?')
    args.push(Date.now(), id)
    this.db.prepare(`UPDATE session SET ${sets.join(', ')} WHERE id = ?`).run(...args)
    return this.getSession(id)
  }

  orchestratorSessionId(id: string): string | null {
    const r = this.db.prepare('SELECT orchestrator_session_id AS o FROM session WHERE id = ?').get(id) as any
    return r?.o ?? null
  }

  deleteSession(id: string): void {
    const children = (this.db.prepare('SELECT id FROM session WHERE parent_id = ?').all(id) as any[]).map((r) => String(r.id))
    for (const sid of [id, ...children]) {
      for (const k of [`notes:chat:${sid}`, `instructions:session:${sid}`, `cwd:session:${sid}`, `output:session:${sid}`, `queue:${sid}`, `handover:${sid}`, `short:${sid}`, `shown:${sid}`, `fork:${sid}`, `tidy:${sid}`]) this.kvDelete(k)
      this.db.prepare('DELETE FROM kv WHERE key LIKE ?').run(`versions:${sid}:%`)
      for (const t of ['message', 'plan', 'event', 'engine_session']) this.db.prepare(`DELETE FROM ${t} WHERE session_id = ?`).run(sid)
      this.db.prepare('DELETE FROM session WHERE id = ?').run(sid)
    }
  }

  private rowToSession(r: any): Session {
    return {
      id: r.id,
      projectId: r.project_id,
      title: r.title,
      mode: r.mode,
      model: r.model,
      engine: r.engine,
      effort: r.effort,
      status: r.status,
      pinned: !!r.pinned,
      archived: !!r.archived,
      nativeSessionId: r.native_session_id,
      parentId: r.parent_id ?? null,
      permMode: r.perm_mode ?? 'manual',
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  addMessage(m: Omit<ChatMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): ChatMessage {
    const full: ChatMessage = { ...m, id: m.id ?? randomUUID(), createdAt: m.createdAt ?? Date.now() }
    this.db.prepare('INSERT INTO message(id, session_id, role, content, meta, created_at) VALUES(?,?,?,?,?,?)').run(full.id, full.sessionId, full.role, full.content, full.meta ? json(full.meta) : null, full.createdAt)
    this.db.prepare('UPDATE session SET updated_at = ? WHERE id = ?').run(full.createdAt, full.sessionId)
    return full
  }

  updateMessage(id: string, content: string, meta?: Record<string, unknown> | null): void {
    if (meta === undefined) this.db.prepare('UPDATE message SET content = ? WHERE id = ?').run(content, id)
    else this.db.prepare('UPDATE message SET content = ?, meta = ? WHERE id = ?').run(content, meta ? json(meta) : null, id)
  }

  getMessage(id: string): ChatMessage | null {
    const r = this.db.prepare('SELECT * FROM message WHERE id = ?').get(id) as any
    return r ? { id: r.id, sessionId: r.session_id, role: r.role, content: r.content, meta: r.meta ? JSON.parse(r.meta) : null, createdAt: r.created_at } : null
  }

  listMessages(sessionId: string): ChatMessage[] {
    return (this.db.prepare('SELECT * FROM message WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      role: r.role,
      content: r.content,
      meta: r.meta ? JSON.parse(r.meta) : null,
      createdAt: r.created_at
    }))
  }

  removeMessages(ids: string[]): void {
    const del = this.db.prepare('DELETE FROM message WHERE id = ?')
    for (const id of ids) del.run(id)
  }

  putBackMessages(messages: ChatMessage[]): void {
    const add = this.db.prepare('INSERT OR REPLACE INTO message(id, session_id, role, content, meta, created_at) VALUES(?,?,?,?,?,?)')
    for (const m of messages) add.run(m.id, m.sessionId, m.role, m.content, m.meta ? json(m.meta) : null, m.createdAt)
  }

  savePlan(p: Plan): void {
    this.db
      .prepare('INSERT INTO plan(id, session_id, version, status, body, created_at, approved_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body, approved_at = COALESCE(plan.approved_at, excluded.approved_at)')
      .run(p.id, p.sessionId, p.version, p.status, json(p), p.createdAt, p.status === 'approved' || p.status === 'running' ? Date.now() : null)
  }

  // Threads whose chat changed since then, which every finished thread's chat did.
  plansTouched(since: number): Plan[] {
    return (this.db.prepare('SELECT p.body FROM plan p JOIN session s ON s.id = p.session_id WHERE s.updated_at >= ?').all(since) as any[]).map((r) => JSON.parse(r.body))
  }

  chatsAnswered(from: number, to: number): number {
    return (this.db.prepare(`SELECT count(DISTINCT m.session_id) AS n FROM message m JOIN session s ON s.id = m.session_id
      WHERE m.role = 'assistant' AND m.created_at >= ? AND m.created_at < ? AND s.project_id IS NULL AND s.parent_id IS NULL AND s.title NOT LIKE 'Dia · %'`).get(from, to) as any).n
  }

  firstSessionAt(): number | null { return (this.db.prepare("SELECT min(created_at) AS at FROM session WHERE title != 'Thunder services'").get() as any).at }

  recentPlans(limit = 300): Plan[] {
    return (this.db.prepare('SELECT body FROM plan ORDER BY created_at DESC LIMIT ?').all(limit) as any[]).map((r) => JSON.parse(r.body))
  }

  getPlan(id: string): Plan | null {
    const r = this.db.prepare('SELECT body FROM plan WHERE id = ?').get(id) as any
    return r ? (JSON.parse(r.body) as Plan) : null
  }

  prepare(sql: string) {
    return this.db.prepare(sql)
  }

  deletePlan(id: string): void {
    this.db.prepare('DELETE FROM plan WHERE id = ?').run(id)
    this.db.prepare("DELETE FROM event WHERE subtask_id LIKE ? OR subtask_id = ?").run(`${id}/%`, `final:${id}`)
  }

  listPlans(sessionId: string): Plan[] {
    return (this.db.prepare('SELECT body FROM plan WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as any[]).map((r) => JSON.parse(r.body))
  }

  addEvent(e: RelayEvent): void {
    this.db.prepare('INSERT INTO event(id, session_id, subtask_id, kind, at, payload) VALUES(?,?,?,?,?,?)').run(e.id, e.sessionId, e.subtaskId, e.kind, e.at, json(e.payload))
  }

  listEvents(sessionId: string, limit = 2000): RelayEvent[] {
    return (this.db.prepare('SELECT * FROM (SELECT rowid AS seq, * FROM event WHERE session_id = ? ORDER BY at DESC, rowid DESC LIMIT ?) ORDER BY at, seq').all(sessionId, limit) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      subtaskId: r.subtask_id,
      kind: r.kind,
      at: r.at,
      payload: JSON.parse(r.payload)
    }))
  }

  addUsage(u: {
    sessionId: string | null
    projectId: string | null
    subtaskId: string | null
    kind: string | null
    engine: string
    model: string
    tier: string
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    cacheWriteLong?: number
    heavyEq: number
    role: 'orchestrator' | 'worker' | 'direct'
  }): void {
    this.db
      .prepare('INSERT INTO usage(id, session_id, project_id, subtask_id, kind, engine, model, tier, input, output, cache_read, cache_write, cache_write_long, heavy_eq, role, at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), u.sessionId, u.projectId, u.subtaskId, u.kind, u.engine, u.model, u.tier, u.input, u.output, u.cacheRead, u.cacheWrite, u.cacheWriteLong ?? 0, u.heavyEq, u.role, Date.now())
  }

  // How a step ended, for Auto to learn from. The key is the step and the model that did it.
  addOutcome(key: string, o: Outcome): void {
    this.db.prepare('INSERT OR REPLACE INTO outcome(key, grp, model, ok, usd, at) VALUES(?,?,?,?,?,?)').run(`${key}|${o.model}`, o.group, o.model, o.ok ? 1 : 0, o.usd, Date.now())
  }
  sentBack(key: string): void {
    this.db.prepare('UPDATE outcome SET ok = 0 WHERE key >= ? AND key < ?').run(`${key}|`, `${key}}`)
  }
  outcomes(sinceMs: number): Outcome[] {
    return (this.db.prepare('SELECT grp, model, ok, usd FROM outcome WHERE at >= ? ORDER BY at DESC, rowid DESC').all(sinceMs) as any[]).map((r) => ({ group: r.grp, model: r.model, ok: !!r.ok, usd: r.usd }))
  }
  clearOutcomes(): void { this.db.exec('DELETE FROM outcome') }

  history(): HistorySample[] {
    return (this.db.prepare("SELECT kind, model, project_id, SUM(heavy_eq) AS h FROM usage WHERE role = 'worker' AND kind IS NOT NULL GROUP BY subtask_id, session_id, engine, model ORDER BY MAX(at) DESC LIMIT 5000").all() as any[]).map((r) => ({
      kind: r.kind,
      model: r.model,
      projectId: r.project_id,
      heavyEq: r.h
    }))
  }

  // Tokens by thread, chat and model. A step's id starts with its thread's id, then a slash.
  usageRows(sinceMs: number, where: { projectId?: string | null; sessionId?: string } = {}, untilMs = Number.MAX_SAFE_INTEGER): { sessionId: string; planId: string | null; engine: string; model: string; tokens: TokenCount }[] {
    const by = where.projectId ? ['AND project_id = ?', where.projectId] : where.sessionId ? ['AND session_id = ?', where.sessionId] : ['']
    return (this.db
      .prepare(`SELECT session_id, CASE WHEN instr(subtask_id, '/') > 1 THEN substr(subtask_id, 1, instr(subtask_id, '/') - 1) END AS plan, engine, model,
        SUM(input) AS i, SUM(cache_read) AS r, SUM(cache_write) AS w, SUM(cache_write_long) AS wl, SUM(output) AS o
        FROM usage WHERE at >= ? AND at < ? ${by[0]} GROUP BY session_id, plan, engine, model`)
      .all(sinceMs, untilMs, ...by.slice(1)) as any[]).map((r) => ({ sessionId: r.session_id, planId: r.plan ?? null, engine: r.engine, model: r.model, tokens: { input: r.i, cacheRead: r.r, cacheWrite: r.w, cacheWriteLong: r.wl, output: r.o } }))
  }

  usageSummary(sinceMs: number): { engine: string; model: string; tier: string; heavyEq: number; tokens: number; runs: number }[] {
    return (this.db
      .prepare('SELECT engine, model, tier, SUM(heavy_eq) AS h, SUM(input + output + cache_read + cache_write) AS t, COUNT(*) AS n FROM usage WHERE at >= ? GROUP BY engine, model, tier ORDER BY h DESC')
      .all(sinceMs) as any[]).map((r) => ({ engine: r.engine, model: r.model, tier: r.tier, heavyEq: r.h, tokens: r.t, runs: r.n }))
  }

  sessionUsage(sessionId: string): { engine: string; heavyEq: number; tokens: number }[] {
    return (this.db.prepare('SELECT engine, SUM(heavy_eq) AS h, SUM(input + output + cache_read + cache_write) AS t FROM usage WHERE session_id = ? GROUP BY engine').all(sessionId) as any[]).map((r) => ({
      engine: r.engine,
      heavyEq: r.h,
      tokens: r.t
    }))
  }

  addLimitSnapshot(engine: string, window: string, usedPct: number, resetsAt: number | null, exact: boolean): void {
    this.db.prepare('INSERT INTO limit_snapshot(id, engine, window, used_pct, resets_at, exact, read_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(), engine, window, usedPct, resetsAt, exact ? 1 : 0, Date.now())
  }

  limitReadings(engine: string, window: string, since: number): { used: number; at: number }[] {
    const read = (where: string) => (this.db.prepare(`SELECT used_pct, read_at FROM limit_snapshot WHERE engine = ? AND window = ? AND ${where}`).all(engine, window, since) as any[]).map((r) => ({ used: r.used_pct, at: r.read_at }))
    return [...read('read_at < ? ORDER BY read_at DESC LIMIT 1'), ...read('read_at >= ? ORDER BY read_at')]
  }

  // The fullest the plan's weekly limit was, by the readings of those days.
  limitPeak(engine: string, from: number, to: number): { used: number; exact: boolean } | null {
    const r = this.db.prepare("SELECT used_pct, exact FROM limit_snapshot WHERE engine = ? AND window = 'Weekly' AND read_at >= ? AND read_at < ? ORDER BY used_pct DESC LIMIT 1").get(engine, from, to) as any
    return r ? { used: r.used_pct, exact: !!r.exact } : null
  }

  latestLimits(engine: string): { label: string; usedPercent: number; resetsAt: number | null; exact: boolean; readAt: number }[] {
    return (this.db
      .prepare('SELECT window, used_pct, resets_at, exact, read_at FROM limit_snapshot WHERE engine = ? AND read_at = (SELECT MAX(read_at) FROM limit_snapshot s2 WHERE s2.engine = limit_snapshot.engine AND s2.window = limit_snapshot.window)')
      .all(engine) as any[]).map((r) => ({ label: r.window, usedPercent: r.used_pct, resetsAt: r.resets_at, exact: !!r.exact, readAt: r.read_at }))
  }

  addEngineSession(sessionId: string, subtaskId: string | null, engine: string, nativeId: string, model: string | null): void {
    this.db.prepare('INSERT INTO engine_session(id, session_id, subtask_id, engine, native_id, model, at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(), sessionId, subtaskId, engine, nativeId, model, Date.now())
  }

  engineSessions(sessionId: string): { subtaskId: string | null; engine: string; nativeId: string; model: string | null }[] {
    return (this.db.prepare('SELECT * FROM engine_session WHERE session_id = ? ORDER BY at, rowid').all(sessionId) as any[]).map((r) => ({ subtaskId: r.subtask_id, engine: r.engine, nativeId: r.native_id, model: r.model }))
  }

  // What the person asked in ordinary chats, newest first.
  userMessages(since: number, limit: number): { sessionId: string; text: string; at: number }[] {
    return (this.db.prepare(`SELECT m.session_id, m.content, m.created_at FROM message m JOIN session s ON s.id = m.session_id WHERE m.role = 'user' AND s.project_id IS NULL AND m.created_at > ? AND length(m.content) <= 600 ORDER BY m.created_at DESC LIMIT ?`).all(since, limit) as any[]).map((r) => ({ sessionId: r.session_id, text: r.content, at: r.created_at }))
  }

  /** Which apps, skills and skill files were used since a date, one row for each tool and name. */
  toolUse(since: number): { first: number | null; calls: { tool: string; name: string | null; uses: number }[]; answers: { tool: string; chars: number; n: number }[]; typed: string[] } {
    const first = (this.db.prepare('SELECT min(at) AS at FROM event').get() as any)?.at ?? null
    const calls = this.db.prepare(`SELECT tool, name, count(*) AS uses FROM (SELECT json_extract(payload,'$.tool') AS tool, CASE json_extract(payload,'$.tool') WHEN 'Skill' THEN json_extract(payload,'$.input.skill') WHEN 'Bash' THEN json_extract(payload,'$.input.command') END AS name
      FROM event WHERE kind = 'tool_call' AND at >= ? AND (payload LIKE '%mcp\\_\\_%' ESCAPE '\\' OR payload LIKE '%"tool":"Skill"%' OR payload LIKE '%SKILL.md%')) GROUP BY tool, name`).all(since) as any[]
    const answers = this.db.prepare(`WITH c AS MATERIALIZED (SELECT session_id, json_extract(payload,'$.id') AS id, json_extract(payload,'$.tool') AS tool FROM event WHERE kind = 'tool_call' AND at >= ? AND payload LIKE '%"tool":"mcp\\_\\_%' ESCAPE '\\'),
      r AS MATERIALIZED (SELECT session_id, json_extract(payload,'$.id') AS id, coalesce(json_extract(payload,'$.chars'), length(json_extract(payload,'$.content'))) AS chars FROM event WHERE kind = 'tool_result' AND at >= ? AND session_id IN (SELECT session_id FROM c) AND NOT coalesce(json_extract(payload,'$.isError'),0))
      SELECT c.tool, sum(r.chars) AS chars, count(*) AS n FROM c JOIN r ON r.session_id = c.session_id AND r.id = c.id GROUP BY c.tool`).all(since, since) as any[]
    const typed = (this.db.prepare(`SELECT substr(content, 1, 120) AS t FROM message WHERE role = 'user' AND created_at >= ? AND (content LIKE '/%' OR content LIKE '$%')`).all(since) as any[]).map((r) => r.t as string)
    return { first, calls, answers, typed }
  }

  searchMessages(words: string[], excludeSession: string, limit: number): ChatMessage[] {
    if (!words.length) return []
    const where = words.map(() => 'content LIKE ?').join(' OR ')
    return (this.db.prepare(`SELECT * FROM message WHERE session_id != ? AND role != 'system' AND (${where}) ORDER BY created_at DESC LIMIT ?`).all(excludeSession, ...words.map((w) => `%${w}%`), limit) as any[]).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      role: r.role,
      content: r.content,
      meta: null,
      createdAt: r.created_at
    }))
  }

  allNativeIds(): Set<string> {
    const a = (this.db.prepare('SELECT native_id AS n FROM engine_session').all() as any[]).map((r) => r.n)
    const b = (this.db.prepare('SELECT native_session_id AS n FROM session WHERE native_session_id IS NOT NULL UNION SELECT orchestrator_session_id FROM session WHERE orchestrator_session_id IS NOT NULL').all() as any[]).map((r) => r.n)
    return new Set([...a, ...b])
  }

  artifacts(sessionId?: string): { id: string; sessionId: string; sessionTitle: string; kind: string; payload: any; at: number }[] {
    return (this.db
      .prepare(`SELECT e.id, e.session_id, s.title, e.kind, e.payload, e.at
        FROM event e JOIN session s ON s.id = e.session_id
        WHERE (${sessionId ? 'e.session_id = ?' : '1'}) AND (
          (e.kind = 'diff' AND NOT coalesce(json_extract(e.payload,'$.isError'),0)) OR (e.kind = 'tool_call' AND json_extract(e.payload, '$.tool') IN ('Write','Edit','MultiEdit','NotebookEdit')
          AND EXISTS (SELECT 1 FROM event r WHERE r.session_id=e.session_id AND r.kind='tool_result'
            AND r.at >= e.at AND json_extract(r.payload,'$.id') = json_extract(e.payload,'$.id')
            AND NOT coalesce(json_extract(r.payload,'$.isError'),0))))
        ORDER BY e.at DESC`)
      .all(...(sessionId ? [sessionId] : [])) as any[]).map((r) => ({ id: r.id, sessionId: r.session_id, sessionTitle: r.title, kind: r.kind, payload: JSON.parse(r.payload), at: r.at }))
  }

  listRules(): RoutingRule[] {
    return (this.db.prepare('SELECT body FROM routing_rule').all() as any[]).map((r) => JSON.parse(r.body))
  }

  saveRule(rule: RoutingRule): void {
    this.db.prepare('INSERT INTO routing_rule(id, body) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body').run(rule.id, json(rule))
  }

  deleteRule(id: string): void {
    this.db.prepare('DELETE FROM routing_rule WHERE id = ?').run(id)
  }

  allowRules(): Set<string> {
    return new Set((this.db.prepare('SELECT key FROM allow_rule').all() as any[]).map((r) => r.key))
  }

  addAllowRule(key: string): void {
    this.db.prepare('INSERT OR IGNORE INTO allow_rule(key, created_at) VALUES(?, ?)').run(key, Date.now())
  }

  removeAllowRule(key: string): void {
    this.db.prepare('DELETE FROM allow_rule WHERE key = ?').run(key)
  }

  audit(c: { sessionId: string | null; subtaskId: string | null; engine: string; tool: string; sideEffect: string; decision: string; decidedBy: string }): void {
    this.db
      .prepare('INSERT INTO tool_call(id, session_id, subtask_id, engine, tool, side_effect, decision, decided_by, at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), c.sessionId, c.subtaskId, c.engine, c.tool, c.sideEffect, c.decision, c.decidedBy, Date.now())
  }

  listAudit(sessionId: string): { subtaskId: string | null; engine: string | null; tool: string; sideEffect: string | null; decision: string; decidedBy: string; at: number }[] {
    return (this.db.prepare('SELECT * FROM tool_call WHERE session_id = ? ORDER BY at LIMIT 5000').all(sessionId) as any[]).map((r) => ({ subtaskId: r.subtask_id, engine: r.engine, tool: r.tool, sideEffect: r.side_effect, decision: r.decision, decidedBy: r.decided_by, at: r.at }))
  }

  pinItem(projectId: string | null, kind: string, path: string): void {
    this.db.prepare('INSERT INTO pinned_item(id, project_id, kind, path, created_at) VALUES(?,?,?,?,?)').run(randomUUID(), projectId, kind, path, Date.now())
  }

  listPinned(projectId: string | null): { id: string; kind: string; path: string }[] {
    return this.db.prepare('SELECT id, kind, path FROM pinned_item WHERE project_id IS ? ORDER BY created_at DESC').all(projectId) as any[]
  }

  unpinItem(id: string): void {
    this.db.prepare('DELETE FROM pinned_item WHERE id = ?').run(id)
  }
}
