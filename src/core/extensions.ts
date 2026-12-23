import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanEnv } from './env'
import type { EngineId } from '../shared/types'

export interface Extension {
  engine: EngineId
  kind: 'command' | 'skill' | 'plugin' | 'agent' | 'prompt'
  name: string
  description: string
  plugin: string | null
  invoke: string
}

// Claude rewrites its own store each time it starts, and reading the list starts Claude. Answering those writes would never end.
export const isExtensionChange = (file: string | null): boolean => !file || !/(^|[\\/])store[\\/]|\.(lock|tmp)(\.|$)/.test(file)

const BUILTIN_CLAUDE = new Set(['compact', 'context', 'cost', 'init', 'review', 'security-review', 'pr-comments', 'release-notes', 'todos', 'usage', 'insights', 'heapdump', 'batch', 'debug', 'claude-api', 'statusline', 'extra-usage', 'output-style'])

export async function discoverClaude(bin: string | null, cwd: string): Promise<Extension[]> {
  if (!bin) return []
  const init = await new Promise<any>((resolve) => {
    const p = spawn(bin, ['-p', '.', '--output-format', 'stream-json', '--verbose', '--max-turns', '0', '--model', 'haiku'], { cwd, env: cleanEnv(), stdio: ['ignore', 'pipe', 'ignore'] })
    let buf = ''
    const done = (v: any) => { try { p.kill() } catch { } resolve(v) }
    const t = setTimeout(() => done(null), 45000)
    p.stdout.on('data', (d) => {
      buf += d
      const nl = buf.indexOf('\n')
      if (nl < 0) return
      try {
        const j = JSON.parse(buf.slice(0, nl))
        if (j.type === 'system' && j.subtype === 'init') { clearTimeout(t); done(j) }
      } catch { }
      buf = buf.slice(nl + 1)
    })
    p.on('exit', () => { clearTimeout(t); resolve(null) })
    p.on('error', () => { clearTimeout(t); resolve(null) })
  })
  if (!init) return []
  const skills = new Set<string>(init.skills ?? [])
  const out: Extension[] = []
  for (const c of new Set<string>([...(init.slash_commands ?? []), ...skills])) {
    const plugin = c.includes(':') ? c.split(':')[0]! : null
    out.push({ engine: 'claude', kind: skills.has(c) ? 'skill' : 'command', name: c, description: describeClaude(c, cwd), plugin, invoke: `/${c}` })
  }
  for (const p of (init.plugins ?? []) as { name: string; path: string }[]) {
    if (p.path === 'builtin') continue
    out.push({ engine: 'claude', kind: 'plugin', name: p.name, description: '', plugin: p.name, invoke: '' })
  }
  for (const a of (init.agents ?? []) as string[]) out.push({ engine: 'claude', kind: 'agent', name: a, description: 'Subagent', plugin: null, invoke: `Use the ${a} subagent to ` })
  return out
}

function frontDescription(file: string): string {
  try {
    const t = readFileSync(file, 'utf8').slice(0, 4000)
    const m = /^---[\s\S]*?\ndescription:\s*(.+)\n[\s\S]*?---/m.exec(t)
    return (m?.[1] ?? '').replace(/^["']|["']$/g, '').trim().slice(0, 240)
  } catch {
    return ''
  }
}

function describeClaude(name: string, cwd: string): string {
  if (BUILTIN_CLAUDE.has(name)) return 'Built into Claude Code'
  const base = name.split(':').pop()!
  for (const root of [join(cwd, '.claude'), join(homedir(), '.claude')]) {
    for (const f of [join(root, 'commands', `${base}.md`), join(root, 'skills', base, 'SKILL.md')]) if (existsSync(f)) return frontDescription(f)
  }
  return ''
}

export async function discoverCodex(request: (<T>(method: string, params?: unknown) => Promise<T>) | null, cwd: string, refresh = false): Promise<Extension[]> {
  const out: Extension[] = []
  if (request) {
    try {
      const res = await request<{ data: { skills: { name: string; description: string; shortDescription?: string; enabled: boolean; pluginId?: string | null }[] }[] }>('skills/list', { cwds: [cwd], forceReload: refresh })
      const seen = new Set<string>()
      for (const entry of res.data ?? []) for (const s of entry.skills ?? []) {
        if (!s.enabled || seen.has(s.name)) continue
        seen.add(s.name)
        out.push({ engine: 'codex', kind: 'skill', name: s.name, description: (s.shortDescription || s.description || '').slice(0, 240), plugin: (s as any).pluginId ?? null, invoke: `$${s.name} ` })
      }
    } catch { }
  }
  const prompts = join(homedir(), '.codex', 'prompts')
  if (existsSync(prompts)) {
    for (const f of readdirSync(prompts).filter((n) => n.endsWith('.md'))) {
      const name = f.replace(/\.md$/, '')
      out.push({ engine: 'codex', kind: 'prompt', name, description: frontDescription(join(prompts, f)), plugin: null, invoke: `/prompts:${name} ` })
    }
  }
  return out
}

// The Codex app-server takes text input. Expand the saved command before starting its turn.
export function expandPrompt(name: string, args: string, home = homedir()): string {
  if (!name || /[\\/]/.test(name)) throw new Error('Invalid command name.')
  const body = readFileSync(join(home, '.codex', 'prompts', name + '.md'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
  return body.includes('$ARGUMENTS') ? body.replaceAll('$ARGUMENTS', () => args) : [body, args].filter(Boolean).join('\n\n')
}
