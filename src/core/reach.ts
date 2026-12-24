import type { ConnectorRow } from './connstatus'
import type { EngineId } from '../shared/types'

export type AppRule = 'ask' | 'read'

/** What the person switched off or limited. Kept by Thunder and applied to each turn, so no tool's own settings change. */
export interface Reach {
  apps: Record<string, EngineId[]>
  skills: Record<string, EngineId[]>
  plugins: Record<string, EngineId[]>
  // Skills Claude may only run when they are typed.
  typed: string[]
  rules: Record<string, AppRule>
}

export interface TurnReach {
  claude: { settings: Record<string, unknown> | null; disallowed: string[] }
  codex: Record<string, unknown> | null
  // Some app must be asked about, even with full access.
  asks: boolean
  key: string
}

export const EMPTY_REACH: Reach = { apps: {}, skills: {}, plugins: {}, typed: [], rules: {} }

export const claudePrefix = (server: string): string => `mcp__${server.replace(/[^\w-]/g, '_')}`

/** Shows an app that is switched off as disabled, and drops a model choice that needs it. */
export function withReach(row: ConnectorRow, reach: Reach): ConnectorRow {
  const off = reach.apps[row.id] ?? []
  if (!off.length) return row
  const next = { ...row }
  for (const engine of off) if (row[engine].state !== 'missing') next[engine] = { ...row[engine], state: 'disabled', off: true }
  if (next.preference && off.includes(next.preference.engine)) next.preference = undefined
  return next
}

export function turnReach(engine: EngineId, reach: Reach, rows: ConnectorRow[], projectOff: string[], prompt: string, codexDisabled: string[] = []): TurnReach | null {
  const isOff = (row: ConnectorRow) => projectOff.includes(row.id) || !!reach.apps[row.id]?.includes(engine)
  const typedNow = /^[/$]([\w:-]+)/.exec(prompt.trim())?.[1]
  const skills = Object.keys(reach.skills).filter((name) => reach.skills[name]!.includes(engine) && name !== typedNow)
  const out: TurnReach = { claude: { settings: null, disallowed: [] }, codex: null, asks: false, key: '' }
  if (engine === 'claude') {
    const denied = rows.filter(isOff).flatMap((row) => row.claude.servers ?? [])
    const asked = rows.filter((row) => !isOff(row) && reach.rules[row.id]).flatMap((row) => row.claude.servers ?? [])
    const overrides = { ...Object.fromEntries(reach.typed.map((name) => [name, 'user-invocable-only'])), ...Object.fromEntries(skills.map((name) => [name, 'off'])) }
    const plugins = Object.keys(reach.plugins).filter((id) => reach.plugins[id]!.includes('claude') && !typedNow?.startsWith(`${id.split('@')[0]}:`))
    // Settings take only plain server names, so account connectors go by their tools.
    const plain = denied.filter((name) => /^[\w-]+$/.test(name))
    const settings = {
      ...(plain.length ? { deniedMcpServers: plain.map((serverName) => ({ serverName })) } : {}),
      ...(asked.length ? { permissions: { ask: asked.map(claudePrefix) } } : {}),
      ...(Object.keys(overrides).length ? { skillOverrides: overrides } : {}),
      ...(plugins.length ? { enabledPlugins: Object.fromEntries(plugins.map((id) => [id, false])) } : {})
    }
    out.claude = { settings: Object.keys(settings).length ? settings : null, disallowed: denied.map(claudePrefix) }
    out.asks = asked.length > 0
    if (!out.claude.settings && !denied.length) return null
  } else {
    const config: Record<string, unknown> = {}
    const apps: Record<string, unknown> = {}
    for (const row of rows) {
      const off = isOff(row)
      if (!off && !reach.rules[row.id]) continue
      if (!off) out.asks = true
      const change = off ? { enabled: false } : { default_tools_approval_mode: 'prompt' }
      for (const name of row.codex.servers ?? []) if (/^[\w-]+$/.test(name)) for (const [k, v] of Object.entries(change)) config[`mcp_servers.${name}.${k}`] = v
      for (const id of row.codex.appIds ?? []) apps[id] = change
    }
    if (Object.keys(apps).length) config.apps = apps
    // This list replaces the one in Codex's own settings, so repeat what is already off there.
    if (skills.length) config['skills.config'] = [...new Set([...codexDisabled, ...skills])].map((name) => ({ name, enabled: false }))
    if (!Object.keys(config).length) return null
    out.codex = config
  }
  out.key = JSON.stringify(engine === 'claude' ? out.claude : out.codex)
  return out
}
