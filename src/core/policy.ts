import { realpathSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { unwrapShell } from '../shared/shell'
import type { ApprovalDecision } from '../shared/types'

export { unwrapShell }

export type SideEffect = 'read' | 'write' | 'exec' | 'unknown'

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'WebFetch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'Task', 'NotebookRead', 'ToolSearch', 'mcp__thunder__open_page', 'mcp__thunder__read_page', 'mcp__thunder__look', 'mcp__thunder__plan_tidy', 'mcp__thunder__find_skill'])
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const EXEC_TOOLS = new Set(['Bash', 'BashOutput', 'KillShell', 'PowerShell'])

const MCP_WRITE_WORDS = /(create|post|send|update|delete|remove|write|merge|comment|reply|archive|move|assign|close|edit|add|set|publish|push|upload|invite|share|label)/i
const MCP_READ_WORDS = /(get|list|search|read|fetch|find|query|view|show|describe|lookup|status)/i

export function classifyTool(tool: string): SideEffect {
  if (READ_TOOLS.has(tool)) return 'read'
  if (WRITE_TOOLS.has(tool)) return 'write'
  if (EXEC_TOOLS.has(tool)) return 'exec'
  if (tool.startsWith('mcp__')) {
    const name = tool.split('__').slice(2).join('__')
    if (MCP_WRITE_WORDS.test(name)) return 'write'
    if (MCP_READ_WORDS.test(name)) return 'read'
    return 'unknown'
  }
  return 'unknown'
}

const DESTRUCTIVE = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/i,
  /\bgit\s+push\b[^\n]*(--force|-f\b)/i,
  /\bgit\s+push\b[^\n]*\s\+\S/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bsudo\b/,
  /\bmkfs\b/,
  /\bdd\s+if=/,
  /\bchmod\s+-R\b/,
  /\bcurl\b[^|]*\|\s*(ba)?sh\b/,
  /\bdrop\s+(table|database)\b/i
]

const SAFE_CMDS = new Set(['rg', 'fd', 'ls', 'cat', 'pwd', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'which', 'echo', 'printf', 'stat', 'file', 'du', 'df', 'tree', 'sort', 'uniq', 'cut', 'diff', 'date', 'whoami', 'uname', 'env', 'true', 'basename', 'dirname', 'realpath', 'jq', 'node', 'python3', 'python'])
const SAFE_PREFIXES = [/^[\w.-]+ (--version|-v|-V|version)$/, /^git (status|diff|log|show|branch|rev-parse|ls-files|blame|remote -v)\b/, /^(npm|pnpm|yarn|bun) (test|run (test|lint|build|typecheck))\b/, /^npx (tsc|vitest|jest|eslint|prettier --check)\b/, /^(pytest|go test|cargo test|cargo check|make test)\b/, /^gh (pr (view|diff|list|checks)|issue (view|list)|repo view)\b/]

// Options that turn an otherwise read-only command into one that runs other programs or writes files.
const FIND_UNSAFE = /\s-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)\b/
const BRANCH_CHANGES = /\s(-[a-zA-Z]*[dDmMcCfu][a-zA-Z]*|--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description|track|no-track|create-reflog)\b)/
const BRANCH_LISTS = /\s(-[a-zA-Z]*l[a-zA-Z]*|--(list|contains|no-contains|merged|no-merged|points-at)\b)/

function writesOrRuns(p: string): boolean {
  const words = p.split(/\s+/)
  const first = words[0]
  const args = words.slice(1)
  if (first === 'env') return args.length > 0
  if (first === 'find') return FIND_UNSAFE.test(p)
  if (first === 'sort' || first === 'tree') return args.some((a) => /^(-[a-zA-Z]*o|--output\b)/.test(a))
  if (first === 'uniq') return args.filter((a) => !a.startsWith('-')).length > 1
  if (first === 'date') return args.some((a) => /^(-[a-zA-Z]*s|--set\b)/.test(a))
  if (first === 'git') {
    if (/\s--output\b/.test(p)) return true
    if (args[0] === 'branch') {
      if (BRANCH_CHANGES.test(p)) return true
      const positional = args.slice(1).some((a) => !a.startsWith('-'))
      return positional && !BRANCH_LISTS.test(p)
    }
  }
  if (first === 'npx' && args[0] === 'eslint') return args.includes('--fix') || args.some((a) => a.startsWith('--fix-'))
  if (first === 'npx' && args[0] === 'tsc') return !args.some((a) => a === '--noEmit' || a === '--version' || a === '-v')
  return false
}

export function isSafeCommand(cmd: string): boolean {
  const c = unwrapShell(cmd).replace(/\s*(2>&1|2?>\s*\/dev\/null)(?=$|[\s;|&)])/g, '')
  if (!c || /[>`]|\$\(|<\(/.test(c)) return false
  if (/\b(node|python3?)\b\s+(-e|-c)\b/.test(c)) return false
  // A newline or a single & starts another command, just like ; does.
  const parts = c.split(/&&|\|\||;|\||\n|&/).map((x) => x.trim()).filter(Boolean)
  return parts.every((p) => {
    if (writesOrRuns(p)) return false
    if (SAFE_PREFIXES.some((r) => r.test(p))) return true
    const first = p.split(/\s+/)[0]
    if (first === 'node' || first === 'python3' || first === 'python') return /^(node|python3?) (--version|-V)$/.test(p)
    return SAFE_CMDS.has(first)
  })
}

// rm with recursive and force given as separate or long options, e.g. rm -r -f or rm --recursive --force.
function forcedRecursiveRemove(c: string): boolean {
  return c.split(/&&|\|\||;|\||\n|&/).some((part) => {
    const words = part.trim().split(/\s+/)
    const at = words.findIndex((w) => /(^|\/)rm$/.test(w))
    if (at < 0) return false
    const opts = words.slice(at + 1).filter((w) => w.startsWith('-'))
    const recursive = opts.some((o) => o === '--recursive' || /^-[a-zA-Z]*[rR]/.test(o))
    const force = opts.some((o) => o === '--force' || /^-[a-zA-Z]*f/.test(o))
    return recursive && force
  })
}

export function isDestructiveCommand(cmd: string): boolean {
  const c = unwrapShell(cmd)
  return DESTRUCTIVE.some((r) => r.test(c) || r.test(cmd)) || forcedRecursiveRemove(c)
}

// For Dia's background tasks, where nobody watches each step. Anything not plainly harmless asks first.
export function needsCare(tool: string, input: any): boolean {
  const effect = classifyTool(tool)
  if (effect === 'exec') return !isSafeCommand(String(input?.command ?? ''))
  if (!tool.startsWith('mcp__')) return effect === 'unknown'
  return effect !== 'read' || /^(accept|approve|block|book|buy|cancel|change|disable|enable|execute|forward|grant|install|order|pay|purchase|reset|revoke|run|schedule|sign|submit|transfer|trash)(_|-|[A-Z]|$)/.test(tool.split('__').slice(2).join('__'))
}

const RISKY = [
  /\b(rm|rmdir|unlink|shred|trash|srm)\s/,
  /\bfind\b[^\n]*\s-(delete|exec|execdir)\b/,
  /\bgit\s+(push|clean|reset\s+--hard|branch\s+-[a-z]*[dD]|checkout\s+--\s|restore\s|stash\s+(drop|clear))/,
  /\b(npm|pnpm|yarn|cargo|gem|twine|poetry)\s+(publish|upload|unpublish|deprecate|push)\b/,
  /\bgh\s+(pr\s+(create|merge|close|comment|review)|issue\s+(create|close|comment|delete)|release|repo\s+(create|delete|edit)|api\b[^\n]*\s(-X|--method|-f|-F|--input)|secret|auth)/,
  /\bcurl\b[^\n]*\s(-X\s*(POST|PUT|PATCH|DELETE)|--request|-d|--data\S*|-F|--form|-T|--upload-file)\b/i,
  /\bwget\b[^\n]*--(post|method)/,
  /\b(mail|mailx|sendmail|osascript|scp|sftp|rsync|ssh|launchctl|crontab|killall|pkill|shutdown|reboot|diskutil|security|dscl)\b/,
  /\bdefaults\s+(write|delete)\b/,
  /\b(terraform|pulumi)\s+(apply|destroy|up)\b/,
  /\bkubectl\s+(delete|apply|replace|scale|drain)\b/,
  /\b(vercel|netlify|firebase|heroku|flyctl|fly|wrangler|aws|gcloud|az)\s/,
  /\b(delete\s+from|truncate\s+table|drop\s+\w+)\b/i
]

// Deleting, paying, sending, posting, changing an account, and anything else that is hard to take back.
export function isDangerous(tool: string, input: any): boolean {
  const effect = classifyTool(tool)
  if (effect === 'exec') {
    const cmd = unwrapShell(String(input?.command ?? ''))
    return isDestructiveCommand(cmd) || RISKY.some((r) => r.test(cmd))
  }
  return tool.startsWith('mcp__') && needsCare(tool, input)
}

// Commands that open, script or picture an app. Returns the app they name, if it is one of these.
export function commandReaches(command: string, names: string[]): string | undefined {
  if (!names.length || !/\b(osascript|open|automator|shortcuts|screencapture|cliclick|defaults|sqlite3)\b/i.test(command)) return
  const text = command.toLowerCase()
  return names.find((n) => text.includes(n.toLowerCase()))
}

export interface PolicyInput {
  tool: string
  input: any
  cwd: string
  roots?: string[]
  allowedTools: string[]
  sessionAllowed: Set<string>
  alwaysAllowed: Set<string>
  untrustedSeen: boolean
  writeNeedsApproval: boolean
}

export type PolicyVerdict = { decision: 'allow' | 'deny' | 'ask'; reason: string }

export function ruleKey(tool: string, input: any): string {
  if (tool === 'Bash' && typeof input?.command === 'string') {
    const first = input.command.trim().split(/\s+/).slice(0, 2).join(' ')
    return `Bash(${first})`
  }
  return tool
}

function matchesAllowed(tool: string, allowed: string[]): boolean {
  return allowed.some((pattern) => {
    if (pattern === tool) return true
    if (pattern.endsWith('*')) return tool.startsWith(pattern.slice(0, -1))
    const m = pattern.match(/^(\w+)\(/)
    return m ? m[1] === tool && pattern.endsWith('(*)') : false
  })
}

function real(p: string): string {
  let cur = p.replace(/\/+$/, '')
  const tail: string[] = []
  for (let i = 0; i < 40 && cur; i++) {
    try {
      return [realpathSync(cur), ...tail].join('/')
    } catch {
      tail.unshift(basename(cur))
      cur = dirname(cur)
    }
  }
  return p
}

export function pathInside(path: string, root: string): boolean {
  if (!path) return false
  const a = real(resolve(root, path))
  const b = real(root)
  return a === b || a.startsWith(b + '/')
}

// A relative path is always meant from the working folder.
const inProject = (file: string, p: PolicyInput): boolean => pathInside(file, p.cwd) || file.startsWith('/') && (p.roots ?? []).some((r) => pathInside(file, r))

export function evaluatePolicy(p: PolicyInput): PolicyVerdict {
  const key = ruleKey(p.tool, p.input)
  const effect = classifyTool(p.tool)
  if (effect === 'exec' && isDestructiveCommand(String(p.input?.command ?? ''))) return { decision: 'ask', reason: 'destructive command' }
  if (effect === 'write' && !p.tool.startsWith('mcp__') && !inProject(String(p.input?.file_path ?? p.input?.notebook_path ?? ''), p)) return { decision: 'ask', reason: 'file outside the project' }
  if (p.alwaysAllowed.has(key) || p.alwaysAllowed.has(p.tool)) {
    if (!(effect === 'exec' && isDestructiveCommand(String(p.input?.command ?? '')))) return { decision: 'allow', reason: 'always-allow rule' }
  }
  if (p.sessionAllowed.has(key) || p.sessionAllowed.has(p.tool)) return { decision: 'allow', reason: 'allowed for this session' }

  if (effect === 'exec') {
    const cmd = String(p.input?.command ?? '')
    if (isDestructiveCommand(cmd)) return { decision: 'ask', reason: 'destructive command' }
    if (p.untrustedSeen) return { decision: 'ask', reason: 'runs a command after reading untrusted content' }
    if (isSafeCommand(cmd)) return { decision: 'allow', reason: 'read-only command' }
    if (matchesAllowed(p.tool, p.allowedTools)) return { decision: 'allow', reason: 'in the approved plan' }
    return { decision: 'ask', reason: 'command not in the plan' }
  }
  if (effect === 'write') {
    const file = String(p.input?.file_path ?? p.input?.notebook_path ?? '')
    if (p.tool.startsWith('mcp__')) {
      if (p.writeNeedsApproval || p.untrustedSeen) return { decision: 'ask', reason: 'writes to an outside system' }
      return matchesAllowed(p.tool, p.allowedTools) ? { decision: 'allow', reason: 'write allowed by rule' } : { decision: 'ask', reason: 'write not in the plan' }
    }
    if (!inProject(file, p)) return { decision: 'ask', reason: 'file outside the project' }
    if (p.untrustedSeen) return { decision: 'ask', reason: 'edit after reading untrusted content' }
    if (matchesAllowed(p.tool, p.allowedTools)) return { decision: 'allow', reason: 'in the approved plan' }
    return { decision: 'ask', reason: 'edit not in the plan' }
  }
  if (effect === 'read') {
    if (p.tool.startsWith('mcp__') && p.allowedTools.length && !matchesAllowed(p.tool, p.allowedTools)) return { decision: 'ask', reason: 'connector not in the plan' }
    return { decision: 'allow', reason: 'read-only' }
  }
  return matchesAllowed(p.tool, p.allowedTools) ? { decision: 'allow', reason: 'in the approved plan' } : { decision: 'ask', reason: 'unknown tool' }
}

export function applyDecision(decision: ApprovalDecision, key: string, session: Set<string>, always: Set<string>): boolean {
  if (decision === 'deny') return false
  if (decision === 'allow_session') session.add(key)
  if (decision === 'always') always.add(key)
  return true
}

export function summarizeToolInput(tool: string, input: any): string {
  if (!input || typeof input !== 'object') return tool
  if (tool === 'Bash') return `Run: ${unwrapShell(String(input.command ?? '')).replace(/\s+/g, ' ').slice(0, 300)}`
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') return `${tool === 'Write' ? 'Write' : 'Edit'} ${input.file_path ?? ''}`
  if (tool === 'WebFetch') return `Fetch ${input.url ?? ''}`
  if (tool === 'mcp__thunder__bin_files') return `Move to the Bin:\n${(input.paths ?? []).slice(0, 12).join('\n')}${input.paths?.length > 12 ? `\nand ${input.paths.length - 12} more` : ''}`
  if (tool === 'mcp__thunder__attach_file') return `Give ${(input.files ?? []).join(', ')} to ${input.host}`
  if (tool === 'mcp__thunder__run_script') return `Run a script on ${input.host}:\n${String(input.script ?? '').slice(0, 2000)}`
  if (tool === 'mcp__thunder__press') return `Press “${input.label || 'an unnamed button'}” on ${input.host}${input.filled?.length ? `\n${input.filled.join('\n')}` : ''}`
  if (input.api && input.url) return `${input.method} ${input.url}${input.body ? `\n${String(input.body).slice(0, 2000)}` : ''}`
  if (tool.startsWith('mcp__')) {
    const [, server, name] = tool.split('__')
    return `${server}: ${name}`
  }
  return tool
}
