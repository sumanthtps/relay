import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'

const SKIP = new Set(['node_modules', 'dist', 'out', 'build', 'vendor', 'coverage', 'target', 'release'])
const TYPES = new Set(['.ts','.tsx','.js','.jsx','.mjs','.cjs','.py','.java','.kt','.go','.rs','.swift','.rb','.c','.cpp','.h','.cs','.css','.html','.sql','.md'])
const SECRET_NAME = /(?:secret|credential|password|passwd|private.?key|(?:^|[._-])(?:auth|token|oauth)(?:[._-]|$))/i
const SECRET_TEXT = /-----BEGIN [^-\r\n]*PRIVATE KEY-----|\b(?:sk-(?:proj-|ant-)?[\w-]{16,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,}|AKIA[0-9A-Z]{16})\b|\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\b['"]?\s*[:=]\s*['"][^'"\r\n]{8,}/i
const MAX_ENTRIES = 5000
const MAX_FILES = 180
const MAX_FILE_BYTES = 4096
const MAX_CONTEXT_BYTES = 8000
const MAX_SELECTION = 4

function eligible(name: string) {
  return !name.startsWith('.') && !SKIP.has(name.toLowerCase()) && !SECRET_NAME.test(name) &&
    !/[\u0000-\u001f\u007f]/.test(name)
}
function within(root: string, path: string) {
  const rel = relative(root, path)
  return !!rel && rel !== '..' && !rel.startsWith('..' + sep)
}

export async function repositoryContext(selected: string) {
  const root = await realpath(selected)
  const candidates: string[] = []
  const pending: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  let visited = 0
  let truncated = false
  while (pending.length && visited < MAX_ENTRIES && candidates.length < MAX_FILES) {
    const { dir, depth } = pending.shift()!
    if (await realpath(dir).catch(() => null) !== dir) continue
    const entries = await opendir(dir).catch(() => null)
    if (!entries) continue
    for await (const entry of entries) {
      if (++visited > MAX_ENTRIES || candidates.length >= MAX_FILES) break
      if (!eligible(entry.name) || entry.isSymbolicLink()) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < 4 && pending.length < 120) pending.push({ dir: path, depth: depth + 1 })
        else truncated = true
      }
      else if (entry.isFile() && TYPES.has(extname(entry.name).toLowerCase())) {
        candidates.push(relative(root, path).split(sep).join('/'))
      }
    }
  }
  candidates.sort((a,b)=>a.localeCompare(b))
  const allowed = new Set(candidates)
  return {
    root,
    name: basename(root) || 'Selected folder',
    files: candidates,
    limited: truncated || candidates.length >= MAX_FILES || visited >= MAX_ENTRIES,
    async preview(selection: string[]) {
      if (!Array.isArray(selection) || !selection.length || selection.length > MAX_SELECTION ||
          new Set(selection).size !== selection.length || selection.some((name) => typeof name !== 'string' || !allowed.has(name))) {
        throw new Error('Select up to four files from this folder’s list.')
      }
      let bytes = 0
      const files: Array<{name: string; text: string}> = []
      const skipped: Array<{name: string; reason: string}> = []
      for (const name of selection) {
        const path = join(root, ...name.split('/'))
        try {
          if (!within(root, path) || await realpath(path) !== path) throw new Error('File moved or linked outside the selected path.')
          const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
          try {
            const before = await handle.stat()
            if (!before.isFile() || before.nlink !== 1 || before.size > MAX_FILE_BYTES) throw new Error('Not a regular, unlinked file under 4 KiB.')
            const buf = Buffer.alloc(MAX_FILE_BYTES+1)
            let read = 0
            while (read < buf.length) {
              const result = await handle.read(buf, read, buf.length-read)
              if (!result.bytesRead) break
              read += result.bytesRead
            }
            if (read > MAX_FILE_BYTES || bytes + read > MAX_CONTEXT_BYTES) throw new Error('File or total context limit reached.')
            const after = await handle.stat()
            const current = await lstat(path)
            if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs ||
                !current.isFile() || current.dev !== after.dev || current.ino !== after.ino ||
                await realpath(path) !== path) throw new Error('File changed while reading.')
            const text = new TextDecoder('utf-8', {fatal:true}).decode(buf.subarray(0,read))
            if (text.includes('\u0000')) throw new Error('Not a UTF-8 text file.')
            if (SECRET_TEXT.test(text)) throw new Error('Possible credential in file.')
            files.push({name,text})
            bytes += read
          } finally { await handle.close() }
        } catch (e) {
          const reason = e instanceof Error && 'code' in e ? 'File no longer available.' : 'File blocked by the context safety or size filter.'
          skipped.push({name,reason})
        }
      }
      return {files,skipped}
    }
  }
}
