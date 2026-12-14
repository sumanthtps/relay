import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { parse as parseToml } from 'smol-toml'
import { cleanEnv } from './env'
import type { Tier } from '../shared/types'

const run = promisify(execFile)

export interface ConnectorEntry {
  name: string
  transport: 'http' | 'stdio' | 'sse'
  target: string
  inClaude: boolean
  inCodex: boolean
  scope: string
}

export interface CatalogConnector {
  id: string
  label: string
  transport: 'http' | 'stdio'
  url?: string
  command?: string[]
  claude: string
  codex: string
  tier: Tier
  needsSetup: string | null
}

export const PRIORITY_CONNECTORS: CatalogConnector[] = [
  { id: 'github', label: 'GitHub', transport: 'http', url: 'https://api.githubcopilot.com/mcp/', claude: 'Remote MCP', codex: 'Remote MCP', tier: 'light', needsSetup: null },
  { id: 'slack', label: 'Slack', transport: 'http', url: 'https://mcp.slack.com/mcp', claude: 'Remote MCP', codex: 'Remote MCP', tier: 'light', needsSetup: null },
  { id: 'linear', label: 'Linear', transport: 'http', url: 'https://mcp.linear.app/mcp', claude: 'Remote MCP', codex: 'Remote MCP', tier: 'light', needsSetup: null },
  { id: 'notion', label: 'Notion', transport: 'http', url: 'https://mcp.notion.com/mcp', claude: 'Remote MCP', codex: 'Remote MCP', tier: 'light', needsSetup: null },
  {
    id: 'gmail',
    label: 'Gmail',
    transport: 'http',
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    claude: 'Remote MCP',
    codex: 'Remote MCP',
    tier: 'light',
    needsSetup: 'Needs the Gmail MCP API turned on in a Google Cloud project and an OAuth client.'
  },
  {
    id: 'google-drive',
    label: 'Google Drive',
    transport: 'http',
    url: 'https://drivemcp.googleapis.com/mcp/v1',
    claude: 'Remote MCP',
    codex: 'Remote MCP',
    tier: 'light',
    needsSetup: 'Needs the Drive MCP API turned on in a Google Cloud project and an OAuth client.'
  },
  {
    id: 'google-calendar',
    label: 'Google Calendar',
    transport: 'http',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    claude: 'Remote MCP',
    codex: 'Remote MCP',
    tier: 'light',
    needsSetup: 'Needs the Calendar MCP API turned on in a Google Cloud project and an OAuth client.'
  },
  { id: 'chrome', label: 'Chrome', transport: 'stdio', command: ['npx', '-y', 'chrome-devtools-mcp@latest'], claude: 'Built in (--chrome) or DevTools MCP', codex: 'DevTools MCP', tier: 'mid', needsSetup: null }
]

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function entryFrom(name: string, cfg: any): Pick<ConnectorEntry, 'transport' | 'target'> {
  if (cfg?.url) return { transport: cfg.type === 'sse' ? 'sse' : 'http', target: String(cfg.url) }
  const cmd = [cfg?.command, ...(cfg?.args ?? [])].filter(Boolean).join(' ')
  return { transport: 'stdio', target: cmd || name }
}

export function readClaudeServers(projectPath: string | null, home = homedir()): Map<string, { cfg: any; scope: string }> {
  const out = new Map<string, { cfg: any; scope: string }>()
  const user = readJson(join(home, '.claude.json'))
  for (const [name, cfg] of Object.entries<any>(user?.mcpServers ?? {})) out.set(name, { cfg, scope: 'user' })
  if (projectPath) {
    const proj = user?.projects?.[projectPath]
    for (const [name, cfg] of Object.entries<any>(proj?.mcpServers ?? {})) out.set(name, { cfg, scope: 'local' })
    const dotMcp = readJson(join(projectPath, '.mcp.json'))
    for (const [name, cfg] of Object.entries<any>(dotMcp?.mcpServers ?? {})) out.set(name, { cfg, scope: 'project' })
  }
  return out
}

export function readCodexServers(home = homedir()): Map<string, any> {
  const out = new Map<string, any>()
  const path = join(home, '.codex', 'config.toml')
  if (!existsSync(path)) return out
  try {
    const toml = parseToml(readFileSync(path, 'utf8')) as any
    for (const [name, cfg] of Object.entries<any>(toml?.mcp_servers ?? {})) out.set(name, cfg)
  } catch {
    void 0
  }
  return out
}

export function readConnectors(projectPath: string | null, home = homedir()): ConnectorEntry[] {
  const claude = readClaudeServers(projectPath, home)
  const codex = readCodexServers(home)
  const names = new Set([...claude.keys(), ...codex.keys()])
  return [...names].sort().map((name) => {
    const c = claude.get(name)
    const x = codex.get(name)
    const base = entryFrom(name, c?.cfg ?? x)
    return { name, ...base, inClaude: !!c, inCodex: !!x, scope: c?.scope ?? 'user' }
  })
}

export async function addConnector(
  bins: { claude: string | null; codex: string | null },
  c: { name: string; url?: string; command?: string[] },
  targets: { claude: boolean; codex: boolean }
): Promise<{ claude: string | null; codex: string | null }> {
  const result: { claude: string | null; codex: string | null } = { claude: null, codex: null }
  if (targets.claude && bins.claude) {
    try {
      const json = c.url ? { type: 'http', url: c.url } : { type: 'stdio', command: c.command![0], args: c.command!.slice(1) }
      await run(bins.claude, ['mcp', 'add-json', '--scope', 'user', c.name, JSON.stringify(json)], { env: cleanEnv(), timeout: 30000 })
      result.claude = 'added'
    } catch (e) {
      result.claude = `failed: ${(e as any).stderr || (e as Error).message}`.slice(0, 300)
    }
  }
  if (targets.codex && bins.codex) {
    try {
      const args = c.url ? ['mcp', 'add', c.name, '--url', c.url] : ['mcp', 'add', c.name, '--', ...c.command!]
      await run(bins.codex, args, { env: cleanEnv(), timeout: 30000 })
      result.codex = 'added'
    } catch (e) {
      result.codex = `failed: ${(e as any).stderr || (e as Error).message}`.slice(0, 300)
    }
  }
  return result
}

export async function removeConnector(bins: { claude: string | null; codex: string | null }, name: string, targets: { claude: boolean; codex: boolean }): Promise<void> {
  if (targets.claude && bins.claude) await run(bins.claude, ['mcp', 'remove', '--scope', 'user', name], { env: cleanEnv(), timeout: 30000 }).catch(() => undefined)
  if (targets.codex && bins.codex) await run(bins.codex, ['mcp', 'remove', name], { env: cleanEnv(), timeout: 30000 }).catch(() => undefined)
}

export function codexLoginArgs(name: string): string[] {
  return ['mcp', 'login', name]
}
