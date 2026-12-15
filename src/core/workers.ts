import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { ClaudeProcess, type ClaudeStreamEvent } from './claude/engine'
import { CodexAppServer } from './codex/engine'
import { APPROVAL_TOOL, type ApprovalServer } from './approval-server'
import { unwrapShell } from './policy'
import type { Effort, EngineId, RelayEventKind, Usage } from '../shared/types'

export interface RunContext {
  runId: string
  sessionId: string
  subtaskId: string | null
  engine: EngineId
  cwd: string
  allowedTools: string[]
  sessionAllowed: Set<string>
  untrustedSeen: boolean
  direct: boolean
  permMode: 'manual' | 'acceptEdits' | 'plan' | 'auto' | 'full'
}

export type Emit = (kind: RelayEventKind, payload: Record<string, unknown>) => void

export interface TurnRequest {
  engine: EngineId
  model: string
  effort: Effort
  cwd: string
  prompt: string
  images?: { mediaType: string; base64: string; path?: string }[]
  resumeId?: string | null
  instructions?: string
  addDirs?: string[]
  jsonSchema?: object | null
  noTools?: boolean
  persist?: boolean
  mcpServers?: Record<string, unknown>
  sandbox?: 'read-only' | 'workspace-write'
  name?: string
  ctx: RunContext
  emit: Emit
  signal?: AbortSignal
}

export interface TurnResult {
  ok: boolean
  text: string
  structured: unknown
  usage: Usage
  nativeId: string | null
  limitReached: { resetsAt: number | null } | null
  error: string | null
  cancelled: boolean
}

export const NO_TOOLS_NOTE = 'Do not run shell commands, read files or call tools in this turn. Everything you need is in the message. Answer directly.'

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }

export interface ClaudeRunnerDeps {
  bin: string
  approvals: ApprovalServer
  registerRun: (token: string, ctx: RunContext) => void
  unregisterRun: (token: string) => void
  configDir?: string
}

const UNTRUSTED_TOOLS = /^(WebFetch|WebSearch|mcp__)/

export async function runClaudeTurn(req: TurnRequest, deps: ClaudeRunnerDeps): Promise<TurnResult> {
  const token = deps.approvals.newRunToken()
  deps.registerRun(token, req.ctx)
  const dir = deps.configDir ?? join(tmpdir(), 'relay-mcp')
  const mcpPath = deps.approvals.writeMcpConfig(dir, token, req.mcpServers ?? {})
  const proc = new ClaudeProcess({
    bin: deps.bin,
    cwd: req.cwd,
    model: req.model,
    effort: req.effort,
    resume: req.resumeId ?? null,
    appendSystemPrompt: req.instructions,
    addDirs: req.addDirs,
    jsonSchema: req.jsonSchema ?? null,
    tools: req.noTools ? [''] : null,
    allowedTools: req.noTools ? [] : ['Read', 'Glob', 'Grep', 'LS', 'TodoWrite'],
    mcpConfigPath: mcpPath,
    strictMcpConfig: false,
    permissionPromptTool: APPROVAL_TOOL,
    permissionMode: req.noTools ? undefined : req.ctx.permMode === 'plan' ? 'plan' : req.ctx.permMode === 'full' ? 'bypassPermissions' : 'manual',
    persistSession: req.persist !== false,
    name: req.name
  })
  const onAbort = () => proc.interrupt()
  req.signal?.addEventListener('abort', onAbort)
  proc.on('event', (ev: ClaudeStreamEvent) => forwardClaudeEvent(ev, req))
  try {
    proc.send(req.prompt, (req.images ?? []).map((i) => ({ mediaType: i.mediaType, base64: i.base64 })))
    const result = await proc.waitForResult()
    proc.endInput()
    return {
      ok: result.ok,
      text: result.text,
      structured: result.structured,
      usage: result.usage,
      nativeId: result.sessionId ?? proc.sessionId,
      limitReached: result.limitReached,
      error: result.ok ? null : result.text || result.subtype,
      cancelled: !!req.signal?.aborted
    }
  } catch (e) {
    return {
      ok: false,
      text: '',
      structured: null,
      usage: ZERO_USAGE,
      nativeId: proc.sessionId,
      limitReached: null,
      error: (e as Error).message,
      cancelled: !!req.signal?.aborted
    }
  } finally {
    req.signal?.removeEventListener('abort', onAbort)
    proc.kill()
    deps.unregisterRun(token)
    deps.approvals.revoke(token)
    try {
      rmSync(mcpPath, { force: true })
    } catch {
      void 0
    }
  }
}

export function forwardClaudeEvent(ev: ClaudeStreamEvent, req: Pick<TurnRequest, 'emit' | 'ctx'>): void {
  switch (ev.type) {
    case 'init':
      req.emit('status', { state: 'started', nativeId: ev.sessionId, model: ev.model })
      break
    case 'text_delta':
      if (!ev.parentToolUseId) req.emit('text', { delta: ev.text })
      break
    case 'thinking_delta':
      req.emit('thinking', { delta: ev.text })
      break
    case 'tool_use':
      if (UNTRUSTED_TOOLS.test(ev.name)) req.ctx.untrustedSeen = true
      req.emit('tool_call', { id: ev.id, tool: ev.name, input: ev.input as Record<string, unknown>, nested: !!ev.parentToolUseId })
      break
    case 'tool_result':
      req.emit('tool_result', { id: ev.toolUseId, content: ev.content.slice(0, 4000), isError: ev.isError })
      break
    case 'overage':
      req.emit('usage', { overage: { status: ev.status, reason: ev.reason, using: ev.using } })
      break
    case 'rate_limit':
      req.emit('usage', { rateLimit: { status: ev.status, resetsAt: ev.resetsAt, limitType: ev.limitType, utilization: ev.utilization } })
      break
    case 'result':
      req.emit('usage', { usage: ev.usage, costUsd: ev.costUsd })
      break
  }
}

export interface CodexRunnerDeps {
  server: CodexAppServer
  registerThread: (threadId: string, ctx: RunContext) => void
  unregisterThread: (threadId: string) => void
}

function codexEffort(e: Effort): string {
  return e
}

export async function runCodexTurn(req: TurnRequest, deps: CodexRunnerDeps): Promise<TurnResult> {
  const s = deps.server
  let threadId: string
  try {
    if (req.resumeId) {
      const r = await s.resumeThread(req.resumeId, { model: req.model, cwd: req.cwd, approvalPolicy: req.noTools || req.ctx.permMode === 'manual' ? 'untrusted' : req.ctx.permMode === 'full' ? 'never' : 'on-request', sandbox: req.noTools || req.ctx.permMode === 'plan' ? 'read-only' : req.ctx.permMode === 'full' ? 'danger-full-access' : (req.sandbox ?? 'workspace-write'), excludeTurns: true, ...(req.instructions ? { developerInstructions: req.instructions } : {}) } as any)
      threadId = r.thread.id
    } else {
      const r = await s.startThread({
        model: req.model,
        cwd: req.cwd,
        approvalPolicy: req.noTools || req.ctx.permMode === 'manual' ? 'untrusted' : req.ctx.permMode === 'full' ? 'never' : 'on-request',
        sandbox: req.noTools || req.ctx.permMode === 'plan' ? 'read-only' : req.ctx.permMode === 'full' ? 'danger-full-access' : (req.sandbox ?? 'workspace-write'),
        developerInstructions: req.noTools ? [req.instructions, NO_TOOLS_NOTE].filter(Boolean).join('\n\n') : (req.instructions ?? null),
        ephemeral: req.persist === false,
        config: codexConfig(req)
      })
      threadId = r.thread.id
    }
  } catch (e) {
    return { ok: false, text: '', structured: null, usage: ZERO_USAGE, nativeId: null, limitReached: limitFromError(String((e as Error).message)), error: (e as Error).message, cancelled: false }
  }
  deps.registerThread(threadId, req.ctx)
  req.emit('status', { state: 'started', nativeId: threadId, model: req.model })

  let turnId: string | null = null
  const agentTexts: { id: string; text: string; phase: string | null }[] = []
  let startTotal: Usage | null = null
  let lastTotal: Usage | null = null
  let errorText: string | null = null
  let limit: { resetsAt: number | null } | null = null

  let cleanup = () => {}
  const done = new Promise<{ status: string; error: string | null }>((resolve) => {
    const onNote = (method: string, params: any) => {
      if (!params || params.threadId !== threadId) return
      if (turnId && params.turnId && params.turnId !== turnId && method !== 'thread/tokenUsage/updated') return
      switch (method) {
        case 'item/agentMessage/delta':
          req.emit('text', { delta: params.delta })
          break
        case 'item/reasoning/summaryTextDelta':
          req.emit('thinking', { delta: params.delta })
          break
        case 'item/started': {
          const it = params.item
          if (it.type === 'commandExecution') req.emit('tool_call', { id: it.id, tool: 'Bash', input: { command: unwrapShell(String(it.command ?? '')), cwd: it.cwd } })
          else if (it.type === 'mcpToolCall') {
            req.ctx.untrustedSeen = true
            req.emit('tool_call', { id: it.id, tool: `mcp__${it.server}__${it.tool}`, input: it.arguments ?? {} })
          } else if (it.type === 'webSearch') {
            req.ctx.untrustedSeen = true
            req.emit('tool_call', { id: it.id, tool: 'WebSearch', input: { query: it.query ?? '' } })
          }
          break
        }
        case 'item/completed': {
          const it = params.item
          if (it.type === 'agentMessage') agentTexts.push({ id: it.id, text: it.text, phase: it.phase ?? null })
          else if (it.type === 'commandExecution')
            req.emit('tool_result', { id: it.id, content: String(it.aggregatedOutput ?? '').slice(0, 4000), isError: (it.exitCode ?? 0) !== 0 })
          else if (it.type === 'fileChange') {
            req.emit('diff', { id: it.id, files: (it.changes ?? []).map((c: any) => ({ path: c.path, kind: c.kind?.type ?? c.kind, diff: String(c.diff ?? '').slice(0, 20000) })) })
          } else if (it.type === 'mcpToolCall')
            req.emit('tool_result', { id: it.id, content: JSON.stringify(it.result ?? it.error ?? null).slice(0, 4000), isError: !!it.error })
          break
        }
        case 'thread/tokenUsage/updated': {
          const t = params.tokenUsage?.total
          if (t) {
            const u: Usage = { inputTokens: t.inputTokens - t.cachedInputTokens, outputTokens: t.outputTokens, cacheReadTokens: t.cachedInputTokens, cacheWriteTokens: t.cacheWriteInputTokens ?? 0 }
            if (!startTotal) startTotal = req.resumeId ? subtractUsage(u, lastUsageOf(params.tokenUsage.last)) : ZERO_USAGE
            lastTotal = u
          }
          break
        }
        case 'error': {
          if (params.willRetry) break
          const info = params.error?.codexErrorInfo
          errorText = params.error?.message ?? 'Codex error'
          if (info === 'usageLimitExceeded' || info === 'rateLimitExceeded' || /usage limit/i.test(errorText ?? '')) limit = { resetsAt: null }
          req.emit('error', { message: errorText, code: info ?? null })
          break
        }
        case 'turn/completed': {
          const turn = params.turn
          if (turnId && turn.id !== turnId) return
          resolve({ status: turn.status, error: turn.error?.message ?? null })
          break
        }
      }
    }
    const onExit = () => resolve({ status: 'failed', error: 'Codex disconnected during the turn. Retry your message.' })
    s.on('notification', onNote)
    s.once('exit', onExit)
    cleanup = () => {
      s.off('notification', onNote)
      s.off('exit', onExit)
    }
  })

  const onAbort = () => {
    if (turnId) void s.interruptTurn(threadId, turnId).catch(() => undefined)
  }
  req.signal?.addEventListener('abort', onAbort)
  try {
    const input: any[] = [{ type: 'text', text: req.noTools && req.resumeId ? `${NO_TOOLS_NOTE}\n\n${req.prompt}` : req.prompt, text_elements: [] }]
    for (const img of req.images ?? []) if (img.path) input.push({ type: 'localImage', path: img.path })
    const started = await s.startTurn({ threadId, input, model: req.model, effort: codexEffort(req.effort), outputSchema: (req.jsonSchema as any) ?? null })
    turnId = started.turn.id
    if (req.signal?.aborted) onAbort()
    const end = await done
    const final = agentTexts.filter((a) => a.phase === 'final_answer').pop() ?? agentTexts[agentTexts.length - 1]
    const text = final?.text ?? ''
    let structured: unknown = null
    if (req.jsonSchema && text) {
      try {
        structured = JSON.parse(text)
      } catch {
        structured = null
      }
    }
    const usage = lastTotal ? subtractUsage(lastTotal, startTotal ?? ZERO_USAGE) : ZERO_USAGE
    req.emit('usage', { usage })
    const ok = end.status === 'completed' && !limit
    if (end.error && !errorText) errorText = end.error
    if (end.error && /usage limit|rate limit/i.test(end.error)) limit = limit ?? { resetsAt: null }
    return {
      ok,
      text,
      structured,
      usage,
      nativeId: threadId,
      limitReached: limit,
      error: ok ? null : (errorText ?? end.status),
      cancelled: end.status === 'interrupted' || !!req.signal?.aborted
    }
  } catch (e) {
    return { ok: false, text: '', structured: null, usage: ZERO_USAGE, nativeId: threadId, limitReached: limitFromError((e as Error).message), error: (e as Error).message, cancelled: false }
  } finally {
    req.signal?.removeEventListener('abort', onAbort)
    cleanup()
    deps.unregisterThread(threadId)
  }
}

function lastUsageOf(t: any): Usage {
  if (!t) return ZERO_USAGE
  return { inputTokens: t.inputTokens - t.cachedInputTokens, outputTokens: t.outputTokens, cacheReadTokens: t.cachedInputTokens, cacheWriteTokens: t.cacheWriteInputTokens ?? 0 }
}

export function subtractUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: Math.max(0, a.inputTokens - b.inputTokens),
    outputTokens: Math.max(0, a.outputTokens - b.outputTokens),
    cacheReadTokens: Math.max(0, a.cacheReadTokens - b.cacheReadTokens),
    cacheWriteTokens: Math.max(0, a.cacheWriteTokens - b.cacheWriteTokens)
  }
}

function limitFromError(msg: string): { resetsAt: number | null } | null {
  return /usage limit|rate limit|usageLimitExceeded/i.test(msg) ? { resetsAt: null } : null
}

function codexConfig(req: TurnRequest): Record<string, any> | null {
  const cfg: Record<string, any> = {}
  if (req.mcpServers && Object.keys(req.mcpServers).length) cfg.mcp_servers = req.mcpServers
  if (req.addDirs?.length) cfg['sandbox_workspace_write.writable_roots'] = req.addDirs
  return Object.keys(cfg).length ? cfg : null
}
