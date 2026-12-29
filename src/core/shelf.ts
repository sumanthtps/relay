import { constants, existsSync, statSync } from 'node:fs'
import { copyFile, open, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { artifactType } from '../shared/artifacts'
import { lineWith } from '../shared/shelf'
import type { ArtifactItem, Touch } from '../shared/types'
import { SECRET } from './reviewEvidence'

const TEXT = /\.(md|mdx|markdown|txt|csv|tsv|html?|xhtml|svg|log)$/i
const readable = (path: string) => (TEXT.test(path) || artifactType(path) === 'Code') && !SECRET.test(path)

async function start(path: string, bytes: number): Promise<string | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    if (!(await file.stat()).isFile()) return null
    const { buffer, bytesRead } = await file.read(Buffer.alloc(bytes), 0, bytes, 0)
    const got = buffer.subarray(0, bytesRead)
    return got.subarray(0, 8000).includes(0) ? null : got.toString('utf8')
  } finally { await file.close() }
}

// Which chats worked on each file, the newest first. Thunder's own chats also leave a native history, which is not a second chat.
export function stories(items: ArtifactItem[], own: Set<string>): Map<string, Touch[]> {
  const by = new Map<string, Map<string, Touch>>()
  for (const { path, engine, sessionId, sessionTitle, at, native } of items) {
    if (native && own.has(sessionId)) continue
    const chats = by.get(path) ?? new Map<string, Touch>()
    const key = `${engine}:${sessionId}`, had = chats.get(key)
    if (!had || had.at < at) chats.set(key, { engine, sessionId, title: sessionTitle, at, native })
    by.set(path, chats)
  }
  return new Map([...by].map(([path, chats]) => [path, [...chats.values()].sort((a, b) => b.at - a.at).slice(0, 20)]))
}

// The nearest folder above that is a repository. Folders already looked at are not looked at again.
function repoOf(dir: string, seen: Map<string, string>): string {
  const had = seen.get(dir)
  if (had !== undefined) return had
  const up = dirname(dir)
  const name = existsSync(join(dir, '.git')) ? basename(dir) : up === dir ? '' : repoOf(up, seen)
  seen.set(dir, name)
  return name
}

export function withState(items: ArtifactItem[], story: Map<string, Touch[]>): ArtifactItem[] {
  const seen = new Map<string, string>()
  return items.map((item) => {
    const st = statSync(item.path, { throwIfNoEntry: false })
    return { ...item, story: story.get(item.path), gone: !st, size: st?.size, repo: repoOf(dirname(item.path), seen) || undefined }
  })
}

// The first lines of a text file, for its cover.
export async function firstWords(path: string): Promise<string | null> {
  if (!readable(path)) return null
  try { return (await start(path, 1600))?.trim() || null } catch { return null }
}

// Reads text files for the words. Files that can hold keys are never opened.
export async function findInside(find: string[], paths: string[], current: () => boolean = () => true): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const wanted = find.map((w) => w.toLowerCase()).filter(Boolean)
  if (!wanted.length) return out
  const queue = [...new Set(paths)].filter(readable).slice(0, 5000)
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let path = queue.shift(); path && current(); path = queue.shift()) {
      try {
        const text = await start(path, Math.min(1_000_000, (await stat(path)).size))
        const line = text && lineWith(text, wanted)
        if (line) out[path] = line
      } catch { /* It moved, or cannot be read. */ }
    }
  }))
  return out
}

// Copies into a folder and never writes over a file that is already there.
export async function copyInto(paths: string[], folder: string): Promise<{ copied: number; missed: string[] }> {
  let copied = 0
  const missed: string[] = []
  for (const path of paths) {
    const ext = extname(path), name = basename(path, ext)
    for (let i = 1; i < 1000; i++) {
      try {
        await copyFile(path, join(folder, i === 1 ? name + ext : `${name} ${i}${ext}`), constants.COPYFILE_EXCL)
        copied++
        break
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST' && i < 999) continue
        missed.push(path)
        break
      }
    }
  }
  return { copied, missed }
}

// The last look, so the page is full at once while a new look runs. Changes to files are left out of it.
const LAST = 'shelf-last.json'
export async function saveLast(dir: string, items: ArtifactItem[]): Promise<void> {
  const to = join(dir, LAST), part = `${to}.part`
  await writeFile(part, JSON.stringify(items.slice(0, 20_000).map((i) => ({ ...i, diff: null }))), { mode: 0o600 })
  await rename(part, to)
}
export async function readLast(dir: string): Promise<ArtifactItem[]> {
  try {
    const list: unknown = JSON.parse(await readFile(join(dir, LAST), 'utf8'))
    return Array.isArray(list) ? list.filter((i) => typeof i?.path === 'string' && typeof i.at === 'number' && typeof i.engine === 'string') : []
  } catch { return [] }
}
