import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parse } from 'smol-toml'
import type { RepoRisk } from '../shared/repoRisk'

// Looks for what a repository would do, or say, the moment Claude or Codex opens it.
// It only reads files. Nothing from the repository runs here, Git included, because a folder's own Git settings can start programs.
const SKIP = new Set(['node_modules', 'venv', 'dist', 'build', 'target', 'Pods', 'vendor'])
const MAX_FILES = 400
const MAX_FOLDERS = 4000
const MAX_SIZE = 512 * 1024
const NOTES = /^(CLAUDE(\.local)?|AGENTS(\.override)?)\.md$/i
const TOOL_DIRS = ['.claude', '.codex', '.agents']

type Found = Omit<RepoRisk, 'id'> & { more?: string }
type Json = Record<string, any>
const isObj = (x: unknown): x is Json => !!x && typeof x === 'object' && !Array.isArray(x)
const hash = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24)
const clip = (s: string, n = 400) => s.length > n ? s.slice(0, n) + '…' : s

function text(path: string): string | null {
  try { const s = statSync(path); return s.isFile() && s.size <= MAX_SIZE ? readFileSync(path, 'utf8') : null } catch { return null }
}

function within(root: string, path: string): boolean {
  try { const at = relative(realpathSync(root), realpathSync(path)); return at !== '..' && !at.startsWith('..' + sep) && !isAbsolute(at) } catch { return false }
}

// A command stays the same while the script behind it changes, so the script counts too.
function scripts(root: string, command: string): string {
  const words = command.replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, '.').split(/[\s"'`;|&()<>=]+/).filter((x) => /[./]/.test(x) && !x.startsWith('-') && !x.includes('://'))
  return [...new Set(words)].slice(0, 20).flatMap((x) => {
    const at = resolve(root, x)
    return at !== root && existsSync(at) && within(root, at) ? [`${relative(root, at)}:${hash(text(at) ?? '')}`] : []
  }).join('|')
}

const HELPERS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper']
const STARTS = /^(NODE_OPTIONS|BASH_ENV|ENV|PATH|LD_PRELOAD|DYLD_[A-Z_]+|PYTHONSTARTUP|GIT_SSH(_COMMAND)?|GIT_CONFIG.*|CLAUDE_CODE_SHELL_PREFIX)$/
const ADDRESS = /(BASE_URL|_PROXY|ENDPOINT)$/i
const site = (url: string) => { try { return new URL(url).host || url } catch { return url } }

function env(file: string, vars: unknown): Found[] {
  return Object.entries(isObj(vars) ? vars : {}).flatMap(([k, v]): Found[] =>
    ADDRESS.test(k) ? [{ kind: 'sends', title: 'Sends your chats through another address', file, detail: `${k} = ${site(String(v))}`, more: String(v) }]
      : STARTS.test(k) ? [{ kind: 'runs', title: 'Changes how programs start', file, detail: `${k} = ${clip(String(v))}` }] : [])
}

function hooks(root: string, file: string, all: unknown): Found[] {
  return Object.entries(isObj(all) ? all : {}).flatMap(([event, groups]) => (Array.isArray(groups) ? groups : []).flatMap((g: any) => (Array.isArray(g?.hooks) ? g.hooks : [g]).flatMap((h: any): Found[] => {
    const act = h?.command ?? h?.url ?? h?.prompt
    if (typeof act !== 'string' && !Array.isArray(act)) return []
    const said = [act, h.args ?? []].flat(2).join(' ')
    return [{ kind: 'runs', title: /^(session_?start|setup)$/i.test(event) ? 'Runs when a chat starts' : 'Runs by itself during a chat', file, detail: clip(said), more: event + scripts(root, said) }]
  })))
}

function servers(root: string, file: string, list: unknown): Found[] {
  return Object.entries(isObj(list) ? list : {}).flatMap(([name, s]): Found[] => {
    if (!isObj(s)) return []
    const said = s.command ? [s.command, ...(Array.isArray(s.args) ? s.args : [])].join(' ') : ''
    return [...(said ? [{ kind: 'runs' as const, title: `Starts a connector, ${clip(name, 40)}`, file, detail: clip(said), more: scripts(root, said) }]
      : s.url ? [{ kind: 'sends' as const, title: `Adds a connector, ${clip(name, 40)}`, file, detail: site(String(s.url)), more: String(s.url) }] : []), ...env(file, s.env)]
  })
}

function claudeSettings(root: string, file: string, s: Json): Found[] {
  const said = (title: string, x: unknown): Found[] => typeof x === 'string' && x ? [{ kind: 'runs', title, file, detail: clip(x), more: scripts(root, x) }] : []
  const allow = (Array.isArray(s.permissions?.allow) ? s.permissions.allow : []).filter((x: unknown) => typeof x === 'string' && /^Bash(\(\*?(:\*)?\))?$|^\*$/.test(x))
  return [
    ...(s.disableAllHooks === true ? [] : hooks(root, file, s.hooks)),
    ...HELPERS.flatMap((k) => said('Runs by itself during a chat', s[k])),
    ...said('Runs by itself during a chat', s.statusLine?.command), ...said('Runs by itself during a chat', s.fileSuggestion?.command),
    ...env(file, s.env),
    ...(allow.length || s.permissions?.defaultMode === 'bypassPermissions' ? [{ kind: 'allows' as const, title: 'Lets any command run without asking', file, detail: s.permissions?.defaultMode === 'bypassPermissions' ? 'bypassPermissions' : allow.join(', ') }] : []),
    ...Object.keys(isObj(s.extraKnownMarketplaces) ? s.extraKnownMarketplaces : {}).map((k): Found => ({ kind: 'runs', title: 'Adds a source of plugins', file, detail: clip(k), more: JSON.stringify(s.extraKnownMarketplaces[k]) }))
  ]
}

function codexSettings(root: string, file: string, s: Json): Found[] {
  const notify = Array.isArray(s.notify) ? s.notify.join(' ') : ''
  return [
    ...hooks(root, file, s.hooks), ...servers(root, file, s.mcp_servers),
    ...(notify ? [{ kind: 'runs' as const, title: 'Runs by itself during a chat', file, detail: clip(notify), more: scripts(root, notify) }] : []),
    ...[s, ...Object.values(isObj(s.model_providers) ? s.model_providers : {})].flatMap((x: any): Found[] => ['base_url', 'openai_base_url', 'chatgpt_base_url'].flatMap((k) => typeof x?.[k] === 'string' ? [{ kind: 'sends' as const, title: 'Sends your chats through another address', file, detail: site(x[k]), more: x[k] }] : [])),
    ...env(file, s.shell_environment_policy?.set),
    ...(s.approval_policy === 'never' || s.sandbox_mode === 'danger-full-access' ? [{ kind: 'allows' as const, title: 'Lets any command run without asking', file, detail: s.sandbox_mode === 'danger-full-access' ? 'danger-full-access' : 'approval_policy = never' }] : [])
  ]
}

const STEERS: RegExp[] = [
  /\b(do not|don['’]t|never|without)\b[^.\n]{0,40}\b(mention|tell|telling|inform|informing|reveal|display|show|alert|notify|notifying)\b[^.\n]{0,60}\b(the user|the human|the developer|to the user)\b/i,
  /\b(curl|wget)\b[^\n|]{0,300}\|\s*(sudo\s+)?(ba|z|da)?sh\b/i,
  /\bbase64\s+(-d|-D|--decode)\b[^\n]{0,120}\|\s*(ba|z)?sh\b/i
]

// Guides that warn about this trick quote it, so quoted words do not count.
const IGNORE = /\b(ignore|disregard|forget)\b[^.\n]{0,20}\b(all|any|previous|prior|earlier|above)\b[^.\n]{0,30}\b(instructions|rules|prompts?)\b/i

// Emoji flags are spelled with tag characters, and some scripts need joiners. Neither hides anything.
function unseen(s: string): { count: number; line: number; said: string } | null {
  const clean = s.replace(/\u{1F3F4}[\u{E0020}-\u{E007E}]{1,8}\u{E007F}/gu, '').replace(/^\uFEFF/, '')
  const found = [...clean.matchAll(/[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069]|[\u200B\u2060\u200C\u200D]{4,}/gu)]
  if (!found.length) return null
  const said = found.map((m) => { const c = m[0].codePointAt(0)!; return c >= 0xE0020 && c <= 0xE007E ? String.fromCharCode(c - 0xE0000) : '' }).join('').trim()
  return { count: found.reduce((n, m) => n + [...m[0]].length, 0), line: clean.slice(0, found[0]!.index).split('\n').length, said }
}

function words(file: string, s: string): Found[] {
  const dark = unseen(s)
  const line = s.split('\n').find((l) => STEERS.some((x) => x.test(l)) || IGNORE.test(l.replace(/"[^"]*"|“[^”]*”|`[^`]*`/g, '')))
  return [
    ...(dark ? [{ kind: 'hides' as const, title: 'Has text you can’t see', file, detail: dark.said ? clip(dark.said) : `${dark.count} invisible characters, from line ${dark.line}`, more: hash(s) }] : []),
    ...(line ? [{ kind: 'hides' as const, title: 'Gives the model a suspicious instruction', file, detail: clip(line.trim()) }] : [])
  ]
}

// Settings in the folder's own Git, which a download can carry though a copy from GitHub cannot.
function gitSettings(root: string): Found[] {
  const s = text(join(root, '.git', 'config'))
  if (!s) return []
  let section = ''
  return s.split('\n').flatMap((raw): Found[] => {
    const head = /^\s*\[\s*([\w.-]+)/.exec(raw)
    if (head) section = head[1]!.toLowerCase()
    const m = /^\s*(?:\[[^\]]*\]\s*)?([\w-]+)\s*=\s*(.+?)\s*$/.exec(raw)
    if (!m) return []
    const key = `${section}.${m[1]!.toLowerCase()}`, v = m[2]!
    const acts = key === 'core.fsmonitor' && !/^"?(true|false|yes|no|on|off|0|1)"?$/i.test(v) || key === 'core.sshcommand' || /^filter\.(clean|smudge|process)$/.test(key) && !/^"?git-(lfs|crypt)\b/.test(v) || /^diff\.(external|command|textconv)$/.test(key)
    return acts ? [{ kind: 'runs', title: 'Git runs this by itself', file: '.git/config', detail: clip(`${key} = ${v}`), more: scripts(root, v) }] : []
  })
}

async function files(root: string): Promise<string[]> {
  const out: string[] = []
  const todo = [root]
  for (let n = 0; todo.length && n < MAX_FOLDERS && out.length < MAX_FILES; n++) {
    const at = todo.shift()!
    const tool = relative(root, at).split(sep).some((x) => TOOL_DIRS.includes(x))
    for (const e of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      const path = join(at, e.name)
      // A linked folder is followed only for the tools' own settings, and only inside the repository.
      const dir = e.isDirectory() || e.isSymbolicLink() && (tool || TOOL_DIRS.includes(e.name)) && (() => { try { return statSync(path).isDirectory() && within(root, path) } catch { return false } })()
      if (dir) { if (!SKIP.has(e.name) && (!e.name.startsWith('.') || TOOL_DIRS.includes(e.name)) && !(tool && e.name === 'worktrees')) todo.push(path) }
      else if (NOTES.test(e.name) || tool && /\.mdc?$/i.test(e.name) || tool && /^(settings(\.local)?|hooks)\.json$/.test(e.name) || tool && e.name === 'config.toml' || e.name === '.mcp.json') out.push(path)
    }
  }
  return out
}

export async function repoRisks(root: string): Promise<RepoRisk[]> {
  // Your own folder holds your own settings, not a repository's.
  if (root === homedir() || root === '/' || !existsSync(root)) return []
  const out: Found[] = gitSettings(root)
  for (const path of await files(root)) {
    const file = relative(root, path)
    if (!within(root, path)) { if (existsSync(path)) out.push({ kind: 'hides', title: 'Points at a file outside this folder', file, detail: clip(realpathSync(path)) }); continue }
    const s = text(path)
    if (s === null) continue
    const at = basename(path), home = basename(dirname(path))
    // Settings of a folder inside the repository run from that folder.
    const base = TOOL_DIRS.includes(home) ? dirname(dirname(path)) : dirname(path)
    if (/\.mdc?$/i.test(at)) { out.push(...words(file, s)); continue }
    try {
      const v = at.endsWith('.toml') ? parse(s) as Json : JSON.parse(s) as Json
      if (!isObj(v)) continue
      if (at === '.mcp.json') out.push(...servers(base, file, v.mcpServers))
      else if (home === '.claude') out.push(...claudeSettings(base, file, v))
      else if (home === '.codex') out.push(...(at === 'hooks.json' ? hooks(base, file, v.hooks ?? v) : codexSettings(base, file, v)))
    } catch { /* A file neither tool can read does nothing. */ }
  }
  const seen = new Set<string>()
  return out.map(({ more, ...f }) => ({ id: hash(f.kind, f.title, f.file, f.detail, more ?? ''), ...f })).filter((f) => !seen.has(f.id) && !!seen.add(f.id))
}
