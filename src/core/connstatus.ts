import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cleanEnv } from './env'

const run = promisify(execFile)

export type ConnState = 'connected' | 'needs_auth' | 'failed' | 'missing'

export interface ClaudeServer {
  name: string
  target: string
  state: ConnState
  account: boolean
}

export interface CodexServer {
  name: string
  target: string
  enabled: boolean
  auth: string
}

export interface ConnectorRow {
  id: string
  label: string
  claude: { state: ConnState; name: string | null; account: boolean }
  codex: { state: ConnState; name: string | null }
  action: 'none' | 'account' | 'add' | 'codex_login'
  removable: boolean
  tip: string
}

interface Known {
  id: string
  label: string
  account: string | null
  local?: { url?: string; command?: string[] }
}

export const KNOWN: Known[] = [
  { id: 'google-drive', label: 'Google Drive', account: 'Google Drive' },
  { id: 'gmail', label: 'Gmail', account: 'Gmail' },
  { id: 'google-calendar', label: 'Google Calendar', account: 'Google Calendar' },
  { id: 'google-docs', label: 'Google Docs', account: 'Google Docs' },
  { id: 'google-sheets', label: 'Google Sheets', account: 'Google Sheets' },
  { id: 'notion', label: 'Notion', account: 'Notion', local: { url: 'https://mcp.notion.com/mcp' } },
  { id: 'slack', label: 'Slack', account: 'Slack', local: { url: 'https://mcp.slack.com/mcp' } },
  { id: 'linear', label: 'Linear', account: 'Linear', local: { url: 'https://mcp.linear.app/mcp' } },
  { id: 'github', label: 'GitHub', account: null, local: { url: 'https://api.githubcopilot.com/mcp/' } },
  { id: 'figma', label: 'Figma', account: null, local: { url: 'https://mcp.figma.com/mcp' } },
  { id: 'atlassian', label: 'Atlassian', account: null, local: { url: 'https://mcp.atlassian.com/v2/mcp' } },
  { id: 'vercel', label: 'Vercel', account: null, local: { url: 'https://mcp.vercel.com' } },
  { id: 'chrome', label: 'Chrome', account: null, local: { command: ['npx', '-y', 'chrome-devtools-mcp@latest'] } }
]

export function parseClaudeList(out: string): ClaudeServer[] {
  const rows: ClaudeServer[] = []
  for (const line of out.split('\n')) {
    const m = /^(.+?): (.+?) - (✔|!|✗|✘|-)\s*(.*)$/.exec(line.trim())
    if (!m) continue
    const name = m[1]!.trim()
    const target = m[2]!.replace(/\s*\((HTTP|SSE|stdio)\)$/i, '').trim()
    const state: ConnState = m[3] === '✔' || (m[3] === '-' && /not checked/i.test(m[4] ?? '')) ? 'connected' : /auth/i.test(m[4] ?? '') ? 'needs_auth' : 'failed'
    rows.push({ name, target, state, account: name.startsWith('claude.ai ') })
  }
  return rows
}

export function parseCodexList(json: string): CodexServer[] {
  try {
    const arr = JSON.parse(json) as any[]
    return arr.map((x) => ({
      name: String(x.name),
      target: x.transport?.url ?? [x.transport?.command, ...(x.transport?.args ?? [])].filter(Boolean).join(' '),
      enabled: !!x.enabled,
      auth: String(x.auth_status ?? 'unsupported')
    }))
  } catch {
    return []
  }
}

function codexState(s: CodexServer | undefined): ConnState {
  if (!s || !s.enabled) return 'missing'
  if (s.auth === 'not_logged_in') return 'needs_auth'
  return 'connected'
}

const norm = (s: string) => s.toLowerCase().replace(/^claude\.ai\s+/, '').replace(/[^a-z0-9]/g, '')

export function buildRows(claude: ClaudeServer[], codex: CodexServer[]): ConnectorRow[] {
  const used = new Set<string>()
  const usedCodex = new Set<string>()
  const rows: ConnectorRow[] = []
  for (const k of KNOWN) {
    const acct = k.account ? claude.find((c) => c.account && norm(c.name) === norm(k.account!)) : undefined
    const local = claude.find((c) => !c.account && (norm(c.name) === norm(k.id) || norm(c.name) === norm(k.label) || (k.local?.url && c.target === k.local.url)))
    const cx = codex.find((c) => norm(c.name) === norm(k.id) || norm(c.name) === norm(k.label) || (k.local?.url && c.target === k.local.url))
    for (const x of [acct, local]) if (x) used.add(x.name)
    if (cx) usedCodex.add(cx.name)
    const best = acct?.state === 'connected' ? acct : local?.state === 'connected' ? local : acct ?? local
    const claudeState: ConnState = best?.state ?? 'missing'
    const cxState = codexState(cx)
    let action: ConnectorRow['action'] = 'none'
    if (!k.account && cxState === 'needs_auth') action = 'codex_login'
    else if (claudeState !== 'connected' && (!cx || k.account)) action = k.account ? 'account' : k.local ? 'add' : 'none'
    else if (cx && cxState === 'needs_auth' && !k.id.startsWith('google') && k.id !== 'gmail') action = 'codex_login'
    const via = best?.account ? 'your Claude account' : 'Claude Code'
    const tip = claudeState === 'connected'
      ? `Connected through ${via}.${cxState === 'connected' ? ' Also in Codex.' : ' Tasks that use it run on Claude Code.'}`
      : k.account
        ? 'Connect it once in your Claude account settings. Claude Code picks it up, and Thunder routes tasks that need it to Claude Code.'
        : k.local?.command
          ? `Adds ${k.local.command.join(' ')} to Claude Code and Codex.`
          : `Adds ${k.local?.url ?? ''} to Claude Code and Codex. Sign in when first used.`
    rows.push({
      id: k.id,
      label: k.label,
      claude: { state: claudeState, name: best?.name ?? null, account: !!best?.account },
      codex: { state: cxState, name: cx?.name ?? null },
      action,
      removable: !!local || !!cx,
      tip
    })
  }
  for (const c of claude) {
    if (used.has(c.name)) continue
    const cx = codex.find((x) => norm(x.name) === norm(c.name))
    if (cx) usedCodex.add(cx.name)
    rows.push({ id: c.name, label: c.name.replace(/^claude\.ai /, ''), claude: { state: c.state, name: c.name, account: c.account }, codex: { state: codexState(cx), name: cx?.name ?? null }, action: c.state === 'connected' ? 'none' : c.account ? 'account' : 'none', removable: !c.account, tip: c.account ? 'From your Claude account.' : c.target })
  }
  for (const x of codex) {
    if (usedCodex.has(x.name) || !x.enabled || /^(codex_app|computer-use|cua_repl|event-stream|node_repl)$/.test(x.name)) continue
    rows.push({ id: x.name, label: x.name, claude: { state: 'missing', name: null, account: false }, codex: { state: codexState(x), name: x.name }, action: codexState(x) === 'needs_auth' ? 'codex_login' : 'none', removable: true, tip: x.target })
  }
  return rows
}

export async function readClaudeList(bin: string | null, cwd: string): Promise<ClaudeServer[]> {
  if (!bin) return []
  try {
    const { stdout } = await run(bin, ['mcp', 'list'], { env: cleanEnv(), cwd, timeout: 60000, maxBuffer: 4e6 })
    return parseClaudeList(stdout)
  } catch (e) {
    return parseClaudeList(String((e as any)?.stdout ?? ''))
  }
}

export async function readCodexList(bin: string | null): Promise<CodexServer[]> {
  if (!bin) return []
  try {
    const { stdout } = await run(bin, ['mcp', 'list', '--json'], { env: cleanEnv(), timeout: 30000, maxBuffer: 4e6 })
    return parseCodexList(stdout)
  } catch {
    return []
  }
}

export async function codexLogin(bin: string, name: string): Promise<void> {
  await run(bin, ['mcp', 'login', name], { env: cleanEnv(), timeout: 300000 })
}
