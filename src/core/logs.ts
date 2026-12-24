import { unwrapShell } from '../shared/shell'
import { describeWebSearch } from '../shared/webSearch'
import { stepKey, type ChatMessage, type Plan, type RelayEvent, type Usage } from '../shared/types'

export interface AuditRow {
  subtaskId: string | null
  engine: string | null
  tool: string
  sideEffect: string | null
  decision: string
  decidedBy: string
  at: number
}

export type LogKind = 'tool' | 'edit' | 'approval' | 'connector' | 'status' | 'error'

export interface LogEntry {
  id: string
  at: number
  kind: LogKind
  title: string
  detail: string
  result: 'ok' | 'error' | 'denied' | 'waiting' | null
  resultText: string
  decision: string | null
  durationMs: number | null
  input: unknown
}

export interface LogGroup {
  id: string
  title: string
  status: string
  engine: string | null
  model: string | null
  effort: string | null
  startedAt: number
  endedAt: number
  usage: Usage | null
  entries: LogEntry[]
  counts: { actions: number; errors: number; approvals: number }
}

function describe(tool: string, input: any): { kind: LogKind; title: string; detail: string } {
  const i = input && typeof input === 'object' ? input : {}
  if (tool === 'Bash') return { kind: 'tool', title: 'Ran a command', detail: unwrapShell(String(i.command ?? '')) }
  if (tool === 'Edit' || tool === 'MultiEdit') return { kind: 'edit', title: 'Edited a file', detail: String(i.file_path ?? '') }
  if (tool === 'Write') return { kind: 'edit', title: 'Wrote a file', detail: String(i.file_path ?? '') }
  if (tool === 'NotebookEdit') return { kind: 'edit', title: 'Edited a notebook', detail: String(i.notebook_path ?? '') }
  if (tool === 'Read') return { kind: 'tool', title: 'Read a file', detail: String(i.file_path ?? '') }
  if (tool === 'Glob') return { kind: 'tool', title: 'Listed files', detail: String(i.pattern ?? '') }
  if (tool === 'Grep') return { kind: 'tool', title: 'Searched files', detail: String(i.pattern ?? '') }
  if (tool === 'WebSearch') return { kind: 'tool', ...describeWebSearch(i) }
  if (tool === 'WebFetch') return { kind: 'tool', title: 'Fetched a page', detail: String(i.url ?? '') }
  if (tool === 'TodoWrite') return { kind: 'tool', title: 'Updated its to-do list', detail: Array.isArray(i.todos) ? `${i.todos.length} items` : '' }
  if (tool === 'TaskCreate') return { kind: 'tool', title: 'Added a step', detail: String(i.subject ?? '') }
  if (tool === 'TaskUpdate') return { kind: 'tool', title: 'Updated its steps', detail: '' }
  if (tool === 'Task' || tool === 'Agent') return { kind: 'tool', title: 'Started a subagent', detail: String(i.description ?? i.prompt ?? '').slice(0, 200) }
  if (tool.startsWith('mcp__')) {
    const [, server, name] = tool.split('__')
    return { kind: 'connector', title: `${server}: ${name}`, detail: Object.values(i).filter((v) => typeof v === 'string').join(' · ').slice(0, 200) }
  }
  return { kind: 'tool', title: tool, detail: '' }
}

const STATUS_TEXT: Record<string, string> = { running: 'Started', done: 'Finished', failed: 'Failed', rerouted: 'Moved to another model', escalated: 'Escalated to a stronger model', steer: 'You steered the task' }

export function buildLogs(messages: ChatMessage[], plans: Plan[], events: RelayEvent[], audits: AuditRow[]): LogGroup[] {
  const groups = new Map<string, LogGroup>()
  const order: string[] = []
  const rowInfo = new Map<string, { plan: Plan; row: Plan['rows'][number] }>()
  for (const p of plans) for (const r of p.rows) { rowInfo.set(stepKey(p, r), { plan: p, row: r }); for (let v = 0; v < (r.revision ?? 0); v++) rowInfo.set(`${p.id}/${r.id}${v ? `/retry${v}` : ''}`, { plan: p, row: r }) }
  const users = messages.filter((m) => m.role === 'user').sort((a, b) => a.createdAt - b.createdAt)
  const finals = messages.filter((m) => m.role === 'assistant' && (m.meta?.kind === 'final' || m.meta?.path === 'direct'))
  const turnOf = (at: number) => {
    let t: ChatMessage | null = null
    for (const u of users) if (u.createdAt <= at) t = u
    return t
  }
  const groupFor = (subtaskId: string | null, at: number): LogGroup => {
    let id: string
    let title: string
    let meta: Partial<LogGroup> = {}
    const info = subtaskId ? rowInfo.get(subtaskId) : undefined
    if (info) {
      id = subtaskId!
      title = info.row.title || info.plan.title
      meta = { status: info.row.status, engine: info.row.assignment.engine, model: info.row.assignment.model, effort: info.row.assignment.effort, usage: info.row.usage ?? null }
    } else if (subtaskId?.startsWith('final:')) {
      const plan = plans.find((p) => p.id === subtaskId.slice(6))
      id = subtaskId
      title = plan ? `Final answer · ${plan.title}` : 'Final answer'
      const f = finals.find((m) => m.meta?.planId === plan?.id)
      meta = { status: f?.meta?.error ? 'failed' : 'done', engine: (f?.meta?.engine as string) ?? null, model: (f?.meta?.model as string) ?? null, effort: (f?.meta?.effort as string) ?? null, usage: (f?.meta?.usage as Usage) ?? null }
    } else {
      const u = turnOf(at)
      id = `turn:${u?.id ?? 'start'}`
      title = u ? u.content.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Message' : 'Earlier activity'
      const next = u ? users.find((x) => x.createdAt > u.createdAt) : undefined
      const f = finals.find((m) => (!u || m.createdAt >= u.createdAt) && (!next || m.createdAt < next.createdAt))
      meta = { status: !f || f.meta?.streaming ? 'running' : f.meta?.error ? 'failed' : f.meta?.cancelled ? 'stopped' : 'done', engine: (f?.meta?.engine as string) ?? null, model: (f?.meta?.model as string) ?? null, effort: (f?.meta?.effort as string) ?? null, usage: (f?.meta?.usage as Usage) ?? null }
    }
    let g = groups.get(id)
    if (!g) {
      g = { id, title, status: 'running', engine: null, model: null, effort: null, startedAt: at, endedAt: at, usage: null, entries: [], counts: { actions: 0, errors: 0, approvals: 0 }, ...meta }
      groups.set(id, g)
      order.push(id)
    }
    g.startedAt = Math.min(g.startedAt, at)
    g.endedAt = Math.max(g.endedAt, at)
    return g
  }

  const calls = new Map<string, LogEntry>()
  const unmatched: { entry: LogEntry; tool: string; subtaskId: string | null }[] = []
  const sorted = [...events].sort((a, b) => a.at - b.at)
  for (const e of sorted) {
    const p = e.payload as any
    if (e.kind === 'tool_call') {
      const d = describe(String(p.tool ?? ''), p.input)
      const entry: LogEntry = { id: e.id, at: e.at, kind: d.kind, title: d.title, detail: d.detail, result: null, resultText: '', decision: null, durationMs: null, input: { tool: p.tool, ...(p.input ?? {}) } }
      groupFor(e.subtaskId, e.at).entries.push(entry)
      if (p.id) calls.set(`${e.subtaskId ?? ''}|${p.id}`, entry)
      unmatched.push({ entry, tool: String(p.tool ?? ''), subtaskId: e.subtaskId })
    } else if (e.kind === 'tool_result') {
      const entry = calls.get(`${e.subtaskId ?? ''}|${p.id}`)
      if (entry) {
        if (p.input) {
          const { tool } = entry.input as { tool: string }
          Object.assign(entry, describe(tool, p.input), { input: { tool, ...p.input } })
        }
        entry.result = p.isError ? 'error' : 'ok'
        entry.resultText = String(p.content ?? '')
        entry.durationMs = e.at - entry.at
        groupFor(e.subtaskId, e.at)
      }
    } else if (e.kind === 'diff') {
      const files = Array.isArray(p.files) ? p.files : []
      const entry = calls.get(`${e.subtaskId ?? ''}|${p.id}`)
      if (entry) {
        entry.kind = 'edit'
        entry.title = files.length > 1 ? `Edited ${files.length} files` : 'Edited a file'
        entry.detail = files.map((f: any) => f.path).join(', ')
        entry.resultText = files.map((f: any) => f.diff).join('\n')
        entry.result = p.isError ? 'error' : entry.result ?? 'ok'
      } else {
        groupFor(e.subtaskId, e.at).entries.push({ id: e.id, at: e.at, kind: 'edit', title: files.length > 1 ? `Edited ${files.length} files` : 'Edited a file', detail: files.map((f: any) => f.path).join(', '), result: p.isError ? 'error' : 'ok', resultText: files.map((f: any) => f.diff).join('\n'), decision: null, durationMs: null, input: null })
      }
    } else if (e.kind === 'approval') {
      if (p.state === 'asked') {
        groupFor(e.subtaskId, e.at).entries.push({ id: e.id, at: e.at, kind: 'approval', title: 'Asked for your approval', detail: String(p.summary ?? p.tool ?? ''), result: 'waiting', resultText: '', decision: null, durationMs: null, input: { tool: p.tool } })
      } else {
        const g = groupFor(e.subtaskId, e.at)
        const asked = [...g.entries].reverse().find((x) => x.kind === 'approval' && x.result === 'waiting' && x.detail === String(p.summary ?? p.tool ?? ''))
        const denied = p.state === 'deny'
        const label = denied ? 'You denied it' : p.state === 'always' ? 'You allowed it always' : p.state === 'allow_session' ? 'You allowed it for this chat' : 'You allowed it'
        if (asked) {
          asked.result = denied ? 'denied' : 'ok'
          asked.decision = label
          asked.durationMs = e.at - asked.at
        } else g.entries.push({ id: e.id, at: e.at, kind: 'approval', title: label, detail: String(p.summary ?? ''), result: denied ? 'denied' : 'ok', resultText: '', decision: label, durationMs: null, input: null })
      }
    } else if (e.kind === 'status') {
      const g = groupFor(e.subtaskId, e.at)
      const text = STATUS_TEXT[String(p.state)] ?? String(p.state)
      const bits = [p.model, p.reason, p.text].filter(Boolean).map(String)
      g.entries.push({ id: e.id, at: e.at, kind: 'status', title: text, detail: bits.join(' · ').slice(0, 300), result: p.state === 'failed' ? 'error' : null, resultText: String(p.reason ?? ''), decision: null, durationMs: null, input: null })
    } else if (e.kind === 'error') {
      groupFor(e.subtaskId, e.at).entries.push({ id: e.id, at: e.at, kind: 'error', title: 'Error', detail: String(p.message ?? p.error ?? '').slice(0, 300), result: 'error', resultText: String(p.message ?? p.error ?? ''), decision: null, durationMs: null, input: null })
    }
  }

  for (const a of [...audits].sort((x, y) => x.at - y.at)) {
    let idx = -1
    let best = Infinity
    unmatched.forEach((u, k) => {
      if (u.tool !== a.tool || (u.subtaskId ?? null) !== (a.subtaskId ?? null)) return
      const d = a.at - u.entry.at
      const score = d >= -2000 ? Math.abs(d) : Infinity
      if (score < best && score < 120000) { best = score; idx = k }
    })
    const who = a.decidedBy === 'you' ? 'you' : a.decidedBy
    const text = a.decision === 'deny' ? `Blocked (${who})` : a.decidedBy === 'you' ? 'Allowed by you' : `Allowed automatically (${who})`
    if (idx >= 0) {
      const u = unmatched.splice(idx, 1)[0]!
      u.entry.decision = text
      if (a.decision === 'deny') u.entry.result = 'denied'
    } else if (a.decision === 'deny') {
      const d = describe(a.tool, null)
      groupFor(a.subtaskId, a.at).entries.push({ id: `audit-${a.at}-${a.tool}`, at: a.at, kind: d.kind, title: d.title, detail: a.tool, result: 'denied', resultText: '', decision: text, durationMs: null, input: null })
    }
  }

  const out = order.map((id) => groups.get(id)!).filter((g) => g.entries.length)
  for (const g of out) {
    g.entries.sort((a, b) => a.at - b.at)
    g.counts = {
      actions: g.entries.filter((x) => x.kind !== 'status').length,
      errors: g.entries.filter((x) => x.result === 'error').length,
      approvals: g.entries.filter((x) => x.kind === 'approval' || (x.decision ?? '').includes('you')).length
    }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt)
}
