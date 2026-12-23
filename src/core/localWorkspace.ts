import { constants } from 'node:fs'
import { open, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'

const LIMIT = 12000
const TYPES = new Set('ts tsx js jsx mjs cjs py java kt go rs swift rb c cpp h cs css html sql md'.split(' '))
export type WorkspaceEdit = { id: string; expected: string; replacement: string }
export type BatchEditResult = { applied: Source[]; stopped: boolean }
export type Source = { id: string; name: string; source: string; canCheck: boolean; canUndo: boolean }

async function readSource(path: string) {
  if (await realpath(path) !== path) throw new Error('The selected file moved. Reattach it before continuing.')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = await file.stat()
    if (!st.isFile() || st.size > LIMIT) throw new Error('Choose a regular UTF-8 source file under 12 KB.')
    const buffer = Buffer.alloc(LIMIT + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > LIMIT) throw new Error('Choose a source file under 12 KB.')
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length))
    if (source.includes('\u0000')) throw new Error('Choose a UTF-8 text file.')
    return { source, mode: st.mode & 0o777, dev: st.dev, ino: st.ino, mtime: st.mtimeMs, ctime: st.ctimeMs }
  } finally { await file.close() }
}

function sameSnapshot(a: Awaited<ReturnType<typeof readSource>>, b: Awaited<ReturnType<typeof readSource>>) {
  return a.source === b.source && a.mode === b.mode && a.dev === b.dev && a.ino === b.ino && a.mtime === b.mtime && a.ctime === b.ctime
}

export async function readLocalAttachment(selected: string) {
  const path = await realpath(selected)
  if (!TYPES.has(extname(path).slice(1).toLowerCase()) && !/\.(txt|json|ya?ml|toml|csv)$/i.test(path)) {
    throw new Error(`Choose a UTF-8 text or source file for Ollama: ${basename(selected)}`)
  }
  return { name: basename(selected), text: (await readSource(path)).source }
}

export function localWorkspace() {
  // A user-selected file is the entire write scope; no renderer-supplied paths.
  type Attachment = { path: string; snapshot: Awaited<ReturnType<typeof readSource>>; previous?: string }
  const files = new Map<string, Attachment>()
  const editing = new Set<string>()
  let batchInProgress = false
  function find(id: string) {
    const file = files.get(id)
    if (!file) throw new Error('Choose the source file again.')
    return file
  }
  function info(id: string, file = find(id)): Source {
    return { id, name: basename(file.path), source: file.snapshot.source, canCheck: /\.(?:js|mjs|cjs)$/i.test(file.path), canUndo: file.previous !== undefined }
  }
  function validate(file: Attachment, expected: string, replacement: string) {
    if (typeof expected !== 'string' || expected !== file.snapshot.source ||
        typeof replacement !== 'string' || !replacement.trim() || replacement.includes('\u0000') ||
        Buffer.byteLength(replacement) > LIMIT) throw new Error('Invalid or stale patch. Pick the file again if it changed.')
  }
  async function write(id: string, file: Attachment, replacement: string, undo = false) {
    if (editing.has(file.path)) throw new Error('An edit for this file is in progress.')
    editing.add(file.path)
    const temp = join(dirname(file.path), '.relay-local-' + randomUUID())
    let created = false
    try {
      const current = await readSource(file.path)
      if (!sameSnapshot(current, file.snapshot)) {
        throw new Error('The file changed on disk. Reattach it before applying the patch.')
      }
      const handle = await open(temp, 'wx', 0o600)
      created = true
      try {
        await handle.writeFile(replacement, 'utf8')
        await handle.chmod(current.mode)
        await handle.sync()
      } finally { await handle.close() }
      const staged = await readSource(temp)
      const latest = await readSource(file.path)
      if (!sameSnapshot(latest, current)) throw new Error('The file changed on disk. Reattach it before applying the patch.')
      await rename(temp, file.path)
      created = false
      const written = await readSource(file.path)
      if (written.dev !== staged.dev || written.ino !== staged.ino ||
          written.source !== replacement || written.mode !== staged.mode || written.mtime !== staged.mtime) {
        throw new Error('The file changed during the write. Reattach it before continuing.')
      }
      file.snapshot = written
      file.previous = undo ? undefined : current.source
      return info(id, file)
    } finally {
      editing.delete(file.path)
      if (created) await rm(temp, { force: true }).catch(() => undefined)
    }
  }
  return {
    async add(selected: string): Promise<Source> {
      const path = await realpath(selected)
      if (!TYPES.has(extname(path).slice(1).toLowerCase())) throw new Error('Choose a supported source file.')
      const id = randomUUID()
      const snapshot = await readSource(path)
      if (files.size >= 20) files.delete(files.keys().next().value!)
      files.set(id, { path, snapshot })
      return info(id)
    },
    async apply(id: string, expected: string, replacement: string) {
      if (batchInProgress) throw new Error('Wait for the approved batch to finish.')
      const file = find(id)
      validate(file, expected, replacement)
      if (expected === replacement) return info(id)
      return write(id, file, replacement)
    },
    async applyBatch(root: string, edits: WorkspaceEdit[]): Promise<BatchEditResult> {
      if (batchInProgress || editing.size) throw new Error('Wait for the current file edits to finish.')
      if (!Array.isArray(edits) || edits.length < 2 || edits.length > 4) throw new Error('Choose two to four approved edits.')
      batchInProgress = true
      try {
        if (await realpath(root) !== root) throw new Error('Choose the project folder again.')
        const paths = new Set<string>()
        const batch = edits.map((edit) => {
          if (!edit || typeof edit.id !== 'string') throw new Error('Invalid batch entry.')
          const file = find(edit.id)
          const rel = relative(root, file.path)
          if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('Every edit must belong to the selected project folder.')
          validate(file, edit.expected, edit.replacement)
          if (edit.expected === edit.replacement || paths.has(file.path)) throw new Error('Each file needs one distinct edit.')
          paths.add(file.path)
          return { edit, file }
        })
        // Check every selected file before writing the first. The single-file
        // writer rechecks each snapshot immediately before replacement.
        for (const { file } of batch) {
          if (!sameSnapshot(await readSource(file.path), file.snapshot)) {
            throw new Error('A file changed on disk. No edits were written; reattach it and review again.')
          }
        }
        const applied: Source[] = []
        for (const { edit, file } of batch) {
          try { applied.push(await write(edit.id, file, edit.replacement)) }
          catch { return { applied, stopped: true } }
        }
        return { applied, stopped: false }
      } finally { batchInProgress = false }
    },
    async undo(id: string, expected: string) {
      if (batchInProgress) throw new Error('Wait for the approved batch to finish.')
      const file = find(id)
      if (typeof expected !== 'string' || expected !== file.snapshot.source || file.previous === undefined) {
        throw new Error('There is no matching checkpoint to undo.')
      }
      return write(id, file, file.previous, true)
    },
    async check(id: string, replacement: string) {
      const file = info(id)
      if (!file.canCheck) throw new Error('This syntax command supports .js, .mjs, and .cjs only.')
      if (typeof replacement !== 'string' || !replacement.trim() || Buffer.byteLength(replacement) > LIMIT) throw new Error('Invalid source for syntax checking.')
      // Parse via standard input; never execute submitted code or load project scripts, config or hooks.
      const inputType = /\.cjs$/i.test(file.name) ? ['--input-type=commonjs'] : /\.mjs$/i.test(file.name) ? ['--input-type=module'] : []
      return new Promise<{ ok: boolean; output: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ['--check', ...inputType], {
          shell: false, stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000,
          env: { ELECTRON_RUN_AS_NODE: '1' }
        })
        let output = ''
        const collect = (chunk: Buffer) => { output = (output + chunk.toString()).slice(0, 10000) }
        child.stdout.on('data', collect)
        child.stderr.on('data', collect)
        child.once('error', reject)
        child.once('close', (code, signal) => resolve({ ok: code === 0, output: output.trim() || (code === 0 ? 'Syntax check passed.' : `Syntax check ended (${signal ?? code}).`) }))
        child.stdin.on('error', () => undefined)
        child.stdin.end(replacement)
      })
    }
  }
}
