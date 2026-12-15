import { createReadStream, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { createZstdDecompress } from 'node:zlib'
import type { ArtifactItem, EngineId } from '../shared/types'

function* files(root: string, depth = Infinity): Generator<string> {
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name)
      if (entry.isDirectory() && depth > 0 && !entry.name.endsWith('.app') && !['.git','node_modules'].includes(entry.name)) yield* files(path, entry.name === 'outputs' ? Infinity : depth - 1)
      else if (entry.isFile()) yield path
    }
  } catch { /* A history folder can disappear during a scan. */ }
}

export async function readArtifacts(file: string, engine: EngineId, mtime: number): Promise<ArtifactItem[]> {
  const found = new Map<string, ArtifactItem>()
  const calls = new Map<string, string>()
  let cwd = ''
  let nativeId = basename(file).replace(/\.jsonl(\.zst)?$/, '')
  let at = mtime
  const add = (raw: unknown, diff?: string) => {
    if (typeof raw !== 'string' || !raw || raw.includes('\0') || (!cwd && !isAbsolute(raw))) return
    const path = resolve(cwd, raw)
    const id = `${engine}:${nativeId}:${path}`
    found.set(path, { id, engine, native: true, sessionId: nativeId, sessionTitle: basename(cwd) || 'Local session', path, at, kind: diff ? 'diff' : 'file', diff: diff?.slice(0, 12000) ?? null })
  }
  function links(text: unknown) {
    if (typeof text !== 'string') return
    for (const match of text.matchAll(/\]\(<?(?:file:\/\/)?(\/[^)\n>]+)>?\)/g)) {
      try {
        const path = decodeURIComponent(match[1])
        if (statSync(path).isFile()) add(path)
      } catch { /* Ignore missing or malformed links. */ }
    }
  }
  const stream = createReadStream(file)
  const input = file.endsWith('.zst') ? stream.pipe(createZstdDecompress()) : stream
  if (input !== stream) stream.on('error', (e) => input.destroy(e))
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (engine === 'codex' && !/session_meta|patch_apply_end|FileChange|ImageGeneration|task_complete|turn_context/.test(line.slice(0, 600))) continue
      let o
      try { o = JSON.parse(line) } catch { continue }
      if (!o || typeof o !== 'object') continue
      at = Date.parse(o.timestamp) || mtime
      if (engine === 'claude') {
        if (o.cwd) cwd = o.cwd
        if (o.sessionId) nativeId = o.sessionId
        const blocks = o.message?.content
        if (Array.isArray(blocks)) for (const b of blocks) {
          if (b?.type === 'tool_use' && ['Write','Edit','MultiEdit','NotebookEdit'].includes(b.name)) calls.set(b.id, b.input?.file_path ?? b.input?.notebook_path)
          if (b?.type === 'tool_result' && !b.is_error) add(calls.get(b.tool_use_id))
          if (o.type === 'assistant' && b?.type === 'text') links(b.text)
        }
        const r = o.toolUseResult
        if (r?.filePath && !r.error && !r.isError) add(r.filePath)
        if (Array.isArray(r?.bashEditDiff?.files)) for (const f of r.bashEditDiff.files) add(f.filePath)
      } else {
        const p = o.payload ?? {}
        if (o.type === 'session_meta') nativeId = p.id ?? p.session_id ?? nativeId
        if (['session_meta', 'turn_context'].includes(o.type) && p.cwd) cwd = p.cwd
        if (o.type !== 'event_msg') continue
        if (p.type === 'task_complete') links(p.last_agent_message)
        const item = p.type === 'item_completed' ? p.item : p
        if (!item || item.success === false || /fail|declin|cancel/i.test(item.status)) continue
        if (item.type === 'ImageGeneration') add(item.saved_path ?? item.path)
        if (!['patch_apply_end','FileChange'].includes(item.type)) continue
        for (const [key, change] of Object.entries<any>(item.changes ?? {})) {
          const path = change.path ?? key
          if (change.type === 'delete') found.delete(resolve(cwd, path))
          else add(change.move_path ?? path, change.unified_diff ?? change.diff)
        }
      }
    }
  } finally { lines.close(); stream.destroy(); input.destroy() }
  return [...found.values()]
}

// The cache lives only in the background worker. Never copy transcripts to Relay.
const cache = new Map<string, { mtime: number; items: ArtifactItem[] }>()
export async function scanArtifacts(home = homedir(), progress?: (n: number, total: number) => void, includeDocuments = false) {
  const roots: [string, EngineId][] = [
    [join(home, '.claude', 'projects'), 'claude'],
    [join(home, '.codex', 'sessions'), 'codex'],
    [join(home, '.codex', 'archived_sessions'), 'codex']
  ]
  const sources = roots.flatMap(([root, engine]) => [...files(root)].filter((f) => /\.jsonl(\.zst)?$/.test(f)).map((file) => ({ engine, file })))
  let skipped = 0
  const items: ArtifactItem[] = []
  for (const [i, {file, engine}] of sources.entries()) {
    if (i % 5 === 0) progress?.(i, sources.length)
    try {
      const mtime = statSync(file).mtimeMs
      if (cache.get(file)?.mtime !== mtime) cache.set(file, { mtime, items: await readArtifacts(file, engine, mtime) })
      items.push(...cache.get(file)!.items)
    } catch { skipped++ }
  }
  // Codex also creates deliverables via shell commands without a patch event.
  for (const path of includeDocuments ? files(join(home, 'Documents', 'Codex'), 3) : []) {
    if (!path.includes('/outputs/') || basename(path).startsWith('.') || path.includes('.app/') || path.includes('/node_modules/')) continue
    try {
      items.push({ id: 'output:' + path, path, at: statSync(path).mtimeMs, engine: 'codex', native: true, sessionId: '', sessionTitle: 'Codex outputs', kind: 'file', diff: null })
    } catch { skipped++ }
  }
  return { items, skipped, scanned: sources.length }
}

export type ClaudeImport = { path: string; at: number }

export function mergeArtifacts(items: ArtifactItem[], imports: ClaudeImport[] = []): ArtifactItem[] {
  const unique = new Map<string, ArtifactItem>()
  for (const item of items) {
    const key = item.engine + ':' + item.path
    const prev = unique.get(key)
    if (!prev) unique.set(key, item)
    else {
      const [newer, older] = item.at > prev.at ? [item, prev] : [prev, item]
      // Keep the chat shortcut even when the latest change is in native history.
      unique.set(key, newer.native && !older.native ? { ...older, at: newer.at, diff: newer.diff ?? older.diff } : newer)
    }
  }
  for (const { path, at } of imports) {
    const id = 'claude:' + path
    const prev = unique.get(id)
    unique.set(id, prev ? { ...prev, at: Math.max(at, prev.at), imported: true } : {
      id, path, at, imported: true, engine: 'claude', native: true, sessionId: '', sessionTitle: 'Claude export', kind: 'file', diff: null
    })
  }
  return [...unique.values()].sort((a, b) => b.at - a.at)
}
