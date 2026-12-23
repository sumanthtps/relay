import type { Usage } from '../shared/types'
import type { Emit, TurnRequest, TurnResult } from './workers'

const TRANSIENT = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|overloaded|\b(500|502|503|504|529)\b|fetch failed|network error|stream (closed|ended) unexpectedly|temporarily unavailable/i

// Only replay calls known to be reads. A shell, agent or connector may have
// completed a write even if its result never reached Relay.
const READ_ONLY = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'ToolSearch'])

export function failed(error: string): TurnResult {
  return { ok: false, text: '', structured: null, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, nativeId: null, limitReached: null, error, cancelled: false }
}

export function addUsage(a: Usage, b: Usage): void {
  a.inputTokens += b.inputTokens
  a.outputTokens += b.outputTokens
  a.cacheReadTokens += b.cacheReadTokens
  a.cacheWriteTokens += b.cacheWriteTokens
  if (b.cacheWriteLongTokens) a.cacheWriteLongTokens = (a.cacheWriteLongTokens ?? 0) + b.cacheWriteLongTokens
}

function backoff(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal?.addEventListener('abort', finish, { once: true })
  })
}

interface GuardOptions {
  run: (req: TurnRequest) => Promise<TurnResult>
  awaitingInput: () => boolean
  stallMinutes?: number
  connectorWrite?: boolean
}

export async function guardedTurn(req: TurnRequest, options: GuardOptions): Promise<TurnResult> {
  const minutes = Math.max(2, options.stallMinutes ?? 8)
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  let retriedStall = false
  for (let attempt = 0; ; attempt++) {
    if (req.signal?.aborted) return { ...failed('Stopped.'), cancelled: true, usage }
    const watchdog = new AbortController()
    const signal = req.signal ? AbortSignal.any([req.signal, watchdog.signal]) : watchdog.signal
    let last = Date.now()
    let retryBlocked = !!options.connectorWrite
    const timer = setInterval(() => {
      if (options.awaitingInput()) last = Date.now()
      if (Date.now() - last >= minutes * 60_000) watchdog.abort()
    }, 10_000)
    const emit: Emit = (kind, payload) => {
      last = Date.now()
      if (kind === 'diff' || (kind === 'tool_call' && !READ_ONLY.has(String(payload.tool)))) retryBlocked = true
      req.emit(kind, payload)
    }
    let result: TurnResult
    try {
      result = await options.run({ ...req, signal, emit })
    } catch (error) {
      result = failed((error as Error).message)
    } finally {
      clearInterval(timer)
    }
    addUsage(usage, result.usage)
    retryBlocked ||= !!result.retryBlocked
    result = { ...result, usage, retryBlocked }
    if (req.signal?.aborted) return { ...result, ok: false, cancelled: true }
    const stalled = watchdog.signal.aborted
    if (stalled) {
      result = { ...result, ok: false, cancelled: false, error: `Stalled: no output for ${minutes} minutes` }
      req.emit('error', { message: result.error })
    }
    if (result.ok || result.cancelled || result.limitReached || retryBlocked) return result
    if (!stalled && !TRANSIENT.test(result.error ?? '')) return result
    // Don't multiply exhausted transport retries by the number of model tiers.
    if (attempt >= 2 || (stalled && retriedStall)) return { ...result, retryBlocked: true }
    req.emit('status', { state: 'retry', reason: stalled ? 'stalled' : result.error?.slice(0, 120), attempt: attempt + 1 })
    if (stalled) retriedStall = true
    else await backoff(2000 * 3 ** attempt, req.signal)
    if (req.signal?.aborted) return { ...result, cancelled: true, error: 'Stopped.' }
  }
}
