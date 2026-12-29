import { execFile } from 'node:child_process'
import { promisify, stripVTControlCharacters } from 'node:util'
import { cleanEnv } from './env'
import { ClaudeProcess, type ClaudeServer } from './claude/engine'
import type { AppsListResponse } from './codex/protocol/v2/AppsListResponse'
import type { ListMcpServerStatusResponse } from './codex/protocol/v2/ListMcpServerStatusResponse'
import type { EngineId } from '../shared/types'
import type { ApiInfo } from './apis'

const run = promisify(execFile)
export const CONNECTOR_ENGINES = ['claude', 'codex'] as const

export type ConnState = 'connected' | 'needs_auth' | 'failed' | 'disabled' | 'unverified' | 'missing'
export type ConnectorPreference = { engine: EngineId; model: string }

export interface ConnectorServer {
  name: string
  state: Exclude<ConnState, 'missing'>
  account: boolean
  target?: string
  label?: string
  appId?: string
  /** Found running, but not in the tool's own config, so it can't be switched by name. */
  bundled?: boolean
}

export interface ConnectorProvider {
  state: ConnState
  name: string | null
  aliases: string[]
  account: boolean
  appId?: string
  /** The MCP server in this provider's own config, when there is one to sign in to or remove. */
  server?: string
  /** Every name and app this provider knows it by, for switching it off in a turn. */
  servers?: string[]
  appIds?: string[]
  target?: string
  /** Switched off in Thunder. The sign-in stays. */
  off?: boolean
}

export interface ConnectorRow {
  id: string
  label: string
  claude: ConnectorProvider
  codex: ConnectorProvider
  preference?: ConnectorPreference
  /** A web API the person added. Thunder itself sends its requests. */
  api?: ApiInfo
}

export interface ConnectorInventory {
  rows: ConnectorRow[]
  failures: string[]
  /** When the tools were last asked. */
  at: number
}

type Discovery = { servers: ConnectorServer[]; failed: boolean }
type CodexRequest = <T>(method: string, params: unknown, timeout: number) => Promise<T>

const SERVICES = [
  { id: 'google-drive', label: 'Google Drive', aliases: ['drive', 'gdrive'], host: 'drivemcp.googleapis.com' },
  { id: 'gmail', label: 'Gmail', aliases: ['google-mail'], host: 'gmailmcp.googleapis.com' },
  { id: 'google-calendar', label: 'Google Calendar', aliases: ['calendar', 'gcal'], host: 'calendarmcp.googleapis.com' },
  { id: 'google-docs', label: 'Google Docs' },
  { id: 'google-sheets', label: 'Google Sheets' },
  { id: 'google-slides', label: 'Google Slides' },
  { id: 'notion', label: 'Notion', host: 'mcp.notion.com' },
  { id: 'slack', label: 'Slack', host: 'mcp.slack.com' },
  { id: 'linear', label: 'Linear', host: 'mcp.linear.app' },
  { id: 'github', label: 'GitHub', host: 'api.githubcopilot.com' },
  { id: 'figma', label: 'Figma', host: 'mcp.figma.com' },
  { id: 'atlassian', label: 'Atlassian', aliases: ['jira', 'confluence'], host: 'mcp.atlassian.com' },
  { id: 'vercel', label: 'Vercel', host: 'mcp.vercel.com' },
  { id: 'chrome', label: 'Chrome', aliases: ['chrome-devtools', 'claude-in-chrome'] },
  { id: 'claude-docs', label: 'Claude Docs' },
  { id: 'asana', label: 'Asana', host: 'mcp.asana.com' },
  { id: 'clickup', label: 'ClickUp', host: 'mcp.clickup.com' },
  { id: 'miro', label: 'Miro', host: 'mcp.miro.com' },
  { id: 'todoist', label: 'Todoist', host: 'ai.todoist.net' },
  { id: 'zoom', label: 'Zoom', host: 'mcp.zoom.us' },
  { id: 'cloudflare', label: 'Cloudflare', host: 'mcp.cloudflare.com' },
  { id: 'netlify', label: 'Netlify', host: 'mcp.netlify.com' },
  { id: 'posthog', label: 'PostHog', host: 'mcp.posthog.com' },
  { id: 'sentry', label: 'Sentry', host: 'mcp.sentry.dev' },
  { id: 'supabase', label: 'Supabase', host: 'mcp.supabase.com' },
  { id: 'airtable', label: 'Airtable', host: 'mcp.airtable.com' },
  { id: 'canva', label: 'Canva', host: 'mcp.canva.com' },
  { id: 'dropbox', label: 'Dropbox', host: 'mcp.dropbox.com' },
  { id: 'hubspot', label: 'HubSpot', host: 'mcp.hubspot.com' },
  { id: 'intercom', label: 'Intercom', host: 'mcp.intercom.com' },
  { id: 'stripe', label: 'Stripe', host: 'mcp.stripe.com' }
] as const satisfies readonly { id: string; label: string; aliases?: readonly string[]; host?: string }[]

const normalize = (name: string) => name.trim().toLowerCase().replace(/^claude[._ -]ai[._ -]+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const key = (name: string) => normalize(name).replaceAll('-', '')
const ignored = new Set(['codexapp', 'codexapps', 'computeruse', 'cuarepl', 'eventstream', 'noderepl', 'relay'])
const byName = new Map<string, (typeof SERVICES)[number]>()
for (const service of SERVICES) {
  for (const name of [service.id, service.label, ...('aliases' in service ? service.aliases : [])]) byName.set(key(name), service)
}
export const isKnownService = (name: string) => byName.has(key(name))
export const connectorIdentity = (name: string) => byName.get(key(name))?.id ?? normalize(name)

function serviceFor(server: ConnectorServer) {
  let host = ''
  try { if (server.target) host = new URL(server.target).hostname } catch { /* Local command. */ }
  return byName.get(key(server.label ?? server.name)) ?? byName.get(key(server.name)) ?? byName.get(key(server.appId ?? '')) ??
    SERVICES.find((s) => 'host' in s && s.host === host)
}

export function parseClaudeList(output: string): ConnectorServer[] {
  return stripVTControlCharacters(output).split(/\r?\n/).flatMap((line) => {
    const parts = /^(.+?):\s+(.+?)\s+-\s+(.*)$/.exec(line.trim())
    if (!parts) return []
    const [, name, target, status] = parts
    let state: ConnectorServer['state']
    if (/not checked|checking|unknown/i.test(status)) state = 'unverified'
    else if (/disabled|hidden/i.test(status)) state = 'disabled'
    else if (/needs auth|not authenticated|sign.?in|needs login/i.test(status)) state = 'needs_auth'
    else if (/^(?:[✔✓✅]\s*)?connected\b/i.test(status)) state = 'connected'
    else if (/failed|disconnected|[✗✘❌]/i.test(status)) state = 'failed'
    else return []
    return [{ name, target: target.replace(/\s*\((HTTP|SSE|stdio)\)$/i, ''), state, account: /^claude\.ai\s/i.test(name) }]
  })
}

function authState(auth: unknown): 'needs_auth' | 'connected' | 'unverified' {
  const value = typeof auth === 'string' ? key(auth) : ''
  if (value === 'notloggedin' || value === 'authenticationrequired') return 'needs_auth'
  return value === 'oauth' || value === 'bearertoken' ? 'connected' : 'unverified'
}

export function parseCodexList(output: string): ConnectorServer[] {
  const rows: unknown = JSON.parse(output)
  if (!Array.isArray(rows)) throw new Error('Unexpected Codex connector list')
  return rows.flatMap((row) => typeof row?.name === 'string' && typeof row.enabled === 'boolean' ? [{
    name: row.name, target: typeof row.transport?.url === 'string' ? row.transport.url : undefined,
    state: row.enabled ? authState(row.auth_status ?? row.authStatus) : 'disabled', account: false
  }] : [])
}

function serverStatus(row: ListMcpServerStatusResponse['data'][number]): ConnectorServer {
  const auth = authState(row.authStatus)
  const state = row.runtimeStatus === 'disabled' ? 'disabled'
    : auth === 'needs_auth' || row.runtimeStatus === 'authenticationRequired' ? 'needs_auth'
    : row.toolsError || row.runtimeStatus === 'failed' || row.runtimeStatus === 'cancelled' ? 'failed'
    : row.runtimeStatus === 'connected' || row.serverInfo || Object.keys(row.tools ?? {}).length ? 'connected'
    : auth
  return { name: row.name, target: row.httpOrigin ?? undefined, state, account: false }
}

const stateOrder: Record<ConnectorServer['state'], number> = { connected: 0, needs_auth: 1, unverified: 2, failed: 3, disabled: 4 }

export function buildRows(claude: ConnectorServer[], codex: ConnectorServer[]): ConnectorRow[] {
  const groups = new Map<string, { label: string; claude: ConnectorServer[]; codex: ConnectorServer[] }>()
  for (const [engine, servers] of [['claude', claude], ['codex', codex]] as const) {
    for (const server of servers) {
      if (ignored.has(key(server.name))) continue
      // An app that came inside a plugin is still that app.
      const inside = /^plugin:/i.test(server.name) ? server.name.split(':').slice(1) : []
      const service = serviceFor(server) ?? inside.map((part) => byName.get(key(part))).find(Boolean)
      const id = service?.id ?? normalize(server.label ?? server.name)
      if (!id) continue
      const group = groups.get(id) ?? { label: service?.label ?? server.label ?? inside.at(-1) ?? server.name.replace(/^claude\.ai\s+/i, ''), claude: [], codex: [] }
      group[engine].push(server)
      groups.set(id, group)
    }
  }
  const provider = (servers: ConnectorServer[]): ConnectorProvider => {
    const best = [...servers].sort((a, b) => stateOrder[a.state] - stateOrder[b.state] || Number(a.account) - Number(b.account))[0]
    const own = servers.filter((s) => !s.account && !s.bundled && !/^plugin[:_]/i.test(s.name))
    const server = own[0]?.name
    const target = servers.find((s) => s.target)?.target
    return { ...(server ? { server } : {}), ...(target ? { target } : {}), servers: servers.filter((s) => !s.appId && !s.bundled).map((s) => s.name), appIds: servers.flatMap((s) => s.appId ? [s.appId] : []), name: best?.name ?? null, state: best?.state ?? 'missing', account: !!best?.account, appId: best?.appId,
      aliases: [...new Set(servers.flatMap((s) => s.appId ? [s.name, s.appId] : [s.name]))] }
  }
  return [...groups].map(([id, g]) => ({ id, label: g.label, claude: provider(g.claude), codex: provider(g.codex) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

export function connectorIdForTool(tool: string): string | null {
  const match = /^mcp__(.+?)__(.+)$/i.exec(tool)
  if (!match) return null
  const [, server, name] = match
  if (key(server) === 'codexapps') {
    const parts = normalize(name).split('-')
    while (parts.length) {
      const service = byName.get(parts.join(''))
      if (service) return service.id
      parts.pop()
    }
    return null
  }
  if (/^plugin[:_-]/i.test(server)) {
    const service = server.split(/[:_-]/).slice(1).map((part) => byName.get(key(part))).find(Boolean)
    if (service) return service.id
  }
  return connectorIdentity(server)
}

export function connectorRoute(rows: ConnectorRow[]): { engine: EngineId; model?: string; label: string } | null {
  if (!rows.length) return null
  const label = rows.map((r) => r.label).join(', ')
  const eligible = CONNECTOR_ENGINES.filter((engine) => rows.every((row) => row[engine].state === 'connected' && (!row.preference || row.preference.engine === engine)))
  const stuck = rows.filter((row) => CONNECTOR_ENGINES.every((engine) => row[engine].state !== 'connected'))
  const signIn = stuck.filter((row) => CONNECTOR_ENGINES.some((engine) => row[engine].state === 'needs_auth'))
  if (signIn.length) throw new Error(`${signIn.map((r) => r.label).join(' and ')} need${signIn.length === 1 ? 's' : ''} you to sign in. Open Connectors in Settings and press Sign in.`)
  if (!eligible.length) throw new Error(`No single connected provider can run ${label} with the current connector settings. Refresh Connectors or use separate steps.`)
  const models = new Set(rows.flatMap((r) => r.preference ? [r.preference.model] : []))
  if (models.size > 1) throw new Error(`Use separate steps for ${label} because their connector models differ.`)
  return eligible.length === 1 ? { engine: eligible[0]!, model: [...models][0], label } : null
}

export function connectorRowsMentioned(rows: ConnectorRow[], prompt: string): ConnectorRow[] {
  const explicit = connectorRowsForTools(rows, prompt.match(/\bmcp__[\w.-]+__[\w.*-]+/gi) ?? [])
  return rows.filter((row) => {
    if (explicit.includes(row)) return true
    const aliases = SERVICES.find((service) => service.id === row.id)
    const names = [row.label, ...(aliases && 'aliases' in aliases ? aliases.aliases : [])]
      .map((name) => name.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&')).join('|')
    return new RegExp(`\\b(?:use|using|via|in|on|from|check|search|read|list|post to|send to|publish to|look up)\\s+(?:(?:the|my|our)\\s+)?(?:${names})\\b|\\b(?:${names})\\s+connector\\b`, 'i').test(prompt)
  })
}

export function connectorRowsForTools(rows: ConnectorRow[], tools: string[]): ConnectorRow[] {
  const ids = new Set(tools.map(connectorIdForTool))
  return rows.filter((row) => ids.has(row.id) || CONNECTOR_ENGINES.some((e) => row[e].aliases.some((name) => ids.has(connectorIdentity(name)))))
}

const LIVE: Record<string, ConnectorServer['state']> = { connected: 'connected', 'needs-auth': 'needs_auth', failed: 'failed', disabled: 'disabled' }
const fromAccount = (name: string) => /^claude\.ai\s/i.test(name)

export function fromClaudeStatus(list: ClaudeServer[]): ConnectorServer[] {
  return list.map((s) => ({ name: s.name, state: LIVE[s.status] ?? 'unverified', account: fromAccount(s.name), ...(s.config?.url ? { target: s.config.url } : {}) }))
}

// `claude mcp list` calls an app connected when its address answers, even if a chat would still have to sign in.
// So ask a started Claude, which is what a chat uses. No message is sent.
async function askClaude(bin: string, cwd: string): Promise<ClaudeServer[] | null> {
  const proc = new ClaudeProcess({ bin, cwd, model: 'haiku', persistSession: false, partialMessages: false })
  try {
    // Account apps join the list a moment later than the rest.
    return await proc.waitForServers((list, waited) => !list.some((s) => s.status === 'pending') && (waited > 6000 || list.some((s) => fromAccount(s.name))), 12_000)
  } finally { proc.kill() }
}

export async function readClaudeList(bin: string | null, cwd: string): Promise<Discovery> {
  if (!bin) return { servers: [], failed: false }
  const live = await askClaude(bin, cwd).catch(() => null)
  if (live) return { servers: fromClaudeStatus(live), failed: false }
  try {
    const { stdout } = await run(bin, ['mcp', 'list'], { env: cleanEnv(), cwd, timeout: 12000, maxBuffer: 4e6 })
    return { servers: parseClaudeList(stdout), failed: false }
  } catch (error) {
    return { servers: parseClaudeList(String((error as { stdout?: string }).stdout ?? '')), failed: true }
  }
}

async function pages<T>(read: (cursor: string | null, timeout: number) => Promise<{ data: T[]; nextCursor: string | null }>) {
  const data: T[] = []
  const seen = new Set<string>()
  const deadline = Date.now() + 10000
  let cursor: string | null = null
  do {
    const timeout = deadline - Date.now()
    if (timeout <= 0) throw new Error('Connector check timed out')
    const page = await read(cursor, timeout)
    data.push(...page.data)
    cursor = page.nextCursor
    if (cursor && seen.has(cursor)) throw new Error('Duplicate connector cursor')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return data
}

interface InstalledApp {
  id: string
  runtimeName: string | null
  enabled: boolean
  callable: boolean
}

async function codexApps(request: CodexRequest, refresh: boolean): Promise<Discovery> {
  const installed = (forceRefresh: boolean) => request<{ apps: InstalledApp[] }>('app/installed', { forceRefresh }, 6500)
  let stale = false
  try {
    const { apps } = await installed(refresh).catch((error) => {
      if (!refresh) throw error
      stale = true
      return installed(false)
    })
    if (!Array.isArray(apps)) throw new Error('Unexpected Codex installed apps')
    return { failed: stale, servers: apps.flatMap((app) => {
      if (!app.id || (!app.runtimeName && !app.callable)) return []
      return [{ name: app.runtimeName ?? app.id, appId: app.id, account: true,
        state: app.enabled ? app.callable ? 'connected' : 'unverified' : 'disabled' }]
    }) }
  } catch {
    const apps = await pages((cursor, timeout) => request<AppsListResponse>('app/list', { cursor, limit: 50, forceRefetch: refresh }, timeout))
    return { failed: false, servers: apps.filter((app) => app.isAccessible).map((app) => ({
      name: app.name, label: app.name, appId: app.id, account: true, state: app.isEnabled ? 'connected' : 'disabled'
    })) }
  }
}

export async function readCodexList(bin: string | null, cwd: string, request: CodexRequest | null, refresh: boolean): Promise<Discovery> {
  if (!bin) return { servers: [], failed: false }
  const [cli, runtime, apps] = await Promise.allSettled([
    run(bin, ['mcp', 'list', '--json'], { env: cleanEnv(), cwd, timeout: 10000, maxBuffer: 4e6 }).then(({ stdout }) => parseCodexList(stdout)),
    request ? pages((cursor, timeout) => request<ListMcpServerStatusResponse>('mcpServerStatus/list', { cursor, limit: 50, detail: 'toolsAndAuthOnly' }, timeout)) : Promise.resolve([]),
    request ? codexApps(request, refresh) : Promise.resolve({ servers: [], failed: false })
  ])
  const servers = new Map((cli.status === 'fulfilled' ? cli.value : []).map((s) => [s.name, s]))
  if (runtime.status === 'fulfilled') for (const row of runtime.value) {
    if (servers.get(row.name)?.state === 'disabled') continue
    const next = serverStatus(row)
    const previous = servers.get(row.name)
    if (next.state === 'unverified' && previous?.state === 'connected') next.state = previous.state
    servers.set(row.name, { ...next, target: previous?.target ?? next.target, ...(previous ? {} : { bundled: true }) })
  }
  return { servers: [...servers.values(), ...(apps.status === 'fulfilled' ? apps.value.servers : [])],
    failed: cli.status === 'rejected' || runtime.status === 'rejected' || apps.status === 'rejected' || apps.value.failed }
}
