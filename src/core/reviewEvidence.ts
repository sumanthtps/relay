import { closeSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { parseDiff } from '../shared/reviewDiff'

export interface CodeNeed { file: string | null; line: number | null; search: string | null }
export interface CodeSource { read: (path: string) => string[] | null; search: (text: string) => string[] }

const SECRET = /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|\.npmrc|\.netrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx|keystore)|credentials[^/]*)$/i
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', 'target', '.venv', 'coverage', '.next'])
const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|mp[34]|mov|wasm|lock|map)$|\.min\.(js|css)$|(^|\/)package-lock\.json$/i

// Reads files inside one folder only: no links out of it, nothing that looks like a key.
export function folderSource(folder: string): CodeSource {
  const root = realpathSync(folder)
  let names: string[] | null = null
  const texts = new Map<string, string | null>()
  const text = (path: string): string | null => {
    if (texts.has(path)) return texts.get(path)!
    let value: string | null = null
    const full = resolve(root, path)
    try {
      if (full.startsWith(root + sep) && !SECRET.test(relative(root, full)) && lstatSync(full).isFile() && lstatSync(full).size < 1_500_000 && realpathSync(full).startsWith(root + sep)) {
        const fd = openSync(full, 'r'), head = Buffer.alloc(2000)
        try { readSync(fd, head, 0, 2000, 0) } finally { closeSync(fd) }
        if (!head.subarray(0, Math.min(2000, lstatSync(full).size)).includes(0)) value = readFileSync(full, 'utf8')
      }
    } catch { }
    texts.set(path, value)
    return value
  }
  const list = () => {
    if (names) return names
    names = []
    const walk = (dir: string) => {
      let rows: import('node:fs').Dirent[] = []
      try { rows = readdirSync(join(root, dir), { withFileTypes: true }) } catch { return }
      for (const row of rows) {
        if (names!.length >= 6000) return
        const path = dir ? `${dir}/${row.name}` : row.name
        if (row.isDirectory()) { if (!SKIP.has(row.name)) walk(path) }
        else if (row.isFile() && !BINARY.test(path) && !SECRET.test(path)) names!.push(path)
      }
    }
    walk('')
    return names
  }
  return {
    read: (path) => text(path)?.split('\n') ?? null,
    search: (want) => {
      const out: string[] = []
      if (want.trim().length < 3) return out
      for (const path of list()) {
        const value = text(path)
        if (!value?.includes(want)) continue
        let here = 0
        const lines = value.split('\n')
        for (const [i, line] of lines.entries()) if (line.includes(want)) {
          out.push(lines.slice(i, i + 3).map((x, n) => `${path}:${i + 1 + n}: ${x.trim().slice(0, 180)}`).join('\n'))
          if (++here === 3) break
        }
        if (out.length >= 14) break
      }
      return out
    }
  }
}

// Without a copy of the code, only the changed lines can be shown.
export function diffSource(diff: string): CodeSource {
  const files = parseDiff(diff)
  const rows = (path: string) => { const all: string[] = []; for (const hunk of files.get(path) ?? []) for (const row of hunk) if (row.n) all[row.n - 1] = row.text; return all }
  return {
    read: (path) => files.has(path) ? Array.from(rows(path), (x) => x ?? '[not in the change]') : null,
    search: (want) => want.trim().length < 3 ? [] : [...files.keys()].flatMap((path) => rows(path).flatMap((x, i) => x?.includes(want) ? [`${path}:${i + 1}: ${x.trim().slice(0, 180)}`] : []).slice(0, 3)).slice(0, 14)
  }
}

export function gather(source: CodeSource, needs: CodeNeed[], budget: number, seen = new Set<string>()): string {
  const spans = new Map<string, [number, number][]>()
  const searches: string[] = []
  for (const need of needs) {
    if (need.file) {
      const lines = source.read(need.file)
      if (!lines) { searches.push(`${need.file}: this file could not be opened.`); continue }
      const wide = lines.length <= 260
      const from = wide ? 1 : Math.max(1, (need.line ?? 1) - 90), to = wide ? lines.length : Math.min(lines.length, (need.line ?? 1) + 90)
      spans.set(need.file, [...(spans.get(need.file) ?? []), [from, to]])
    }
    if (need.search && !seen.has('?' + need.search)) {
      seen.add('?' + need.search)
      const found = source.search(need.search)
      searches.push(`Search for "${need.search.slice(0, 120)}":\n${found.join('\n') || 'Nothing found.'}`)
    }
  }
  const sections: string[] = []
  let left = budget
  const add = (section: string) => { if (section.length <= left) { sections.push(section); left -= section.length + 2 } }
  for (const [file, list] of spans) {
    const lines = source.read(file)!
    const joined: [number, number][] = []
    for (const [from, to] of list.sort((a, b) => a[0] - b[0])) { const last = joined.at(-1); if (last && from <= last[1] + 5) last[1] = Math.max(last[1], to); else joined.push([from, to]) }
    for (const [from, to] of joined) {
      const key = `${file}:${from}-${to}`
      if (seen.has(key)) continue
      seen.add(key)
      add(`${file}, lines ${from} to ${to} of ${lines.length}:\n${lines.slice(from - 1, to).map((x, i) => `${from + i} ${x.slice(0, 240)}`).join('\n')}`)
    }
  }
  for (const search of searches) add(search)
  return sections.join('\n\n')
}

// What a careful person would open first: the lines, the other place it names, and whoever mentions the file.
export function firstNeeds(findings: { file: string; line: number | null; sees?: { file: string; line: number | null } | null; look?: CodeNeed | null }[]): CodeNeed[] {
  const needs: CodeNeed[] = findings.flatMap((f) => [{ file: f.file, line: f.line, search: null }, ...(f.sees ? [{ file: f.sees.file, line: f.sees.line, search: null }] : []), ...(f.look ? [f.look] : [])])
  for (const file of new Set(findings.map((f) => f.file))) needs.push({ file: null, line: null, search: basename(file).length > 8 ? basename(file) : basename(file, extname(file)) })
  return needs
}

// In a review of several pull requests, each path starts with the one it belongs to.
export function joinSources(sources: { prefix: string; source: CodeSource }[]): CodeSource {
  return {
    read: (path) => { const at = sources.find((s) => path.startsWith(s.prefix)); return at ? at.source.read(path.slice(at.prefix.length)) : null },
    search: (text) => sources.flatMap(({ prefix, source }) => source.search(text).map((hit) => hit.split('\n').map((x) => prefix + x).join('\n'))).slice(0, 20)
  }
}
