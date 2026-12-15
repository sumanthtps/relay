import { describe, it, expect } from 'vitest'
import { parseClaudeLine, buildClaudeArgs, detectLimitMessage } from '../src/core/claude/engine'

describe('parseClaudeLine', () => {
  it('parses init', () => {
    const [ev] = parseClaudeLine({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-haiku', tools: ['Bash'], mcp_servers: [{ name: 'relay', status: 'connected' }] })
    expect(ev).toMatchObject({ type: 'init', sessionId: 's1', model: 'claude-haiku', tools: ['Bash'] })
  })
  it('parses partial text deltas', () => {
    const [ev] = parseClaudeLine({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'po' } } })
    expect(ev).toEqual({ type: 'text_delta', text: 'po', parentToolUseId: null })
  })
  it('parses assistant tool use and text', () => {
    const evs = parseClaudeLine({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } })
    expect(evs.map((e) => e.type)).toEqual(['assistant_text', 'tool_use'])
  })
  it('parses tool results with array content', () => {
    const [ev] = parseClaudeLine({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'a.txt' }], is_error: false }] } })
    expect(ev).toEqual({ type: 'tool_result', toolUseId: 't1', content: 'a.txt', isError: false })
  })
  it('parses success result with usage', () => {
    const [ev] = parseClaudeLine({ type: 'result', subtype: 'success', is_error: false, result: 'pong', session_id: 's1', usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 5 }, total_cost_usd: 0.01, num_turns: 1, duration_ms: 900 })
    expect(ev).toMatchObject({ type: 'result', ok: true, text: 'pong', usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 100, cacheWriteTokens: 5 }, limitReached: null })
  })
  it('detects limit reached in error results', () => {
    const [ev] = parseClaudeLine({ type: 'result', subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1797281891', session_id: 's1', usage: {} })
    expect(ev).toMatchObject({ type: 'result', ok: false, limitReached: { resetsAt: 1797281891000 } })
  })
  it('parses rate limit events', () => {
    const [ev] = parseClaudeLine({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1797281891, rateLimitType: 'five_hour', utilization: 0.85 } })
    expect(ev).toEqual({ type: 'rate_limit', status: 'allowed_warning', resetsAt: 1797281891000, limitType: 'five_hour', utilization: 0.85 })
  })
})

describe('unified windows', () => {
  it('reads exact 5-hour and weekly utilization when Claude Code sends them', () => {
    const evs = parseClaudeLine({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1797335400, rateLimitType: 'five_hour', overageStatus: 'rejected', overageDisabledReason: 'org_level_disabled', isUsingOverage: false, unifiedWindows: { five_hour: { utilization: 0.47, resetsAt: 1797335400, status: 'allowed' }, seven_day: { utilization: 0.35, resetsAt: 1797631200, status: 'allowed' } } } })
    expect(evs).toEqual([
      { type: 'overage', status: 'rejected', reason: 'org_level_disabled', using: false },
      { type: 'rate_limit', status: 'allowed', resetsAt: 1797335400000, limitType: 'five_hour', utilization: 0.47 },
      { type: 'rate_limit', status: 'allowed', resetsAt: 1797631200000, limitType: 'seven_day', utilization: 0.35 }
    ])
  })
})

describe('detectLimitMessage', () => {
  it('parses "resets 3pm"', () => {
    const now = new Date('2026-12-14T10:00:00').getTime()
    const r = detectLimitMessage("You've hit your limit · resets 3pm", now)
    expect(new Date(r!.resetsAt!).getHours()).toBe(15)
  })
  it('ignores unrelated text', () => {
    expect(detectLimitMessage('all good')).toBeNull()
  })
})

describe('buildClaudeArgs', () => {
  it('builds headless stream-json args with effort, tools and approval tool', () => {
    const args = buildClaudeArgs({ bin: 'claude', cwd: '/tmp', model: 'haiku', effort: 'low', allowedTools: ['Read', 'mcp__linear__*'], mcpConfigPath: '/tmp/m.json', strictMcpConfig: true, permissionPromptTool: 'mcp__relay__approve' })
    expect(args.slice(0, 8)).toEqual(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'haiku'])
    expect(args).toContain('--effort')
    expect(args.join(' ')).toContain('--allowedTools Read,mcp__linear__*')
    expect(args.join(' ')).toContain('--permission-prompt-tool mcp__relay__approve')
    expect(args).toContain('--strict-mcp-config')
    expect(args).not.toContain('--bare')
  })
  it('resume wins over session id', () => {
    const args = buildClaudeArgs({ bin: 'c', cwd: '/', model: 'opus', resume: 'abc', sessionId: 'def' })
    expect(args).toContain('abc')
    expect(args).not.toContain('def')
  })
})

it('recognizes the Claude Desktop five-hour reset wording', () => {
  const now = new Date(2026, 11, 15, 1, 0)
  expect(detectLimitMessage("You've hit your 5-hour limit · resets 2:20am (Asia/Calcutta)", now.getTime())?.resetsAt).toBe(new Date(2026, 11, 15, 2, 20).getTime())
})
