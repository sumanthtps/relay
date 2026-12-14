import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CodexAppServer } from './codex/engine'
import type { EngineId } from '../shared/types'

export interface ExternalSession {
  engine: EngineId
  nativeId: string
  title: string
  cwd: string | null
  updatedAt: number
}

export function encodeClaudeProjectDir(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, '-')
}

function readHead(path: string, bytes = 96 * 1024): string {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const n = readSync(fd, buf, 0, bytes, 0)
    return buf.subarray(0, n).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

export function cleanTitle(text: string): string {
  return text
    .replace(/@?(~|\/Users|\/private|\/var|\/tmp|\/opt|\/Volumes)\/\S+/g, (m) => {
      const base = m.replace(/\/+$/, '').split('/').pop() ?? ''
      return /\.[a-z0-9]{1,6}$/i.test(base) ? base : ''
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;-]+/, '')
    .trim()
}

export function firstUserText(head: string): { title: string | null; cwd: string | null } {
  let cwd: string | null = null
  for (const line of head.split('\n')) {
    if (!line.trim().endsWith('}')) continue
    let o: any
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof o.cwd === 'string' && !cwd) cwd = o.cwd
    if (o.type !== 'user' || o.isMeta) continue
    const c = o.message?.content
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join(' ') : ''
    const clean = text.replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    const titled = cleanTitle(clean)
    if (titled && !clean.startsWith('Caveat:')) return { title: titled.slice(0, 80), cwd: cwd ?? (typeof o.cwd === 'string' ? o.cwd : null) }
  }
  return { title: null, cwd }
}

export function listClaudeSessions(projectPath: string | null, home = homedir(), limit = 40): ExternalSession[] {
  const root = join(home, '.claude', 'projects')
  if (!existsSync(root)) return []
  const dirs = projectPath ? [encodeClaudeProjectDir(projectPath)] : readdirSync(root)
  const files: { path: string; id: string; mtime: number }[] = []
  for (const d of dirs) {
    const dir = join(root, d)
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const p = join(dir, f)
      try {
        files.push({ path: p, id: f.slice(0, -6), mtime: statSync(p).mtimeMs })
      } catch {
        void 0
      }
    }
  }
  files.sort((a, b) => b.mtime - a.mtime)
  const out: ExternalSession[] = []
  for (const f of files.slice(0, limit * 2)) {
    try {
      const { title, cwd } = firstUserText(readHead(f.path))
      if (!title) continue
      out.push({ engine: 'claude', nativeId: f.id, title, cwd, updatedAt: f.mtime })
      if (out.length >= limit) break
    } catch {
      void 0
    }
  }
  return out
}

export async function listCodexSessions(server: CodexAppServer | null, projectPath: string | null, limit = 40): Promise<ExternalSession[]> {
  if (!server) return []
  try {
    const r = await server.listThreads(limit, projectPath ?? undefined)
    return r.data
      .filter((t) => !t.ephemeral)
      .map((t) => ({ engine: 'codex' as const, nativeId: t.id, title: (cleanTitle(t.name || t.preview || '') || 'Codex thread').slice(0, 80), cwd: t.cwd ?? null, updatedAt: t.updatedAt * 1000 }))
  } catch {
    return []
  }
}
