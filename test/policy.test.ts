import { describe, it, expect } from 'vitest'
import { commandReaches, evaluatePolicy, classifyTool, isDestructiveCommand, needsCare, ruleKey } from '../src/core/policy'

const base = { cwd: '/repo', allowedTools: ['Read', 'Edit', 'Bash(npm test*)', 'Bash', 'mcp__linear__*'], sessionAllowed: new Set<string>(), alwaysAllowed: new Set<string>(), untrustedSeen: false, writeNeedsApproval: true }

describe('policy', () => {
  it('classifies tools', () => {
    expect(classifyTool('Read')).toBe('read')
    expect(classifyTool('Edit')).toBe('write')
    expect(classifyTool('Bash')).toBe('exec')
    expect(classifyTool('mcp__slack__post_message')).toBe('write')
    expect(classifyTool('mcp__linear__list_issues')).toBe('read')
  })
  it('spots a command that reaches an app that is off limits', () => {
    const off = ['Mail', 'com.apple.mail']
    expect(commandReaches(`osascript -e 'tell application "Mail" to activate'`, off)).toBe('Mail')
    expect(commandReaches('/usr/bin/open -b com.apple.mail', off)).toBeTruthy()
    expect(commandReaches('open -a Notes', off)).toBeUndefined()
    expect(commandReaches('grep -r mail src', off)).toBeUndefined()
    expect(commandReaches('open -a Mail', [])).toBeUndefined()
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
  it('is careful with anything not plainly harmless in Dia’s background tasks', () => {
    for (const t of ['mcp__gmail__send_message', 'mcp__gmail__trash_message', 'mcp__shop__pay_invoice', 'mcp__calendar__elicitation', 'mcp__calendar__cancel_event_status', 'Permissions']) expect(needsCare(t, {}), t).toBe(true)
    for (const t of ['Read', 'WebSearch', 'Write', 'mcp__gmail__search_threads', 'mcp__shop__list_orders']) expect(needsCare(t, {}), t).toBe(false)
    for (const c of ['rm a.txt', 'git push', 'brew install jq', 'osascript x.scpt', 'mv a b']) expect(needsCare('Bash', { command: c }), c).toBe(true)
    expect(needsCare('Bash', { command: 'ls -la' })).toBe(false)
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

describe('commands that only look read-only', () => {
  it('asks before writing to a file whose name only starts like a harmless one', async () => {
    const { isSafeCommand } = await import('../src/core/policy')
    for (const c of ['echo data > /dev/nullfile', 'echo data >/dev/null.txt', 'echo data 2> /dev/null/../x', 'echo data > /dev/null"x"', 'echo data > /dev/null\\x', 'echo data > /dev/null$X', 'ls 2>&1file', 'ls > /dev/null > out']) expect(isSafeCommand(c), c).toBe(false)
    for (const c of ['ls > /dev/null', 'ls >/dev/null 2>&1', 'ls 2>/dev/null; pwd', 'ls 2>/dev/null|wc -l', 'ls 2>/dev/null&&pwd']) expect(isSafeCommand(c), c).toBe(true)
  })
  it('asks when a safe-looking command runs another program or writes a file', async () => {
    const { isSafeCommand } = await import('../src/core/policy')
    for (const c of [
      'env bash -c "rm x"',
      'env npm publish',
      'find . -execdir rm {} ;',
      'find . -ok rm {} ;',
      'find . -fprint /tmp/x',
      'ls\nrm a',
      'ls & rm a',
      'cat <(npm publish)',
      'git branch -D main',
      'git branch -m old new',
      'git branch topic',
      'git diff --output=/tmp/x',
      'sort -o /etc/x a',
      'uniq a /tmp/b',
      'tree -o out.txt',
      'date -s 2020-01-01',
      'npx eslint --fix .',
      'npx tsc'
    ])
      expect(isSafeCommand(c), c).toBe(false)
    for (const c of ['env', 'git log --oneline', 'git branch', 'git branch -a', 'git branch --show-current', 'git branch --contains abc123', 'sort a b', 'uniq -c a', 'tree -L 2', 'npx eslint .', 'npx tsc --noEmit -p tsconfig.json', 'ls 2>&1', 'ls > /dev/null', 'npm test 2>&1 | tail -5'])
      expect(isSafeCommand(c), c).toBe(true)
  })
  it('treats rm with separate recursive and force options and forced refspecs as destructive', () => {
    for (const c of ['rm -r -f build', 'rm -R -f build', 'rm --recursive --force build', 'ls && /bin/rm -f -r build', 'git push origin +main'])
      expect(isDestructiveCommand(c), c).toBe(true)
    for (const c of ['rm -r build', 'rm -f a.txt', 'git push origin main', 'npm run format']) expect(isDestructiveCommand(c), c).toBe(false)
  })
})
