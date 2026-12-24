import type { ConnectorRow } from './connstatus'
import type { Extension } from './extensions'
import type { Reach } from './reach'
import type { EngineId } from '../shared/types'

export type Spot = 'on' | 'auth' | 'fail' | 'off' | 'no' | 'shut'
export type ThingKind = 'app' | 'skill' | 'command' | 'plugin' | 'agent'

/** What Thunder saw being used in its own chats. */
export interface UseReport {
  since: number
  // Thunder has kept records for the whole 30 days.
  full: boolean
  apps: Record<string, { uses: number; words: number }>
  skills: Record<string, number>
  // How many tools each app gave Claude when it last started.
  tools: Record<string, number>
}

export interface Thing {
  key: string
  kind: ThingKind
  id: string
  label: string
  about: string
  claude: Spot
  codex: Spot
  uses: number
  // Read at the start of every chat.
  words: Record<EngineId, number>
  // In a usual answer.
  answer: number
  typed: boolean
  builtin: boolean
  invoke: string
  copies: boolean
  parts: string[]
  // Which tools it can be switched in.
  can: EngineId[]
  path: Partial<Record<EngineId, string>>
}

const ENGINES: EngineId[] = ['claude', 'codex']
const SPOTS: Record<ConnectorRow['claude']['state'], Spot> = { connected: 'on', unverified: 'on', needs_auth: 'auth', failed: 'fail', disabled: 'shut', missing: 'no' }

export const live = (s: Spot): boolean => s === 'on' || s === 'auth' || s === 'fail'
export const isOn = (t: Thing): boolean => live(t.claude) || live(t.codex)
export const isOff = (t: Thing): boolean => !isOn(t) && (t.claude === 'off' || t.codex === 'off')
export const room = (t: Thing, engine: EngineId): number => t[engine] === 'on' && !(engine === 'claude' && t.typed) ? t.words[engine] : 0
export const weight = (t: Thing): number => room(t, 'claude') + room(t, 'codex')

export function appThings(rows: ConnectorRow[], use: UseReport | null): Thing[] {
  return rows.map((row) => {
    const spot = (engine: EngineId): Spot => row[engine].off ? 'off' : SPOTS[row[engine].state]
    const seen = use?.apps[row.id]
    return { key: `app:${row.id}`, kind: 'app', id: row.id, label: row.label, about: '', claude: spot('claude'), codex: spot('codex'), uses: seen?.uses ?? 0,
      words: { claude: row.claude.state === 'missing' ? 0 : Math.max(1, use?.tools[row.id] ?? 1), codex: row.codex.state === 'missing' ? 0 : 1 },
      answer: seen?.words ?? 0, typed: false, builtin: false, invoke: '', copies: false, parts: [],
      can: ENGINES.filter((e) => !!(row[e].servers?.length || row[e].appIds?.length)), path: {} }
  })
}

export function skillThings(list: Extension[], reach: Reach, use: UseReport | null): Thing[] {
  const out = new Map<string, Thing>()
  const plugins = new Set(list.filter((e) => e.kind === 'plugin').map((e) => `${e.engine}:${e.id ?? e.name}`))
  const owner = (e: Extension) => list.find((p) => p.kind === 'plugin' && p.engine === e.engine && (p.id === e.plugin || p.name === e.plugin))
  for (const e of list) {
    if (e.kind === 'command' && e.name.startsWith('mcp__')) continue
    const kind: ThingKind = e.kind === 'prompt' ? 'command' : e.kind
    if (kind !== 'plugin' && e.plugin) {
      const p = owner(e)
      if (p && plugins.has(`${p.engine}:${p.id ?? p.name}`)) continue
    }
    const key = `${kind}:${e.name}`
    let t = out.get(key)
    if (!t) out.set(key, t = { key, kind, id: e.id ?? e.name, label: e.name, about: e.description, claude: 'no', codex: 'no', uses: 0, words: { claude: 0, codex: 0 }, answer: 0, typed: false, builtin: false, invoke: e.invoke.trim(), copies: false, parts: [], can: [], path: {} })
    if (!t.about) t.about = e.description
    if (e.path) t.path[e.engine] = e.path
    const off = (kind === 'plugin' ? reach.plugins[e.id ?? ''] : kind === 'skill' ? reach.skills[e.name] : undefined)?.includes(e.engine)
    t[e.engine] = off ? 'off' : 'on'
    // Claude reads commands and helpers as well, but only skills and plugins can be switched for one tool.
    const switchable = kind === 'skill' ? !e.builtin : kind === 'plugin' && e.engine === 'claude' && !!e.id
    if (switchable) t.can.push(e.engine)
    if (e.builtin) t.builtin = true
    if (kind === 'plugin') {
      const parts = list.filter((x) => x.kind === 'skill' && x.engine === e.engine && owner(x) === e)
      t.words[e.engine] = parts.reduce((a, x) => a + (x.words ?? 0), 0)
      t.parts = [...new Set([...t.parts, ...parts.map((x) => x.name)])]
      t.uses += parts.reduce((a, x) => a + (use?.skills[x.name] ?? 0), 0)
    } else t.words[e.engine] = e.words ?? 0
  }
  for (const t of out.values()) {
    if (t.kind !== 'plugin') t.uses = use?.skills[t.label] ?? 0
    if (t.kind === 'skill') t.typed = reach.typed.includes(t.label)
    const c = list.find((e) => e.kind === 'skill' && e.engine === 'claude' && e.name === t.label)
    const x = list.find((e) => e.kind === 'skill' && e.engine === 'codex' && e.name === t.label)
    t.copies = t.kind === 'skill' && !!c?.print && !!x?.print && c.print !== x.print
  }
  return [...out.values()].sort((a, b) => b.uses - a.uses || a.label.localeCompare(b.label))
}

/** On, never used in the time Thunder knows about, and something the person can switch off. */
export const idle = (things: Thing[]): Thing[] => things.filter((t) => !t.uses && !t.builtin && weight(t) > 0 && t.can.some((e) => live(t[e])))
