import { describe, expect, it } from 'vitest'
import { buildLogs } from '../src/core/logs'
import type { ChatMessage, RelayEvent } from '../src/shared/types'

const ev = (at: number, kind: RelayEvent['kind'], payload: Record<string, unknown>, subtaskId: string | null = null): RelayEvent => ({ id: `e${at}`, sessionId: 's', subtaskId, kind, at, payload })
const msg = (at: number, role: ChatMessage['role'], content: string, meta: Record<string, unknown> | null = null): ChatMessage => ({ id: `m${at}`, sessionId: 's', role, content, meta, createdAt: at })

describe('buildLogs', () => {
  it('groups direct turns by message, pairs results, decisions and approvals', () => {
    const messages = [msg(100, 'user', 'Fix the build'), msg(900, 'assistant', 'done', { kind: 'final', model: 'sonnet', engine: 'claude', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } }), msg(1000, 'user', 'Now deploy')]
    const events = [
      ev(200, 'tool_call', { id: 't1', tool: 'Bash', input: { command: 'npm test' } }),
      ev(400, 'tool_result', { id: 't1', content: '3 passed', isError: false }),
      ev(500, 'tool_call', { id: 't2', tool: 'Edit', input: { file_path: '/p/a.ts' } }),
      ev(1100, 'tool_call', { id: 't3', tool: 'Bash', input: { command: 'rm -rf dist' } }),
      ev(1150, 'approval', { id: 'a', tool: 'Bash', summary: 'Run: rm -rf dist', state: 'asked' }),
      ev(1400, 'approval', { id: 'a', tool: 'Bash', summary: 'Run: rm -rf dist', state: 'deny' }),
      ev(1500, 'error', { message: 'Codex exited' })
    ]
    const audits = [{ subtaskId: null, engine: 'claude', tool: 'Bash', sideEffect: 'exec', decision: 'allow', decidedBy: 'safe command', at: 210 }, { subtaskId: null, engine: 'claude', tool: 'Bash', sideEffect: 'exec', decision: 'deny', decidedBy: 'you', at: 1401 }]
    const g = buildLogs(messages, [], events, audits)
    expect(g.map((x) => x.title)).toEqual(['Now deploy', 'Fix the build'])
    const first = g[1]!
    expect(first.model).toBe('sonnet')
    expect(first.entries[0]).toMatchObject({ title: 'Ran a command', detail: 'npm test', result: 'ok', resultText: '3 passed', durationMs: 200, decision: 'Allowed automatically (safe command)' })
    expect(first.entries[1]).toMatchObject({ kind: 'edit', detail: '/p/a.ts' })
    const second = g[0]!
    expect(second.entries.find((e) => e.kind === 'approval')).toMatchObject({ result: 'denied', decision: 'You denied it', durationMs: 250 })
    expect(second.entries.find((e) => e.detail === 'rm -rf dist')).toMatchObject({ decision: 'Blocked (you)', result: 'denied' })
    expect(second.counts.errors).toBe(1)
  })
  it('groups plan steps with their model and status', () => {
    const plan: any = { id: 'p', sessionId: 's', version: 1, title: 'Ship it', status: 'done', rows: [{ id: 'r1', title: 'Run tests', status: 'done', assignment: { engine: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }, usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } }], planningUsage: null, withinBudget: true, autoApprove: true, createdAt: 0 }
    const g = buildLogs([], [plan], [ev(10, 'status', { state: 'running', model: 'gpt-6.2-sol' }, 'p/r1'), ev(20, 'tool_call', { id: 'x', tool: 'mcp__linear__get_issue', input: { id: 'REL-1' } }, 'p/r1')], [])
    expect(g[0]).toMatchObject({ title: 'Run tests', engine: 'codex', status: 'done' })
    expect(g[0]!.entries[1]).toMatchObject({ kind: 'connector', title: 'linear: get_issue', detail: 'REL-1' })
  })
})
