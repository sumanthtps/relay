import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failed, guardedTurn } from '../src/core/turn-guard'
import type { TurnRequest, TurnResult } from '../src/core/workers'

function request(signal?: AbortSignal): TurnRequest {
  return {
    engine: 'claude', model: 'sonnet', effort: 'medium', cwd: '/tmp', prompt: 'test', emit: vi.fn(), signal,
    ctx: { runId: 'test', engine: 'claude', sessionId: 'chat', subtaskId: null, cwd: '/tmp', allowedTools: [], sessionAllowed: new Set(), untrustedSeen: false, direct: true, permMode: 'manual' }
  }
}
const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 }
const transient = { ...failed('ECONNRESET'), usage }
const success = { ...transient, error: null, ok: true, text: 'done' }
const awaitingInput = () => false
const stall = (req: TurnRequest) => new Promise<TurnResult>((resolve) => {
  req.signal!.addEventListener('abort', () => resolve({ ...failed('aborted'), cancelled: true, usage }))
})

describe('turn guard', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('backs off for 2s and 6s, retaining usage from all attempts', async () => {
    const run = vi.fn().mockResolvedValueOnce(transient).mockResolvedValueOnce(transient).mockResolvedValue(success)
    const turn = guardedTurn(request(), { run, awaitingInput })
    await vi.advanceTimersByTimeAsync(1999)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(6000)
    expect(run).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(await turn).toMatchObject({ ok: true, usage: { inputTokens: 30, outputTokens: 15, cacheReadTokens: 9, cacheWriteTokens: 6 } })
    expect(usage.inputTokens).toBe(10)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops immediately during retry backoff', async () => {
    const ctrl = new AbortController()
    const run = vi.fn().mockResolvedValue(transient)
    const turn = guardedTurn(request(ctrl.signal), { run, awaitingInput })
    await vi.advanceTimersByTimeAsync(100)
    ctrl.abort()
    expect(await turn).toMatchObject({ cancelled: true, usage })
    expect(run).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('pauses for approvals and allows only one stalled retry', async () => {
    let waiting = true
    const run = vi.fn(stall)
    const turn = guardedTurn(request(), { run, awaitingInput: () => waiting, stallMinutes: 2 })
    await vi.advanceTimersByTimeAsync(600_000)
    waiting = false
    await vi.advanceTimersByTimeAsync(119_999)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(120_001)
    expect(await turn).toMatchObject({ ok: false, cancelled: false, retryBlocked: true, error: expect.stringContaining('Stalled'), usage: { inputTokens: 20 } })
    expect(run).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['Edit', 'Bash', 'mcp__slack__send', 'Agent', 'unknown'])('does not replay after %s', async (tool) => {
    const run = vi.fn(async (req: TurnRequest) => {
      req.emit('tool_call', { tool })
      return transient
    })
    expect(await guardedTurn(request(), { run, awaitingInput })).toMatchObject({ retryBlocked: true, usage })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('never retries a planned connector write, even without tool events', async () => {
    const run = vi.fn().mockResolvedValue(transient)
    expect(await guardedTurn(request(), { run, awaitingInput, connectorWrite: true })).toMatchObject({ retryBlocked: true })
    expect(run).toHaveBeenCalledTimes(1)
  })
})
