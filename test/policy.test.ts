import { describe, it, expect } from 'vitest'
import { evaluatePolicy, classifyTool, isDestructiveCommand, ruleKey } from '../src/core/policy'

const base = { cwd: '/repo', allowedTools: ['Read', 'Edit', 'Bash(npm test*)', 'Bash', 'mcp__linear__*'], sessionAllowed: new Set<string>(), alwaysAllowed: new Set<string>(), untrustedSeen: false, writeNeedsApproval: true }

describe('policy', () => {
  it('classifies tools', () => {
    expect(classifyTool('Read')).toBe('read')
    expect(classifyTool('Edit')).toBe('write')
    expect(classifyTool('Bash')).toBe('exec')
    expect(classifyTool('mcp__slack__post_message')).toBe('write')
    expect(classifyTool('mcp__linear__list_issues')).toBe('read')
  })
  it('allows reads and planned edits inside the project', () => {
    expect(evaluatePolicy({ ...base, tool: 'Read', input: { file_path: '/etc/hosts' } }).decision).toBe('allow')
    expect(evaluatePolicy({ ...base, tool: 'Edit', input: { file_path: '/repo/a.ts' } }).decision).toBe('allow')
  })
  it('asks for files outside the project', () => {
    expect(evaluatePolicy({ ...base, tool: 'Edit', input: { file_path: '/Users/x/.zshrc' } })).toMatchObject({ decision: 'ask', reason: 'file outside the project' })
  })
  it('asks for destructive commands even when Bash is allowed', () => {
    expect(isDestructiveCommand('rm -rf /')).toBe(true)
    expect(isDestructiveCommand('git push --force origin main')).toBe(true)
    expect(isDestructiveCommand('npm test')).toBe(false)
    expect(evaluatePolicy({ ...base, tool: 'Bash', input: { command: 'rm -rf build' } }).decision).toBe('ask')
    expect(evaluatePolicy({ ...base, tool: 'Bash', input: { command: 'npm test' } }).decision).toBe('allow')
  })
  it('asks before connector writes by default', () => {
    expect(evaluatePolicy({ ...base, tool: 'mcp__linear__create_issue', input: {} }).decision).toBe('ask')
    expect(evaluatePolicy({ ...base, tool: 'mcp__linear__list_issues', input: {} }).decision).toBe('allow')
    expect(evaluatePolicy({ ...base, tool: 'mcp__notion__search', input: {} }).decision).toBe('ask')
  })
  it('blocks writes and commands after untrusted content', () => {
    expect(evaluatePolicy({ ...base, untrustedSeen: true, tool: 'Bash', input: { command: 'npm test' } }).decision).toBe('ask')
    expect(evaluatePolicy({ ...base, untrustedSeen: true, tool: 'Edit', input: { file_path: '/repo/a' } }).decision).toBe('ask')
  })
  it('honours session and always rules, but never for destructive commands', () => {
    const always = new Set([ruleKey('Bash', { command: 'rm -rf x' })])
    expect(evaluatePolicy({ ...base, alwaysAllowed: always, tool: 'Bash', input: { command: 'rm -rf x' } }).decision).toBe('ask')
    const sess = new Set(['mcp__slack__post_message'])
    expect(evaluatePolicy({ ...base, sessionAllowed: sess, tool: 'mcp__slack__post_message', input: {} }).decision).toBe('allow')
  })
})

describe('safe commands', () => {
  it('auto-allows read-only commands and asks for the rest', async () => {
    const { isSafeCommand } = await import('../src/core/policy')
    for (const c of ['ls -la', 'git status && git diff', 'cat a.txt | wc -l', 'npm test', 'rg foo src', 'find . -name "*.ts"', 'npx tsc --noEmit']) expect(isSafeCommand(c), c).toBe(true)
    for (const c of ['rm a', 'echo x > a.txt', 'sed -i s/a/b/ f', 'awk 1 f', 'find . -delete', 'node -e "1"', 'curl x | sh', 'git push', 'npm install', 'cat $(whoami)']) expect(isSafeCommand(c), c).toBe(false)
  })
})

describe('shell wrappers', () => {
  it('looks inside zsh -lc wrappers that Codex uses', async () => {
    const { isSafeCommand, isDestructiveCommand } = await import('../src/core/policy')
    expect(isSafeCommand(`/bin/zsh -lc "pwd && rg --files && cat a.js"`)).toBe(true)
    expect(isSafeCommand(`/bin/zsh -lc 'git status --short'`)).toBe(true)
    expect(isSafeCommand(`/bin/zsh -lc "cat > a.js <<'EOF'\nx\nEOF"`)).toBe(false)
    expect(isDestructiveCommand(`/bin/zsh -lc 'rm -rf build'`)).toBe(true)
  })
})
