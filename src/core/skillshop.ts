import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import type { SkillHit, SkillText } from '../shared/types'

// The public directory at skills.sh. Only the search words leave this Mac.

const REPO = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9_][\w.-]*$/
const ID = /^[a-z0-9][\w.-]{0,79}$/i
const MAX_FILES = 60
const MAX_BYTES = 2_000_000
const CHECKS: Record<string, string> = { ath: 'Gen', socket: 'Socket', snyk: 'Snyk' }

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000), credentials: 'omit' })
  if (r.status === 403 || r.status === 429) throw new Error('The skills directory is busy. Try again in a while.')
  if (!r.ok) throw new Error(`The skills directory did not answer (${r.status}).`)
  return r
}

// Search words, without anything that looks like an address, a path or a number.
export const searchWords = (s: string): string => s.replace(/\S*[@/\\]\S*|\S*\d\S*/g, ' ').replace(/[^\p{L}\s-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)

export async function searchSkills(words: string): Promise<SkillHit[]> {
  const q = searchWords(words)
  if (q.length < 2) return []
  const found = (await (await get(`https://skills.sh/api/search?q=${encodeURIComponent(q)}&limit=8`)).json()) as { skills?: { source: string; skillId: string; name: string; installs: number }[] }
  const hits = (found.skills ?? []).filter((s) => REPO.test(s.source) && ID.test(s.skillId)).map((s): SkillHit => ({ source: s.source, id: s.skillId, name: String(s.name).slice(0, 80), installs: Number(s.installs) || 0, checks: [] }))
  const by = new Map<string, SkillHit[]>()
  for (const h of hits) by.set(h.source, [...(by.get(h.source) ?? []), h])
  await Promise.all([...by].map(async ([source, list]) => {
    try {
      const r = (await (await get(`https://add-skill.vercel.sh/audit?source=${encodeURIComponent(source)}&skills=${list.map((h) => encodeURIComponent(h.id)).join(',')}`)).json()) as Record<string, Record<string, { risk?: string }>>
      for (const h of list) h.checks = Object.entries(CHECKS).flatMap(([k, by]) => { const risk = r[h.id]?.[k]?.risk; return risk ? [{ by, risk: String(risk).slice(0, 20) }] : [] })
    } catch { /* Shown as not checked. */ }
  }))
  return hits
}

type Tree = { tree: { path: string; type: string; mode: string; size?: number }[] }

export async function readSkill(source: string, id: string, at?: string): Promise<SkillText & { bodies: Record<string, string> }> {
  if (!REPO.test(source) || !ID.test(id)) throw new Error('That is not a skill in the directory.')
  const sha = at ?? (await (await get(`https://api.github.com/repos/${source}/commits/HEAD`, { accept: 'application/vnd.github.sha' })).text()).trim()
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Could not find this skill’s version.')
  const { tree } = (await (await get(`https://api.github.com/repos/${source}/git/trees/${sha}?recursive=1`)).json()) as Tree
  const main = tree.filter((t) => t.type === 'blob' && (t.path === 'SKILL.md' || t.path.endsWith(`/${id}/SKILL.md`) || t.path === `${id}/SKILL.md`)).sort((a, b) => Number(b.path.includes(id)) - Number(a.path.includes(id)) || a.path.length - b.path.length)[0]
  if (!main) throw new Error('This skill’s text could not be found.')
  const dir = dirname(main.path)
  const own = main.path === 'SKILL.md' ? [main] : tree.filter((t) => t.type === 'blob' && t.mode !== '120000' && t.path.startsWith(`${dir}/`))
  if (own.length > MAX_FILES || own.reduce((n, t) => n + (t.size ?? 0), 0) > MAX_BYTES) throw new Error('This skill is too large to add from here.')
  const bodies: Record<string, string> = {}
  await Promise.all(own.map(async (t) => {
    const rel = main.path === 'SKILL.md' ? 'SKILL.md' : t.path.slice(dir.length + 1)
    if (normalize(rel) !== rel || rel.startsWith('..') || rel.startsWith('/')) return
    const r = await get(`https://raw.githubusercontent.com/${source}/${sha}/${t.path.split('/').map(encodeURIComponent).join('/')}`)
    bodies[rel] = Buffer.from(await r.arrayBuffer()).toString('base64')
  }))
  const text = Buffer.from(bodies['SKILL.md'] ?? '', 'base64').toString('utf8')
  return { sha, text, files: Object.keys(bodies).sort(), scripts: Object.keys(bodies).filter((f) => /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|bat|exe|command)$/i.test(f)).sort(), print: printOf(bodies), bodies }
}

const printOf = (bodies: Record<string, string>): string => {
  const h = createHash('sha256')
  for (const k of Object.keys(bodies).sort()) h.update(k).update('\0').update(bodies[k]!).update('\0')
  return h.digest('hex')
}

export function writeSkill(dir: string, bodies: Record<string, string>): void {
  for (const [rel, body] of Object.entries(bodies)) {
    const file = join(dir, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, Buffer.from(body, 'base64'), { mode: 0o644 })
  }
}

export const skillHome = (id: string, home = homedir()): string => join(home, '.agents', 'skills', id)

// One copy, which Codex reads where it is and Claude reads through a link.
export function placeSkill(id: string, bodies: Record<string, string>, home = homedir()): string {
  const dir = skillHome(id, home)
  const link = join(home, '.claude', 'skills', id)
  if (exists(dir) || exists(link) || exists(join(home, '.codex', 'skills', id))) throw new Error(`You already have a skill called ${id}.`)
  writeSkill(dir, bodies)
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(dir, link)
  return dir
}

const exists = (p: string): boolean => { try { lstatSync(p); return true } catch { return false } }

export function printOnDisk(dir: string): string | null {
  if (!existsSync(join(dir, 'SKILL.md'))) return null
  const bodies: Record<string, string> = {}
  const walk = (d: string, rel: string) => { for (const e of readdirSync(d, { withFileTypes: true })) if (e.name !== '.DS_Store') e.isDirectory() ? walk(join(d, e.name), `${rel}${e.name}/`) : (bodies[rel + e.name] = readFileSync(join(d, e.name)).toString('base64')) }
  walk(dir, '')
  return printOf(bodies)
}
