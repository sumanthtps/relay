import { describe, expect, it } from 'vitest'
import { stepsLine } from '../src/shared/stepsLine'

const call = (tool: string, input: object = {}) => ({ kind: 'tool_call' as const, payload: { tool, input } })

describe('the one line for what a reply did', () => {
  it('counts what was done, in plain words', () => {
    expect(stepsLine([call('Read'), call('Read'), call('Bash', { command: 'npm test' })], 8, 0)).toBe('Read 2 files and ran 1 command, 8 seconds')
    expect(stepsLine([call('Grep'), call('WebFetch')], 1, 0)).toBe('Searched once and looked at 1 web page, 1 second')
  })
  it('reads Codex commands for what they do', () => {
    expect(stepsLine([call('Bash', { command: "/bin/zsh -lc 'cat a.txt'" }), call('Bash', { command: "/bin/zsh -lc 'rg total'" })], 0, 0)).toBe('Read 1 file and searched once')
  })
  it('counts a file changed twice once, and names failures', () => {
    expect(stepsLine([call('Edit', { file_path: 'a' }), call('Edit', { file_path: 'a' })], 75, 1)).toBe('Changed 1 file, 1m 15s · 1 failed')
  })
  it('falls back to steps', () => {
    expect(stepsLine([call('mcp__linear__search')], 2, 0)).toBe('Took 1 step, 2 seconds')
    expect(stepsLine([], 0, 1)).toBe('Took 0 steps · 1 failed')
  })
})
