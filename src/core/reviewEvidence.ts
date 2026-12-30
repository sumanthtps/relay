import { closeSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { parseDiff } from '../shared/reviewDiff'
import { nameChanges, type NameChange } from '../shared/reviewFacts'

export interface CodeNeed { file: string | null; line: number | null; search: string | null }
export interface CodeSource { read: (path: string) => string[] | null; search: (text: string) => string[]; whole?: boolean }

export const SECRET = /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|\.npmrc|\.netrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx|keystore)|credentials[^/]*)$/i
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
    whole: true,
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

export function gather(source: CodeSource, needs: CodeNeed[], budget: number): string {
  const files = new Map<string, number[]>(), searches: string[] = [], seen = new Set<string>()
  for (const { file, line, search } of needs) {
    if (file && source.read(file)) files.set(file, [...(files.get(file) ?? []), line ?? 1])
    else if (file && !seen.has(file)) { seen.add(file); searches.push(`${file}: this file could not be opened.`) }
    if (search && !seen.has(search)) {
      seen.add(search)
      searches.push(`Search for "${search.slice(0, 120)}":\n${source.search(search).join('\n') || 'Nothing found.'}`)
    }
  }
  // Every place that was asked for is shown. When there are many, each gets a narrower view.
  const views = (reach: number) => [...files].flatMap(([file, wanted]) => {
    const lines = source.read(file)!, spans: [number, number][] = []
    for (const line of [...wanted].sort((a, b) => a - b)) {
      const from = lines.length <= reach * 3 ? 1 : Math.max(1, line - reach), to = lines.length <= reach * 3 ? lines.length : Math.min(lines.length, line + reach), last = spans.at(-1)
      if (from > lines.length) continue
      if (last && from <= last[1] + 5) last[1] = Math.max(last[1], to)
      else spans.push([from, to])
    }
    return spans.map(([from, to]) => `${file}, lines ${from} to ${to} of ${lines.length}:\n${lines.slice(from - 1, to).map((x, i) => `${from + i} ${x.slice(0, 240)}`).join('\n')}`)
  })
  const size = (list: string[]) => list.reduce((n, x) => n + x.length + 2, 0)
  let sections = views(90)
  for (const reach of [60, 40, 25, 12]) if (size(sections) > budget * 0.85) sections = views(reach)
  let left = budget
  return [...sections, ...searches].filter((section) => section.length <= left && ((left -= section.length + 2), true)).join('\n\n')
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
    whole: sources.every((s) => s.source.whole),
    read: (path) => { const at = sources.find((s) => path.startsWith(s.prefix)); return at ? at.source.read(path.slice(at.prefix.length)) : null },
    search: (text) => sources.flatMap(({ prefix, source }) => source.search(text).map((hit) => hit.split('\n').map((x) => prefix + x).join('\n'))).slice(0, 20)
  }
}

export interface NameUse extends NameChange { at: { file: string; line: number; text: string }[] }

// Other code that still names something this change took away or changed. Places the change already touches are left out for changed names.
export function leftBehind(source: CodeSource, diff: string): NameUse[] {
  if (!source.whole) return []
  const touched = new Set(parseDiff(diff).keys())
  return nameChanges(diff).flatMap((change) => {
    const whole = new RegExp(`(?<![\\w$])${change.name.replace(/\$/g, '\\$')}(?![\\w$])`)
    const at = source.search(change.name).flatMap((hit) => {
      const m = /^(.*?):(\d+): (.*)$/.exec(hit.split('\n', 1)[0]!)
      return m && whole.test(m[3]!) && !/^\s*(?:\/\/|#|\*)/.test(m[3]!) && (change.how === 'gone' || !touched.has(m[1]!)) ? [{ file: m[1]!, line: Number(m[2]), text: m[3]! }] : []
    })
    return at.length ? [{ ...change, at: at.slice(0, 6) }] : []
  })
}
