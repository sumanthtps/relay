import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listClaudeSessions, encodeClaudeProjectDir, firstUserText } from '../src/core/history'

describe('history import', () => {
  it('encodes project dirs like Claude Code', () => {
    expect(encodeClaudeProjectDir('/Users/a/Repos/my.app')).toBe('-Users-a-Repos-my-app')
  })
  it('lists sessions with their first real user message', () => {
    const home = mkdtempSync(join(tmpdir(), 'h-'))
    const dir = join(home, '.claude', 'projects', encodeClaudeProjectDir('/p/x'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'abc.jsonl'), [
      JSON.stringify({ type: 'summary', summary: 's' }),
      JSON.stringify({ type: 'user', isMeta: true, message: { content: 'meta' }, cwd: '/p/x' }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'Fix   the login bug' }] }, cwd: '/p/x' })
    ].join('\n'))
    writeFileSync(join(dir, 'empty.jsonl'), JSON.stringify({ type: 'summary' }))
    const s = listClaudeSessions('/p/x', home)
    expect(s).toEqual([expect.objectContaining({ engine: 'claude', nativeId: 'abc', title: 'Fix the login bug', cwd: '/p/x' })])
    expect(listClaudeSessions('/nope', home)).toEqual([])
  })
  it('skips command wrappers', () => {
    expect(firstUserText(JSON.stringify({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }) + '\n' + JSON.stringify({ type: 'user', message: { content: 'real ask' } })).title).toBe('real ask')
  })
})
