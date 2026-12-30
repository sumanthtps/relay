import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { ClaudeProcess, type ClaudeStreamEvent } from './claude/engine'
import { CodexAppServer } from './codex/engine'
import { APPROVAL_TOOL, type ApprovalServer } from './approval-server'
import { unwrapShell } from '../shared/shell'
import { addUsage, failed } from './turn-guard'
import { classifyTool } from './policy'
import type { ChatFill, Effort, EngineId, RelayEventKind, Usage } from '../shared/types'
import type { TurnReach } from './reach'
import { claudeAnswered, type Answered } from '../shared/answered'
import type { WebSearchItem } from './codex/protocol/WebSearchItem'

export interface RunContext {
  runId: string
  sessionId: string
  subtaskId: string | null
  engine: EngineId
  cwd: string
  // The project's other repositories, which may be edited like its own folder.
  roots?: string[]
  allowedTools: string[]
  sessionAllowed: Set<string>
  untrustedSeen: boolean
  direct: boolean
  permMode: 'manual' | 'acceptEdits' | 'plan' | 'auto' | 'full'
  readOnly?: boolean
  // With readOnly: the one change that is let through.
  only?: (tool: string, input: unknown) => boolean
  // Nobody is there to answer, so anything that would ask is refused.
  unattended?: boolean
  // Ask Thunder about every command, so it can stop the dangerous ones.
  asks?: boolean
  // Some apps are off limits here, so every command is shown to Thunder first, even in Full.
  watched?: boolean
  // The web APIs this run was given.
  apis?: string[]
  // Collects what those APIs answered.
  heard?: string[]
}

export type Emit = (kind: RelayEventKind, payload: Record<string, unknown>) => void

export interface TurnRequest {
  engine: EngineId
  model: string
  effort: Effort
  cwd: string
  prompt: string
  connectorApps?: { id: string; name: string }[]
  // Claude's names for the apps this turn is about. It starts once they are ready.
  waitFor?: string[]
  images?: { mediaType: string; base64: string; path?: string }[]
  resumeId?: string | null
  // Continue from this earlier point, in a copy of the conversation.
  forkAt?: string | null
  instructions?: string
  addDirs?: string[]
  jsonSchema?: object | null
  noTools?: boolean
  // Extra Codex settings for this turn, such as closing the apps in the account.
  config?: Record<string, unknown>
  // Ask for the model's own step list.
  steps?: boolean
  // Offer Thunder's own browser.
  web?: boolean
  // Nothing but that browser: no files, commands, apps or skills.
  onlyWeb?: boolean
  // Web APIs to offer, by id. Thunder sends their requests and decides on each.
  apis?: string[]
  persist?: boolean
  mcpServers?: Record<string, unknown>
  sandbox?: 'read-only' | 'workspace-write'
  name?: string
  // Apps and skills that are off or limited in this turn.
  reach?: TurnReach | null
  ctx: RunContext
  emit: Emit
  signal?: AbortSignal
  // Called once the reply has started, with a way to add a message to it.
  onLive?: (steer: Steer) => void
  // How much this turn has used so far.
  onSpend?: (usage: Usage) => void
  // Codex can make pictures, which uses the plan several times faster. Left out, Codex decides.
  pictures?: boolean
}

export interface MadePicture { path?: string; base64?: string }
export type TurnImage = { mediaType: string; base64: string; path?: string }
export type Steer = (id: string, text: string, images?: TurnImage[]) => Promise<boolean>

export interface TurnResult {
  ok: boolean
  text: string
  contentTokenCount?: number
  structured: unknown
  usage: Usage
  nativeId: string | null
  limitReached: { resetsAt: number | null } | null
  error: string | null
  cancelled: boolean
  retryBlocked?: boolean
  // Messages added during the reply that the model never took in.
  unread?: string[]
  // Where this reply ended in the provider's own record.
  nativeTurn?: string | null
  // Which model the provider says wrote this.
  answered?: Answered
  // Pictures it made: a file, or the picture itself.
  pictures?: MadePicture[]
  // The plan's own limit on pictures was reached.
  pictureLimit?: { resetsAt: number | null }
  // What the model had in front of it at the end, and how much it can hold.
  context?: ChatFill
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
  if (!req.noTools) deps.registerRun(token, req.ctx)
  const dir = deps.configDir ?? join(tmpdir(), 'relay-mcp')
  const mcpPath = deps.approvals.writeMcpConfig(dir, token, { ...req.mcpServers, ...Object.fromEntries((req.apis ?? []).map((id) => [id, { type: 'http', url: deps.approvals.apiUrl(token, id) }])), ...(req.web ? { thunder: { type: 'http', url: deps.approvals.webUrl(token) } } : {}) })
  // An "always allow" rule in Claude's own settings would skip Thunder's check, and an ask rule beats it.
  const reach = req.reach?.claude.settings as { permissions?: { ask?: string[] } } | null | undefined
  const guarded = req.ctx.unattended ? ['mcp__*', 'Bash', 'Edit', 'Write', 'NotebookEdit'] : req.ctx.only ? ['mcp__*'] : null
  const settings = guarded ? { ...reach, permissions: { ...reach?.permissions, ask: [...reach?.permissions?.ask ?? [], ...guarded] } } : reach
  const proc = new ClaudeProcess({
    bin: deps.bin,
    cwd: req.cwd,
    model: req.model,
    effort: req.effort,
    resume: req.resumeId ?? null,
    ...(req.resumeId && req.forkAt ? { forkSession: true } : {}),
    disallowedTools: req.reach?.claude.disallowed,
    extraArgs: [...(req.resumeId && req.forkAt ? ['--resume-session-at', req.forkAt] : []), ...(settings ? ['--settings', JSON.stringify(settings)] : [])],
    appendSystemPrompt: req.instructions,
    addDirs: req.addDirs,
    jsonSchema: req.jsonSchema ?? null,
    tools: req.noTools ? [''] : req.ctx.readOnly || req.onlyWeb ? ['ToolSearch'] : null,
    allowedTools: [...(req.noTools || req.ctx.readOnly ? [] : req.onlyWeb ? ['mcp__thunder__*'] : ['Read', 'Glob', 'Grep', 'LS', 'TodoWrite', ...(req.web ? ['mcp__thunder__*'] : [])]), ...(req.apis ?? []).map((id) => `mcp__${id}__*`)],
    mcpConfigPath: mcpPath,
    strictMcpConfig: !!(req.noTools || req.onlyWeb),
    disableSlashCommands: !!(req.noTools || req.onlyWeb),
    settingSources: req.noTools || req.onlyWeb ? '' : undefined,
    permissionPromptTool: req.noTools ? undefined : APPROVAL_TOOL,
    permissionMode: req.noTools ? undefined : req.ctx.permMode === 'plan' ? 'plan' : req.ctx.permMode === 'full' && !req.ctx.readOnly && !req.ctx.watched ? 'bypassPermissions' : 'manual',
    persistSession: req.persist !== false,
    replayUserMessages: !!req.onLive,
    name: req.name
  })
  let killTimer: NodeJS.Timeout | undefined
  const onAbort = () => {
    proc.interrupt()
    killTimer = setTimeout(() => proc.forceKill(), 2000)
  }
  req.signal?.addEventListener('abort', onAbort)
  let retryBlocked = false
  const spent = new Map<string, Usage>()
  let held: { tokens: number; model: string | null } | null = null
  let started: string | null = null
  const wrote: (string | null)[] = []
  proc.on('event', (ev: ClaudeStreamEvent) => {
    if (ev.type === 'init') started = ev.model
    if (ev.type === 'spend' && ev.own) wrote.push(ev.model)
    if (ev.type === 'spend' && ev.own) held = { tokens: allOf(ev.usage), model: ev.model }
    if (ev.type === 'spend' && req.onSpend) {
      spent.set(ev.id, ev.usage)
      req.onSpend([...spent.values()].reduce(sumUsage, ZERO_USAGE))
    }
    if (ev.type === 'tool_use' && ev.name.startsWith('mcp__') && classifyTool(ev.name) !== 'read') retryBlocked = true
    forwardClaudeEvent(ev, req)
  })
  try {
    const names = req.waitFor
    if (names?.length) await proc.waitForServers((list) => names.every((name) => list.some((s) => s.name === name && s.status !== 'pending')), 10_000)
    proc.send(req.prompt, (req.images ?? []).map((i) => ({ mediaType: i.mediaType, base64: i.base64 })))
    const waiting = new Map<string, string>()
    let open = true
    let last: string | null = null
    const results: Extract<ClaudeStreamEvent, { type: 'result' }>[] = []
    proc.on('raw', (raw: any) => {
      if (raw?.type === 'user' && raw.uuid) waiting.delete(raw.uuid)
      if (raw?.type === 'assistant' && raw.uuid && !raw.parent_tool_use_id) last = raw.uuid
    })
    proc.on('event', (ev: ClaudeStreamEvent) => { if (ev.type === 'result') results.push(ev) })
    req.onLive?.(async (id, text, images) => {
      if (!open || proc.exited || req.signal?.aborted) return false
      const uuid = randomUUID()
      waiting.set(uuid, id)
      proc.send(text, images, uuid)
      return true
    })
    let result = await proc.waitForResult()
    // A message that arrives as the reply ends starts another turn of its own.
    for (let n = 1; waiting.size && result.ok && !req.signal?.aborted; n++) {
      const before = waiting.size
      const end = Date.now() + 3000
      while (results.length <= n && !proc.exited && (waiting.size < before || Date.now() < end)) await new Promise((r) => setTimeout(r, 25))
      const more = results[n]
      if (!more) break
      result = { ...more, usage: sumUsage(result.usage, more.usage) }
    }
    open = false
    const unread = [...waiting.values()]
    const fill = held as { tokens: number; model: string | null } | null
    const windows = Object.entries(result.windows)
    proc.endInput()
    return {
      ok: result.ok,
      text: result.text,
      structured: result.structured,
      usage: result.usage,
      nativeId: result.sessionId ?? proc.sessionId,
      nativeTurn: last,
      answered: claudeAnswered(req.model, started, wrote),
      ...(fill ? { context: { tokens: fill.tokens, window: windows.find(([m]) => m.replace(/\[.*$/, '') === fill.model)?.[1] ?? (windows.length === 1 ? windows[0]![1] : null) } } : {}),
      limitReached: result.limitReached,
      error: result.ok ? null : result.text || result.subtype,
      cancelled: !!req.signal?.aborted,
      retryBlocked,
      ...(unread.length ? { unread } : {})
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
      cancelled: !!req.signal?.aborted,
      retryBlocked
    }
  } finally {
    req.signal?.removeEventListener('abort', onAbort)
    clearTimeout(killTimer)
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

// Keeps the start of a long answer, and how long it was.
const longText = (text: string) => ({ content: text.slice(0, 4000), ...(text.length > 4000 ? { chars: text.length } : {}) })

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
      req.emit('tool_result', { id: ev.toolUseId, ...longText(ev.content), isError: ev.isError })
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

function webSearchInput(item: WebSearchItem): Record<string, unknown> | undefined {
  const { action } = item
  if (action?.type === 'openPage') return { action: action.type, ...(action.url ? { url: action.url } : {}) }
  if (action?.type === 'findInPage') return { action: action.type, ...(action.url ? { url: action.url } : {}), ...(action.pattern ? { pattern: action.pattern } : {}) }
  const queries = action?.type === 'search' ? action.queries?.map((query) => query.trim()).filter(Boolean) : undefined
  if (queries?.length) return { queries }
  const query = (action?.type === 'search' ? action.query?.trim() : '') || item.query?.trim()
  return query ? { query } : undefined
}

const openedWith = new WeakMap<CodexAppServer, Map<string, string>>()

export async function runCodexTurn(req: TurnRequest, deps: CodexRunnerDeps): Promise<TurnResult> {
  const s = deps.server
  const stopped = { ...failed('Stopped.'), cancelled: true }
  if (req.signal?.aborted) return stopped
  let threadId: string
  const options = {
    model: req.model,
    cwd: req.cwd,
    approvalPolicy: req.onlyWeb || req.noTools || req.ctx.permMode === 'manual' || req.ctx.watched || (req.ctx.asks && req.ctx.permMode === 'auto') ? 'untrusted' : req.ctx.permMode === 'full' && !req.reach?.asks ? 'never' : 'on-request',
    sandbox: req.onlyWeb || req.noTools || req.ctx.permMode === 'plan' ? 'read-only' : req.ctx.permMode === 'full' ? 'danger-full-access' : (req.sandbox ?? 'workspace-write'),
    developerInstructions: req.noTools ? [req.instructions, NO_TOOLS_NOTE].filter(Boolean).join('\n\n') : (req.instructions ?? null),
    config: codexConfig(req)
  } as const
  try {
    // Codex keeps an open thread's settings, so close it first when what it may reach has changed.
    const reach = `${req.reach?.key ?? ''}${req.pictures === undefined ? '' : `|pictures ${req.pictures}`}`
    if (req.resumeId && (openedWith.get(s)?.get(req.resumeId) ?? '') !== reach) await s.request('thread/unsubscribe', { threadId: req.resumeId }, 5000).catch(() => undefined)
    const opening = req.resumeId && req.forkAt
      ? s.forkThread({ ...options, threadId: req.resumeId, lastTurnId: req.forkAt, excludeTurns: true })
      : req.resumeId
      ? s.resumeThread(req.resumeId, { ...options, excludeTurns: true })
      : s.startThread({ ...options, ephemeral: req.persist === false })
    const thread = await untilAborted(opening, req.signal)
    if (!thread || req.signal?.aborted) return stopped
    threadId = thread.thread.id
    if (!openedWith.has(s)) openedWith.set(s, new Map())
    openedWith.get(s)!.set(threadId, reach)
  } catch (e) {
    const message = (e as Error).message
    return { ...failed(message), limitReached: limitFromError(message) }
  }
  if (!req.noTools) deps.registerThread(threadId, req.ctx)
  req.emit('status', { state: 'started', nativeId: threadId, model: req.model })

  let turnId: string | null = null
  const agentTexts: { text: string; phase: string | null; contentTokenCount?: number }[] = []
  const webSearches = new Set<string>()
  let startTotal: Usage | null = null
  let lastTotal: Usage | null = null
  let fill: ChatFill | undefined
  let answered: Answered | undefined
  const pictures: MadePicture[] = []
  let pictureLimit: { resetsAt: number | null } | undefined
  let retryBlocked = false
  let errorText: string | null = null
  let limit: { resetsAt: number | null } | null = null

  let cleanup = () => {}
  const done = new Promise<{ status: string; error: string | null }>((resolve) => {
    const onNote = (method: string, params: any) => {
      if (!params || params.threadId !== threadId) return
      if (turnId && params.turnId && params.turnId !== turnId) return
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
          else if (it.type === 'imageGeneration') { retryBlocked = true; req.emit('tool_call', { id: it.id, tool: 'ImageGeneration', input: {} }) }
          else if (['fileChange', 'dynamicToolCall', 'collabAgentToolCall'].includes(it.type)) retryBlocked = true
          else if (it.type === 'mcpToolCall') {
            req.ctx.untrustedSeen = true
            const tool = `mcp__${it.server}__${it.tool}`
            if (classifyTool(tool) !== 'read') retryBlocked = true
            req.emit('tool_call', { id: it.id, tool, input: it.arguments ?? {} })
          } else if (it.type === 'webSearch') {
            req.ctx.untrustedSeen = true
            webSearches.add(it.id)
            req.emit('tool_call', { id: it.id, tool: 'WebSearch', input: webSearchInput(it) ?? {} })
          }
          break
        }
        case 'model/rerouted':
          answered = { model: String(params.toModel), not: req.model, why: String(params.reason ?? '') }
          break
        case 'turn/plan/updated':
          req.emit('steps', { plan: params.plan })
          break
        case 'item/completed': {
          const it = params.item
          if (it.type === 'agentMessage') {
            const count = params.contentTokenCount
            agentTexts.push({ text: it.text, phase: it.phase ?? null, contentTokenCount: Number.isSafeInteger(count) && count > 0 ? count : undefined })
          } else if (it.type === 'commandExecution')
            req.emit('tool_result', { id: it.id, content: String(it.aggregatedOutput ?? '').slice(0, 4000), exitCode: it.status === 'declined' ? null : it.exitCode ?? null, isError: it.exitCode !== 0 || it.status === 'failed' || it.status === 'declined' })
          else if (it.type === 'fileChange') {
            req.emit('diff', { id: it.id, isError: it.status === 'failed' || it.status === 'declined', files: (it.changes ?? []).map((c: any) => ({ path: c.path, kind: c.kind?.type ?? c.kind, diff: String(c.diff ?? '').slice(0, 20000) })) })
          } else if (it.type === 'imageGeneration') {
            if (it.failure) pictureLimit = { resetsAt: typeof it.failure.resetsAt === 'number' ? it.failure.resetsAt * (it.failure.resetsAt < 1e12 ? 1000 : 1) : null }
            else if (it.savedPath || it.result) pictures.push(it.savedPath ? { path: String(it.savedPath) } : { base64: String(it.result) })
            req.emit('tool_result', { id: it.id, content: '', isError: !!it.failure })
          } else if (it.type === 'mcpToolCall')
            req.emit('tool_result', { id: it.id, ...longText(JSON.stringify(it.result ?? it.error ?? null)), isError: !!it.error })
          else if (it.type === 'webSearch') {
            req.ctx.untrustedSeen = true
            const started = webSearches.delete(it.id)
            const input = webSearchInput(it)
            if (!started) req.emit('tool_call', { id: it.id, tool: 'WebSearch', input: input ?? {} })
            req.emit('tool_result', { id: it.id, isError: false, ...(started && input ? { input } : {}) })
          }
          break
        }
        case 'thread/tokenUsage/updated': {
          const t = params.tokenUsage?.total
          if (t) {
            const u: Usage = { inputTokens: t.inputTokens - t.cachedInputTokens, outputTokens: t.outputTokens, cacheReadTokens: t.cachedInputTokens, cacheWriteTokens: t.cacheWriteInputTokens ?? 0 }
            if (!startTotal) startTotal = req.resumeId ? subtractUsage(u, lastUsageOf(params.tokenUsage.last)) : ZERO_USAGE
            lastTotal = u
            if (params.tokenUsage.last) fill = { tokens: allOf(lastUsageOf(params.tokenUsage.last)), window: params.tokenUsage.modelContextWindow ?? null }
            req.onSpend?.(subtractUsage(u, startTotal))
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

  // An interrupt acknowledgement does not guarantee a turn/completed event.
  // Bound the wait without killing the shared server or replaying an uncertain turn.
  let timeout: NodeJS.Timeout | undefined
  let timedOut!: () => void
  const unconfirmed = new Promise<null>((resolve) => { timedOut = () => resolve(null) })
  const interrupt = (id: string) => void s.interruptTurn(threadId, id).catch(() => undefined)
  const onAbort = () => {
    if (turnId) interrupt(turnId)
    timeout = setTimeout(timedOut, 2000)
  }
  req.signal?.addEventListener('abort', onAbort)
  try {
    if (req.signal?.aborted) return stopped
    const input: any[] = [{ type: 'text', text: req.prompt, text_elements: [] }]
    for (const app of req.connectorApps ?? []) input.push({ type: 'mention', name: app.name, path: `app://${app.id}` })
    for (const img of req.images ?? []) {
      if (img.path) input.push({ type: 'localImage', path: img.path })
      else if (img.base64) input.push({ type: 'image', url: 'data:' + img.mediaType + ';base64,' + img.base64 })
    }
    const starting = s.startTurn({ threadId, input, model: req.model, effort: codexEffort(req.effort), outputSchema: (req.jsonSchema as any) ?? null })
    const started = await Promise.race([starting, unconfirmed])
    if (!started) {
      void starting.then((r) => interrupt(r.turn.id)).catch(() => undefined)
      return { ...stopped, retryBlocked: true }
    }
    turnId = started.turn.id
    if (req.signal?.aborted) interrupt(turnId)
    const expectedTurnId = turnId
    req.onLive?.(async (_id, text, images) => {
      if (req.signal?.aborted) return false
      const extra: any[] = [{ type: 'text', text, text_elements: [] }]
      for (const img of images ?? []) extra.push(img.path ? { type: 'localImage', path: img.path } : { type: 'image', url: 'data:' + img.mediaType + ';base64,' + img.base64 })
      // Codex refuses when the turn has already ended; the message then waits its turn.
      return s.steerTurn({ threadId, input: extra, expectedTurnId }).then(() => true, () => false)
    })
    const end = await Promise.race([done, unconfirmed])
    const usage = lastTotal ? subtractUsage(lastTotal, startTotal ?? ZERO_USAGE) : ZERO_USAGE
    if (!end) return { ...stopped, usage, retryBlocked: true, error: 'Codex did not confirm that it stopped. Check the thread before retrying.' }
    const final = agentTexts.findLast((a) => a.phase === 'final_answer') ?? agentTexts.findLast((a) => a.phase === null)
    const text = final?.text ?? ''
    let structured: unknown = null
    if (req.jsonSchema && text) {
      try {
        structured = JSON.parse(text)
      } catch {
        structured = null
      }
    }
    req.emit('usage', { usage })
    if (end.error && !errorText) errorText = end.error
    if (end.error && /usage limit|rate limit/i.test(end.error)) limit = limit ?? { resetsAt: null }
    if (!text.trim() && end.status === 'completed' && !errorText && !pictures.length && !pictureLimit) errorText = 'Codex finished without a final answer.'
    const ok = end.status === 'completed' && !limit && !errorText
    return {
      ok,
      retryBlocked,
      text,
      contentTokenCount: final?.contentTokenCount,
      structured,
      usage,
      nativeId: threadId,
      nativeTurn: turnId,
      answered,
      ...(pictures.length ? { pictures } : {}),
      ...(pictureLimit ? { pictureLimit } : {}),
      ...(fill ? { context: fill } : {}),
      limitReached: limit,
      error: ok ? null : (errorText ?? end.status),
      cancelled: end.status === 'interrupted' || !!req.signal?.aborted
    }
  } catch (e) {
    const message = (e as Error).message
    return { ...failed(message), nativeId: threadId, limitReached: limitFromError(message), retryBlocked: retryBlocked || /turn\/start timed out/i.test(message) }
  } finally {
    req.signal?.removeEventListener('abort', onAbort)
    clearTimeout(timeout)
    cleanup()
    if (!req.noTools) deps.unregisterThread(threadId)
  }
}

async function untilAborted<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return pending
  if (signal.aborted) return null
  let onAbort!: () => void
  const stopped = new Promise<null>((resolve) => { onAbort = () => resolve(null) })
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([pending, stopped])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

const allOf = (u: Usage) => u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens + u.outputTokens

function lastUsageOf(t: any): Usage {
  if (!t) return ZERO_USAGE
  return { inputTokens: t.inputTokens - t.cachedInputTokens, outputTokens: t.outputTokens, cacheReadTokens: t.cachedInputTokens, cacheWriteTokens: t.cacheWriteInputTokens ?? 0 }
}

function sumUsage(a: Usage, b: Usage): Usage {
  const out = { ...a }
  addUsage(out, b)
  return out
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
  // Codex leaves its step list off unless asked.
  if (req.steps) cfg['tools.update_plan.enabled'] = true
  if (req.mcpServers && Object.keys(req.mcpServers).length) cfg.mcp_servers = req.mcpServers
  Object.assign(cfg, req.reach?.codex, req.config)
  if (req.pictures !== undefined) cfg['features.image_generation'] = req.pictures
  if (req.addDirs?.length) cfg['sandbox_workspace_write.writable_roots'] = req.addDirs
  return Object.keys(cfg).length ? cfg : null
}
