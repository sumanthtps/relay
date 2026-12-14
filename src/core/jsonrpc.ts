import { EventEmitter } from 'node:events'
import type { Readable, Writable } from 'node:stream'

export type JsonRpcId = number | string

export interface JsonRpcMessage {
  id?: JsonRpcId
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export class JsonRpcError extends Error {
  constructor(
    public code: number,
    message: string,
    public data?: unknown
  ) {
    super(message)
  }
}

export type RequestHandler = (method: string, params: unknown) => Promise<unknown>

export class LineReader extends EventEmitter {
  private buffer = ''
  constructor(stream: Readable) {
    super()
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string) => this.push(chunk))
    stream.on('end', () => {
      if (this.buffer.trim()) this.emit('line', this.buffer)
      this.buffer = ''
      this.emit('end')
    })
  }
  push(chunk: string): void {
    this.buffer += chunk
    let idx: number
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '')
      this.buffer = this.buffer.slice(idx + 1)
      if (line.trim()) this.emit('line', line)
    }
  }
}

export class JsonRpcConnection extends EventEmitter {
  private nextId = 1
  private pending = new Map<JsonRpcId, { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string; timer?: NodeJS.Timeout }>()
  private closed = false
  requestHandler: RequestHandler | null = null

  constructor(
    input: Readable,
    private output: Writable,
    private options: { defaultTimeoutMs?: number } = {}
  ) {
    super()
    const reader = new LineReader(input)
    reader.on('line', (line: string) => this.onLine(line))
    reader.on('end', () => this.close(new Error('connection closed')))
  }

  private onLine(line: string): void {
    let msg: JsonRpcMessage
    try {
      msg = JSON.parse(line)
    } catch {
      this.emit('garbage', line)
      return
    }
    if (msg.method !== undefined && msg.id !== undefined) {
      void this.handleRequest(msg)
    } else if (msg.method !== undefined) {
      this.emit('notification', msg.method, msg.params)
    } else if (msg.id !== undefined) {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (p.timer) clearTimeout(p.timer)
      if (msg.error) p.reject(new JsonRpcError(msg.error.code, `${p.method}: ${msg.error.message}`, msg.error.data))
      else p.resolve(msg.result)
    }
  }

  private async handleRequest(msg: JsonRpcMessage): Promise<void> {
    const id = msg.id as JsonRpcId
    if (!this.requestHandler) {
      this.write({ id, error: { code: -32601, message: `no handler for ${msg.method}` } })
      return
    }
    try {
      const result = await this.requestHandler(msg.method as string, msg.params)
      this.write({ id, result })
    } catch (e) {
      const err = e as Error
      this.write({ id, error: { code: err instanceof JsonRpcError ? err.code : -32000, message: err.message } })
    }
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs = this.options.defaultTimeoutMs ?? 60000): Promise<T> {
    if (this.closed) return Promise.reject(new Error(`connection closed before ${method}`))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const entry: { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string; timer?: NodeJS.Timeout } = {
        resolve: resolve as (v: unknown) => void,
        reject,
        method
      }
      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`${method} timed out after ${timeoutMs} ms`))
        }, timeoutMs)
      }
      this.pending.set(id, entry)
      this.write({ id, method, params: params ?? {} })
    })
  }

  notify(method: string, params?: unknown): void {
    this.write(params === undefined ? { method } : { method, params })
  }

  private write(msg: JsonRpcMessage): void {
    if (this.closed) return
    this.output.write(JSON.stringify(msg) + '\n')
  }

  close(reason = new Error('closed')): void {
    if (this.closed) return
    this.closed = true
    for (const [, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer)
      p.reject(reason)
    }
    this.pending.clear()
    this.emit('close', reason)
  }

  get isClosed(): boolean {
    return this.closed
  }
}
