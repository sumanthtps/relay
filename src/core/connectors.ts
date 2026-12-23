import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cleanEnv } from './env'
import type { ConnectorRow } from './connstatus'
import type { EngineId } from '../shared/types'

const run = promisify(execFile)
const LOGIN_TIMEOUT = 300_000

type Bins = Record<EngineId, string | null>
type Targets = Record<EngineId, boolean>
type Server = { url: string } | { command: string[] }

// Services a person can connect from Thunder. Ones without a server connect on claude.ai.
const CATALOG: { id: string; label: string; server?: Server }[] = [
  { id: 'google-drive', label: 'Google Drive' },
  { id: 'gmail', label: 'Gmail' },
  { id: 'google-calendar', label: 'Google Calendar' },
  { id: 'notion', label: 'Notion' },
  { id: 'slack', label: 'Slack' },
  { id: 'linear', label: 'Linear' },
  { id: 'github', label: 'GitHub', server: { url: 'https://api.githubcopilot.com/mcp/' } },
  { id: 'figma', label: 'Figma', server: { url: 'https://mcp.figma.com/mcp' } },
  { id: 'atlassian', label: 'Atlassian', server: { url: 'https://mcp.atlassian.com/v2/mcp' } },
  { id: 'vercel', label: 'Vercel', server: { url: 'https://mcp.vercel.com' } },
  { id: 'chrome', label: 'Chrome', server: { command: ['npx', '-y', 'chrome-devtools-mcp@latest'] } }
]

export type ConnectorAction = 'account' | 'add' | 'claude_login' | 'codex_login'
export interface ConnectorSetup {
  id: string
  label: string
  action: ConnectorAction | null
  removable: boolean
  tip: string
}

const accountTip = 'Connect it once in your Claude account. Claude Code picks it up.'

function actionFor(row: ConnectorRow): ConnectorAction | null {
  const known = CATALOG.find((c) => c.id === row.id)
  const { claude, codex } = row
  if (claude.state === 'needs_auth') return claude.account ? 'account' : 'claude_login'
  if (codex.state === 'needs_auth' && !codex.account) return 'codex_login'
  if (known && !known.server && (claude.state === 'missing' || claude.state === 'failed')) return 'account'
  return null
}

/** What can be done with each connector found, then the known services that aren't set up anywhere. */
export function connectorSetup(rows: ConnectorRow[]): { found: ConnectorSetup[]; available: ConnectorSetup[] } {
  const found = rows.map((row) => {
    const action = actionFor(row)
    return { id: row.id, label: row.label, action, removable: !!(row.claude.server || row.codex.server),
      tip: action === 'account' ? accountTip : action ? `Sign in to ${row.label} for ${action === 'claude_login' ? 'Claude Code' : 'Codex'}.` : '' }
  })
  const available = CATALOG.filter((c) => !rows.some((row) => row.id === c.id)).map((c) => ({
    id: c.id, label: c.label, action: c.server ? 'add' as const : 'account' as const, removable: false,
    tip: !c.server ? accountTip : `Adds ${'url' in c.server ? c.server.url : c.server.command.join(' ')} to Claude Code and Codex.`
  }))
  return { found, available }
}

const failure = (error: unknown) => String((error as { stderr?: string }).stderr || (error as Error).message).trim().slice(0, 300)

export async function addServer(bins: Bins, name: string, server: Server, targets: Targets): Promise<Record<EngineId, string | null>> {
  const add = async (engine: EngineId, args: string[]) => {
    if (!targets[engine] || !bins[engine]) return null
    return run(bins[engine], args, { env: cleanEnv(), timeout: 30000 }).then(() => 'added', (e) => 'failed: ' + failure(e))
  }
  const json = 'url' in server ? { type: 'http', url: server.url } : { type: 'stdio', command: server.command[0], args: server.command.slice(1) }
  const [claude, codex] = await Promise.all([
    add('claude', ['mcp', 'add-json', '--scope', 'user', name, JSON.stringify(json)]),
    add('codex', ['mcp', 'add', name, ...('url' in server ? ['--url', server.url] : ['--', ...server.command])])
  ])
  return { claude, codex }
}

export function addCustomServer(bins: Bins, name: string, url: string, targets: Targets) {
  let endpoint: URL | null = null
  try { endpoint = new URL(url) } catch { /* Reported below. */ }
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name) || endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('Enter a server name without spaces and an HTTPS URL without credentials.')
  }
  if (!targets.claude && !targets.codex) throw new Error('Choose a provider.')
  return addServer(bins, name, { url }, targets)
}

/** Runs the row's action. Returns 'account' when the person has to finish on claude.ai. */
export async function connect(bins: Bins, rows: ConnectorRow[], id: string): Promise<'account' | 'done'> {
  const { found, available } = connectorSetup(rows)
  const item = [...found, ...available].find((x) => x.id === id)
  if (!item?.action) throw new Error('This connector has nothing to connect. Refresh the list.')
  if (item.action === 'account') return 'account'
  if (item.action === 'add') {
    const result = await addServer(bins, id, CATALOG.find((c) => c.id === id)!.server!, { claude: true, codex: true })
    const outcomes = Object.values(result).filter((r) => r !== null)
    if (!outcomes.includes('added')) throw new Error(outcomes[0] ?? 'Install Claude Code or Codex first.')
    return 'done'
  }
  const engine: EngineId = item.action === 'claude_login' ? 'claude' : 'codex'
  const server = rows.find((row) => row.id === id)![engine].server
  if (!bins[engine] || !server) throw new Error('Refresh the list and try again.')
  await run(bins[engine], ['mcp', 'login', server], { env: cleanEnv(), timeout: LOGIN_TIMEOUT }).catch((e) => { throw new Error(`Sign-in didn’t finish. ${failure(e)}`) })
  return 'done'
}

export async function removeServers(bins: Bins, row: ConnectorRow): Promise<void> {
  const failures: string[] = []
  for (const [engine, args] of [['claude', ['mcp', 'remove', '--scope', 'user']], ['codex', ['mcp', 'remove']]] as const) {
    const server = row[engine].server
    if (!server || !bins[engine]) continue
    await run(bins[engine], [...args, server], { env: cleanEnv(), timeout: 30000 }).catch((e) => failures.push(failure(e)))
  }
  if (failures.length) throw new Error(failures.join(' '))
}
