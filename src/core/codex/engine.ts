import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { JsonRpcConnection } from '../jsonrpc'
import { cleanEnv } from '../env'
import type { ThreadForkParams } from './protocol/v2/ThreadForkParams'
import type { ThreadForkResponse } from './protocol/v2/ThreadForkResponse'
import type { TurnSteerParams } from './protocol/v2/TurnSteerParams'
import type { TurnSteerResponse } from './protocol/v2/TurnSteerResponse'
import type { GetAccountResponse } from './protocol/v2/GetAccountResponse'
import type { GetAccountRateLimitsResponse } from './protocol/v2/GetAccountRateLimitsResponse'
import type { RateLimitSnapshot } from './protocol/v2/RateLimitSnapshot'
import type { Model } from './protocol/v2/Model'
import type { ModelListResponse } from './protocol/v2/ModelListResponse'
import type { ThreadStartParams } from './protocol/v2/ThreadStartParams'
import type { ThreadStartResponse } from './protocol/v2/ThreadStartResponse'
import type { ThreadResumeParams } from './protocol/v2/ThreadResumeParams'
import type { ThreadResumeResponse } from './protocol/v2/ThreadResumeResponse'
import type { TurnStartParams } from './protocol/v2/TurnStartParams'
import type { TurnStartResponse } from './protocol/v2/TurnStartResponse'
import type { LoginAccountResponse } from './protocol/v2/LoginAccountResponse'
import type { ThreadListResponse } from './protocol/v2/ThreadListResponse'
import type { LimitWindow } from '../../shared/types'

export interface CodexServerRequest {
  method: string
  params: any
}

export type CodexServerRequestHandler = (req: CodexServerRequest) => Promise<unknown>

export class CodexAppServer extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private conn: JsonRpcConnection | null = null
  private starting: Promise<void> | null = null
  private stopping = false
  private stderrTail: string[] = []
  restarts = 0
  serverRequestHandler: CodexServerRequestHandler | null = null

  constructor(
    private bin: string,
    private opts: { clientVersion?: string; autoRestart?: boolean; extraArgs?: string[] } = {}
  ) {
    super()
  }

  get running(): boolean {
    return !!this.conn && !this.conn.isClosed
  }

  get lastStderr(): string {
    return this.stderrTail.join('')
  }

  start(): Promise<void> {
    if (this.starting) return this.starting
    if (this.running) return Promise.resolve()
    this.stopping = false
    this.starting = this.doStart().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async doStart(): Promise<void> {
    const proc = spawn(this.bin, ['app-server', ...(this.opts.extraArgs ?? [])], {
      env: cleanEnv(),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.proc = proc
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (d: string) => {
      this.stderrTail.push(d)
      if (this.stderrTail.length > 50) this.stderrTail.shift()
    })
    const conn = new JsonRpcConnection(proc.stdout, proc.stdin, { defaultTimeoutMs: 120000 })
    this.conn = conn
    conn.on('notification', (method: string, params: unknown) => this.emit('notification', method, params))
    conn.requestHandler = async (method, params) => {
      if (!this.serverRequestHandler) throw new Error(`unhandled server request ${method}`)
      return this.serverRequestHandler({ method, params })
    }
    proc.on('exit', (code, signal) => {
      conn.close(new Error(`codex app-server exited (${code ?? signal})`))
      this.emit('exit', code, signal)
      if (!this.stopping && this.opts.autoRestart !== false && this.restarts < 5) {
        this.restarts++
        setTimeout(() => {
          if (!this.stopping && this.proc === proc) void this.start().catch((e) => this.emit('server-error', e))
        }, 500 * this.restarts).unref()
      }
    })
    proc.on('error', (err) => {
      conn.close(err)
      this.emit('server-error', err)
    })
    proc.stdin.on('error', (err) => conn.close(err))
    await conn.request('initialize', {
      clientInfo: { name: 'relay', title: 'Thunder', version: this.opts.clientVersion ?? '0.1.0' },
      capabilities: { experimentalApi: true, requestAttestation: false }
    })
    conn.notify('initialized')
    this.emit('ready')
  }

  async stop(): Promise<void> {
    this.stopping = true
    const proc = this.proc
    this.conn?.close()
    this.conn = null
    this.proc = null
    if (proc?.pid && proc.exitCode === null && proc.signalCode === null) {
      proc.kill('SIGTERM')
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          proc.kill('SIGKILL')
          resolve()
        }, 3000)
        proc.once('exit', () => {
          clearTimeout(t)
          resolve()
        })
      })
    }
  }

  async request<T>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    await this.start()
    return this.conn!.request<T>(method, params, timeoutMs)
  }

  readAccount(): Promise<GetAccountResponse> {
    return this.request<GetAccountResponse>('account/read', { refreshToken: false })
  }

  readRateLimits(): Promise<GetAccountRateLimitsResponse> {
    return this.request<GetAccountRateLimitsResponse>('account/rateLimits/read', {})
  }

  async listModels(): Promise<Model[]> {
    const out: Model[] = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const res: ModelListResponse = await this.request<ModelListResponse>('model/list', { cursor, limit: 100 })
      out.push(...res.data)
      cursor = res.nextCursor ?? null
      if (!cursor) break
    }
    return out
  }

  startLogin(kind: 'chatgpt' | 'chatgptDeviceCode'): Promise<LoginAccountResponse> {
    return this.request<LoginAccountResponse>('account/login/start', { type: kind })
  }

  cancelLogin(loginId: string): Promise<unknown> {
    return this.request('account/login/cancel', { loginId })
  }

  logout(): Promise<unknown> {
    return this.request('account/logout', undefined)
  }

  startThread(params: ThreadStartParams): Promise<ThreadStartResponse> {
    return this.request<ThreadStartResponse>('thread/start', params)
  }

  resumeThread(threadId: string, overrides: Omit<ThreadResumeParams, 'threadId'> = {}): Promise<ThreadResumeResponse> {
    return this.request<ThreadResumeResponse>('thread/resume', { threadId, ...overrides })
  }

  forkThread(params: ThreadForkParams): Promise<ThreadForkResponse> {
    return this.request<ThreadForkResponse>('thread/fork', params)
  }

  startTurn(params: TurnStartParams): Promise<TurnStartResponse> {
    return this.request<TurnStartResponse>('turn/start', params)
  }

  steerTurn(params: TurnSteerParams): Promise<TurnSteerResponse> {
    return this.request<TurnSteerResponse>('turn/steer', params)
  }

  interruptTurn(threadId: string, turnId: string): Promise<unknown> {
    return this.request('turn/interrupt', { threadId, turnId })
  }

  listThreads(limit = 50, cwd?: string): Promise<ThreadListResponse> {
    return this.request<ThreadListResponse>('thread/list', { limit, cwd: cwd ?? null })
  }
}

export function codexLimitWindows(snapshot: RateLimitSnapshot | null | undefined): LimitWindow[] {
  if (!snapshot) return []
  const out: LimitWindow[] = []
  const label = (mins: number | null, fallback: string): string => {
    if (!mins) return fallback
    if (mins <= 300) return `${Math.round(mins / 60)}-hour`
    if (mins >= 10000) return 'Weekly'
    return `${Math.round(mins / 60)}-hour`
  }
  if (snapshot.primary)
    out.push({
      label: label(snapshot.primary.windowDurationMins, '5-hour'),
      usedPercent: snapshot.primary.usedPercent,
      resetsAt: snapshot.primary.resetsAt ? snapshot.primary.resetsAt * 1000 : null,
      windowMins: snapshot.primary.windowDurationMins,
      exact: true
    })
  if (snapshot.secondary)
    out.push({
      label: label(snapshot.secondary.windowDurationMins, 'Weekly'),
      usedPercent: snapshot.secondary.usedPercent,
      resetsAt: snapshot.secondary.resetsAt ? snapshot.secondary.resetsAt * 1000 : null,
      windowMins: snapshot.secondary.windowDurationMins,
      exact: true
    })
  return out
}
