import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { LineReader } from '../jsonrpc'
import { cleanEnv } from '../env'
import type { Effort, Usage } from '../../shared/types'

const run = promisify(execFile)

export interface ClaudeAuthStatus {
  loggedIn: boolean
  authMethod: string
  apiProvider?: string
  email?: string | null
  subscriptionType?: string | null
  orgName?: string | null
  raw: Record<string, unknown>
}

export async function claudeAuthStatus(bin: string): Promise<ClaudeAuthStatus> {
  const { stdout } = await run(bin, ['auth', 'status', '--json'], { env: cleanEnv(), timeout: 20000 }).catch(async (e) => {
    if (e.stdout) return { stdout: e.stdout as string }
    return run(bin, ['auth', 'status'], { env: cleanEnv(), timeout: 20000 })
  })
  const raw = JSON.parse(stdout.slice(stdout.indexOf('{'))) as Record<string, any>
  return {
    loggedIn: !!raw.loggedIn,
    authMethod: String(raw.authMethod ?? 'none'),
    apiProvider: raw.apiProvider,
    email: raw.email ?? raw.account?.email ?? null,
    subscriptionType: raw.subscriptionType ?? raw.account?.subscriptionType ?? null,
    orgName: raw.orgName ?? raw.account?.organizationName ?? null,
    raw
  }
}

export function claudeLogin(bin: string): { proc: ChildProcessWithoutNullStreams; output: EventEmitter } {
  const proc = spawn(bin, ['auth', 'login', '--claudeai'], { env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
  const output = new EventEmitter()
  const forward = (d: Buffer) => {
    const text = d.toString('utf8')
    output.emit('text', text)
    const url = text.match(/https:\/\/[^\s"']+/)
    if (url) output.emit('url', url[0])
  }
  proc.stdout.on('data', forward)
  proc.stderr.on('data', forward)
  return { proc, output }
}

export async function claudeLogout(bin: string): Promise<void> {
  await run(bin, ['auth', 'logout'], { env: cleanEnv(), timeout: 20000 })
}

export interface ClaudeRunOptions {
  bin: string
  cwd: string
  model: string
  effort?: Effort
  resume?: string | null
  sessionId?: string | null
  forkSession?: boolean
  appendSystemPrompt?: string
  systemPrompt?: string
  allowedTools?: string[]
  disallowedTools?: string[]
  tools?: string[] | null
  mcpConfigPath?: string | null
  strictMcpConfig?: boolean
  disableSlashCommands?: boolean
  permissionPromptTool?: string | null
  permissionMode?: 'manual' | 'acceptEdits' | 'plan' | 'dontAsk' | 'auto' | 'bypassPermissions'
  jsonSchema?: object | null
  partialMessages?: boolean
  replayUserMessages?: boolean
  persistSession?: boolean
  settingSources?: string | null
  addDirs?: string[]
  name?: string
  extraArgs?: string[]
}

export function buildClaudeArgs(o: ClaudeRunOptions): string[] {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', o.model]
  if (o.effort) args.push('--effort', o.effort)
  if (o.resume) args.push('--resume', o.resume)
  if (o.sessionId && !o.resume) args.push('--session-id', o.sessionId)
  if (o.forkSession) args.push('--fork-session')
  if (o.systemPrompt) args.push('--system-prompt', o.systemPrompt)
  if (o.appendSystemPrompt) args.push('--append-system-prompt', o.appendSystemPrompt)
  if (o.allowedTools?.length) args.push('--allowedTools', o.allowedTools.join(','))
  if (o.disallowedTools?.length) args.push('--disallowedTools', o.disallowedTools.join(','))
  if (o.tools) args.push('--tools', o.tools.join(','))
  if (o.mcpConfigPath) args.push('--mcp-config', o.mcpConfigPath)
  if (o.strictMcpConfig) args.push('--strict-mcp-config')
  if (o.disableSlashCommands) args.push('--disable-slash-commands')
  if (o.permissionPromptTool) args.push('--permission-prompt-tool', o.permissionPromptTool)
  if (o.permissionMode) args.push('--permission-mode', o.permissionMode)
  if (o.jsonSchema) args.push('--json-schema', JSON.stringify(o.jsonSchema))
  if (o.partialMessages !== false) args.push('--include-partial-messages')
  if (o.replayUserMessages) args.push('--replay-user-messages')
  if (o.persistSession === false) args.push('--no-session-persistence')
  if (o.settingSources !== undefined && o.settingSources !== null) args.push('--setting-sources', o.settingSources)
  for (const d of o.addDirs ?? []) args.push('--add-dir', d)
  if (o.name) args.push('--name', o.name)
  if (o.extraArgs) args.push(...o.extraArgs)
  return args
}

export type ClaudeStreamEvent =
  | { type: 'init'; sessionId: string; model: string; tools: string[]; mcpServers: { name: string; status: string }[]; permissionMode?: string }
  | { type: 'text_delta'; text: string; parentToolUseId: string | null }
  | { type: 'thinking_delta'; text: string }
  | { type: 'assistant_text'; text: string; parentToolUseId: string | null }
  | { type: 'tool_use'; id: string; name: string; input: unknown; parentToolUseId: string | null }
  | { type: 'tool_result'; toolUseId: string; content: string; isError: boolean }
  | { type: 'rate_limit'; status: string; resetsAt: number | null; limitType: string | null; utilization: number | null }
  | { type: 'overage'; status: string | null; reason: string | null; using: boolean }
  | {
      type: 'result'
      ok: boolean
      subtype: string
      text: string
      sessionId: string
      usage: Usage
      costUsd: number | null
      structured: unknown
      limitReached: { resetsAt: number | null } | null
      numTurns: number
      durationMs: number
      // How much each model used can hold at once.
      windows: Record<string, number>
    }
  | { type: 'spend'; id: string; usage: Usage; own: boolean; model: string | null }
  | { type: 'other'; raw: any }

export function detectLimitMessage(text: string, now = Date.now()): { resetsAt: number | null } | null {
  if (!text) return null
  const pipe = text.match(/usage limit reached\|(\d{9,13})/i)
  if (pipe) {
    const n = Number(pipe[1])
    return { resetsAt: n < 1e12 ? n * 1000 : n }
  }
  if (!/(usage limit|hit your (?:(?:\d+[- ]hour|weekly|daily|session|monthly) )?limit|limit reached|out of (extra )?usage|rate limit)/i.test(text)) return null
  const t = text.match(/resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
  if (!t) return { resetsAt: null }
  let h = t[3] ? Number(t[1]) % 12 : Number(t[1])
  if ((t[3] ?? '').toLowerCase() === 'pm') h += 12
  const d = new Date(now)
  d.setHours(h, Number(t[2] ?? 0), 0, 0)
  if (d.getTime() <= now) d.setDate(d.getDate() + 1)
  return { resetsAt: d.getTime() }
}

export function parseClaudeLine(raw: any): ClaudeStreamEvent[] {
  if (!raw || typeof raw !== 'object') return []
  const parent = raw.parent_tool_use_id ?? null
  switch (raw.type) {
    case 'system':
      if (raw.subtype === 'init')
        return [
          {
            type: 'init',
            sessionId: raw.session_id,
            model: raw.model,
            tools: raw.tools ?? [],
            mcpServers: raw.mcp_servers ?? [],
            permissionMode: raw.permissionMode
          }
        ]
      return [{ type: 'other', raw }]
    case 'stream_event': {
      const ev = raw.event
      if (ev?.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta') return [{ type: 'text_delta', text: ev.delta.text, parentToolUseId: parent }]
        if (ev.delta?.type === 'thinking_delta') return [{ type: 'thinking_delta', text: ev.delta.thinking ?? '' }]
      }
      return []
    }
    case 'assistant': {
      const out: ClaudeStreamEvent[] = []
      for (const block of raw.message?.content ?? []) {
        if (block.type === 'text') out.push({ type: 'assistant_text', text: block.text, parentToolUseId: parent })
        else if (block.type === 'tool_use') out.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input, parentToolUseId: parent })
      }
      const u = raw.message?.usage
      if (u && raw.message.id) out.push({ type: 'spend', id: raw.message.id, usage: { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0 }, own: !parent, model: raw.message.model ?? null })
      return out
    }
    case 'user': {
      const out: ClaudeStreamEvent[] = []
      const content = raw.message?.content
      if (Array.isArray(content))
        for (const block of content) {
          if (block.type === 'tool_result') {
            const text = Array.isArray(block.content)
              ? block.content.map((c: any) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n')
              : String(block.content ?? '')
            out.push({ type: 'tool_result', toolUseId: block.tool_use_id, content: text, isError: !!block.is_error })
          }
        }
      return out
    }
    case 'rate_limit_event': {
      const info = raw.rate_limit_info ?? {}
      const toMs = (v: any) => (typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : null)
      const uw = info.unifiedWindows
      const overage: ClaudeStreamEvent[] = 'overageStatus' in info || 'isUsingOverage' in info ? [{ type: 'overage', status: info.overageStatus ?? null, reason: info.overageDisabledReason ?? null, using: !!info.isUsingOverage }] : []
      if (uw && typeof uw === 'object' && Object.keys(uw).length) {
        return [...overage, ...Object.entries<any>(uw).map(([k, w]) => ({
          type: 'rate_limit' as const,
          status: String(w?.status ?? info.status ?? 'unknown'),
          resetsAt: toMs(w?.resetsAt),
          limitType: k,
          utilization: typeof w?.utilization === 'number' ? w.utilization : null
        }))]
      }
      return [
        ...overage,
        {
          type: 'rate_limit',
          status: String(info.status ?? 'unknown'),
          resetsAt: info.resetsAt ? (info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt) : null,
          limitType: info.rateLimitType ?? null,
          utilization: typeof info.utilization === 'number' ? info.utilization : null
        }
      ]
    }
    case 'result': {
      const u = raw.usage ?? {}
      const text = typeof raw.result === 'string' ? raw.result : ''
      const errors = Array.isArray(raw.errors) ? raw.errors.join('\n') : ''
      return [
        {
          type: 'result',
          ok: raw.subtype === 'success' && !raw.is_error,
          subtype: raw.subtype,
          text: text || errors,
          sessionId: raw.session_id,
          usage: {
            inputTokens: u.input_tokens ?? 0,
            outputTokens: u.output_tokens ?? 0,
            cacheReadTokens: u.cache_read_input_tokens ?? 0,
            cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
            ...(u.cache_creation?.ephemeral_1h_input_tokens ? { cacheWriteLongTokens: u.cache_creation.ephemeral_1h_input_tokens } : {})
          },
          windows: Object.fromEntries(Object.entries(raw.modelUsage ?? {}).flatMap(([m, v]: [string, any]) => typeof v?.contextWindow === 'number' ? [[m, v.contextWindow]] : [])),
          costUsd: typeof raw.total_cost_usd === 'number' ? raw.total_cost_usd : null,
          structured: raw.structured_output ?? null,
          limitReached: raw.is_error ? detectLimitMessage(text || errors) : null,
          numTurns: raw.num_turns ?? 0,
          durationMs: raw.duration_ms ?? 0
        }
      ]
    }
    default:
      return [{ type: 'other', raw }]
  }
}

export interface ClaudeServer { name: string; status: string; config?: { url?: string }; tools?: { name: string }[] }

export class ClaudeProcess extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams
  private stderr = ''
  sessionId: string | null = null
  exited = false
  busy = false

  constructor(public options: ClaudeRunOptions) {
    super()
    const args = buildClaudeArgs(options)
    this.proc = spawn(options.bin, args, { cwd: options.cwd, env: cleanEnv(process.env, { PWD: options.cwd }), stdio: ['pipe', 'pipe', 'pipe'] })
    const reader = new LineReader(this.proc.stdout)
    reader.on('line', (line: string) => {
      let raw: any
      try {
        raw = JSON.parse(line)
      } catch {
        this.emit('stdout_text', line)
        return
      }
      this.emit('raw', raw)
      for (const ev of parseClaudeLine(raw)) {
        if (ev.type === 'init') this.sessionId = ev.sessionId
        if (ev.type === 'result') {
          this.sessionId = ev.sessionId ?? this.sessionId
          this.busy = false
        }
        this.emit('event', ev)
      }
    })
    this.proc.stderr.setEncoding('utf8')
    this.proc.stderr.on('data', (d: string) => {
      this.stderr = (this.stderr + d).slice(-8000)
    })
    this.proc.stdin.on('error', (err) => { this.stderr = err.message })
    this.proc.on('close', (code, signal) => {
      this.exited = true
      this.busy = false
      this.emit('exit', code, signal, this.stderr)
    })
    this.proc.on('error', (err) => {
      this.exited = true
      this.stderr = err.message
    })
  }

  get pid(): number | undefined {
    return this.proc.pid
  }

  get stderrText(): string {
    return this.stderr
  }

  send(text: string, images: { mediaType: string; base64: string }[] = [], uuid?: string): void {
    if (this.exited) throw new Error('claude process has exited')
    this.busy = true
    const content: any[] = [{ type: 'text', text }]
    for (const img of images) content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } })
    this.proc.stdin.write(JSON.stringify({ type: 'user', ...(uuid ? { uuid } : {}), message: { role: 'user', content } }) + '\n')
  }

  /** Asks Claude which apps it can really use right now. Costs nothing: no message is sent. */
  private servers(timeout: number): Promise<ClaudeServer[] | null> {
    if (this.exited) return Promise.resolve(null)
    const id = randomUUID()
    return new Promise((resolve) => {
      const done = (list: ClaudeServer[] | null) => { clearTimeout(timer); this.off('raw', onRaw); this.off('exit', onExit); resolve(list) }
      const onRaw = (raw: any) => {
        if (raw?.type !== 'control_response' || raw.response?.request_id !== id) return
        const list = raw.response.response?.mcpServers
        done(Array.isArray(list) ? list : null)
      }
      const onExit = () => done(null)
      const timer = setTimeout(() => done(null), timeout)
      this.on('raw', onRaw)
      this.on('exit', onExit)
      this.proc.stdin.write(JSON.stringify({ type: 'control_request', request_id: id, request: { subtype: 'mcp_status' } }) + '\n')
    })
  }

  /** Apps connect after Claude starts, so a message sent at once can't use them. Waits until they are ready, or for as long as given. Null when Claude can't say. */
  async waitForServers(ready: (list: ClaudeServer[], waited: number) => boolean, timeout: number): Promise<ClaudeServer[] | null> {
    const start = Date.now()
    let last: ClaudeServer[] | null = null
    for (;;) {
      const left = timeout - (Date.now() - start)
      if (left <= 0) return last
      const list = await this.servers(left)
      if (!list) return last
      last = list
      if (ready(list, Date.now() - start)) return list
      await new Promise((r) => setTimeout(r, 200))
    }
  }

  interrupt(): void {
    if (!this.exited) this.proc.kill('SIGINT')
  }

  forceKill(): void {
    if (!this.exited) this.proc.kill('SIGKILL')
  }

  endInput(): void {
    this.proc.stdin.end()
  }

  kill(): void {
    if (!this.exited) this.proc.kill('SIGTERM')
  }

  waitForResult(): Promise<Extract<ClaudeStreamEvent, { type: 'result' }>> {
    return new Promise((resolve, reject) => {
      const onEvent = (ev: ClaudeStreamEvent) => {
        if (ev.type === 'result') {
          cleanup()
          resolve(ev)
        }
      }
      const onExit = (code: number | null, _sig: unknown, stderr: string) => {
        cleanup()
        reject(new Error(`claude exited (${code}) before a result: ${stderr.slice(-1500)}`))
      }
      const cleanup = () => {
        this.off('event', onEvent)
        this.off('exit', onExit)
      }
      this.on('event', onEvent)
      this.on('exit', onExit)
    })
  }
}

export const CLAUDE_MODELS = [
  { id: 'haiku', label: 'Haiku 5.5', tier: 'light' as const },
  { id: 'sonnet', label: 'Sonnet 5.5', tier: 'mid' as const },
  { id: 'opus', label: 'Opus 5.5', tier: 'heavy' as const }
]
