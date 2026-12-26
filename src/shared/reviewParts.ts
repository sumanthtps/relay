import { splitDiffByFile } from './reviewDiff'
import type { FileKind } from './reviewRisk'

export const PART_SIZE = 90_000
export const MAX_PARTS = 8
export interface ReviewPart { paths: string[]; diff: string; code: boolean }

// Cuts one file into pieces a reviewer can take in, each with its own header and true line numbers.
export function splitFile(diff: string, max: number): string[] {
  if (diff.length <= max) return [diff]
  const at = diff.search(/^@@ /m)
  if (at < 0) return [diff]
  const head = diff.slice(0, at), out: string[] = []
  let body = ''
  const push = () => { if (body) out.push(head + body); body = '' }
  for (const hunk of diff.slice(at).split(/(?=^@@ -\d)/m)) {
    const lines = hunk.replace(/\n$/, '').split('\n'), m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(lines[0]!)
    if (!m) { body += hunk; continue }
    let old = Number(m[1]), now = Number(m[2]), rows: string[] = [], size = 0
    const close = () => {
      if (!rows.length) return
      const o = rows.filter((r) => r[0] === '-' || r[0] === ' ' || r === '').length, n = rows.filter((r) => r[0] === '+' || r[0] === ' ' || r === '').length
      const text = `@@ -${old},${o} +${now},${n} @@${m[3]}\n${rows.join('\n')}\n`
      if (body.length + text.length + head.length > max) push()
      body += text
      old += o; now += n; rows = []; size = 0
    }
    for (const line of lines.slice(1)) {
      // One endless line, such as packed code, is shortened. Nobody can review it.
      const row = line.length > 4000 ? line.slice(0, 4000) + ' [line cut]' : line
      if (size + row.length > max - head.length - 200) close()
      rows.push(row); size += row.length + 1
    }
    close()
  }
  push()
  return out
}

// Risky files go first. With split, tests, docs and generated files are kept apart from the code.
export function planParts(diff: string, rated: { path: string; kind: FileKind; order: number }[], { max = PART_SIZE, most = MAX_PARTS, split = false } = {}): { parts: ReviewPart[]; left: string[] } {
  const rank = new Map(rated.map((f) => [f.path, f]))
  const files = splitDiffByFile(diff).sort((a, b) => (rank.get(a.path)?.order ?? 1e9) - (rank.get(b.path)?.order ?? 1e9))
  const pack = (group: typeof files, code: boolean) => {
    const parts: ReviewPart[] = []
    for (const file of group) for (const piece of splitFile(file.diff, max)) {
      const last = parts.at(-1)
      if (last && last.diff.length + piece.length <= max) { last.diff += piece; if (!last.paths.includes(file.path)) last.paths.push(file.path) }
      else parts.push({ paths: [file.path], diff: piece, code })
    }
    return parts
  }
  const isCode = (path: string) => !['test', 'quiet'].includes(rank.get(path)?.kind ?? 'normal')
  const whole = files.reduce((n, f) => n + f.diff.length, 0) <= max
  const all = whole && !split ? pack(files, true) : [...pack(files.filter((f) => isCode(f.path)), true), ...pack(files.filter((f) => !isCode(f.path)), false)]
  return { parts: all.slice(0, most), left: [...new Set(all.slice(most).flatMap((p) => p.paths))] }
}
