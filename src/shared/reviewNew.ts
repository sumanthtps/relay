import { splitDiffByFile } from './reviewDiff'

export interface NewPart { diff: string; files: string[]; lines: number }

const bodyOf = (diff: string) => { const at = diff.search(/^@@ /m); return at < 0 ? '' : diff.slice(at) }
const hunksOf = (diff: string) => bodyOf(diff).split(/(?=^@@ -\d)/m).filter(Boolean).map((hunk) => {
  const [top, ...rows] = hunk.replace(/\n$/, '').split('\n'), m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(top!)
  return { old: Number(m?.[1] ?? 0), now: Number(m?.[2] ?? 0), label: m?.[3] ?? '', rows }
})

// Finds rows that are new, and the places where rows went away.
function compare(before: string[], after: string[]): { fresh: Set<number>; gone: { at: number; row: string }[] } {
  let start = 0, a = before.length, b = after.length
  while (start < a && start < b && before[start] === after[start]) start++
  while (a > start && b > start && before[a - 1] === after[b - 1]) { a--; b-- }
  const n = a - start, m = b - start, fresh = new Set<number>(), gone: { at: number; row: string }[] = []
  // Two very large rewrites are not worth lining up. All of it counts as changed.
  const table = n * m <= 6_000_000 ? new Uint16Array((n + 1) * (m + 1)) : null
  if (table) for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i * (m + 1) + j] = before[start + i] === after[start + j] ? table[(i + 1) * (m + 1) + j + 1]! + 1 : Math.max(table[(i + 1) * (m + 1) + j]!, table[i * (m + 1) + j + 1]!)
  let i = 0, j = 0
  while (i < n || j < m) {
    if (table && i < n && j < m && before[start + i] === after[start + j]) { i++; j++ }
    else if (i < n && (j >= m || !table || table[(i + 1) * (m + 1) + j]! >= table[i * (m + 1) + j + 1]!)) { gone.push({ at: start + j, row: before[start + i]! }); i++ }
    else { fresh.add(start + j); j++ }
  }
  return { fresh, gone }
}

const changes = (row: string) => row[0] === '+' || row[0] === '-'

// Keeps only the parts of a change that differ from the last time it was read, with their true line numbers.
export function newPart(before: string, after: string, whole: (path: string) => boolean = () => false, around = 25): NewPart {
  const old = new Map(splitDiffByFile(before).map((f) => [f.path, f.diff])), files: string[] = []
  let diff = '', lines = 0
  for (const file of splitDiffByFile(after)) {
    const known = old.get(file.path)
    old.delete(file.path)
    const hunks = hunksOf(file.diff), rows = hunks.flatMap((h) => h.rows)
    const was = known === undefined ? [] : hunksOf(known).flatMap((h) => h.rows)
    const { fresh, gone } = known === file.diff ? { fresh: new Set<number>(), gone: [] } : compare(was, rows)
    const came = [...fresh].filter((i) => changes(rows[i]!)), went = gone.filter((g) => changes(g.row)).map((g) => g.at)
    const marks = [...came, ...went]
    const odd = !rows.length && known !== file.diff
    if (!marks.length && !odd && !whole(file.path)) continue
    files.push(file.path)
    lines += Math.max(came.length, went.length)
    if (known === undefined || odd || whole(file.path)) { diff += file.diff; continue }
    const keep = new Set(marks.flatMap((at) => Array.from({ length: around * 2 + 1 }, (_, k) => at - around + k)))
    let text = '', at = 0
    for (const hunk of hunks) {
      let { old, now } = hunk, piece: string[] = [], from = [old, now]
      const close = () => {
        if (piece.length) text += `@@ -${from[0]},${piece.filter((r) => r[0] !== '+' && r[0] !== '\\').length} +${from[1]},${piece.filter((r) => r[0] !== '-' && r[0] !== '\\').length} @@${hunk.label}\n${piece.join('\n')}\n`
        piece = []
      }
      for (const row of hunk.rows) {
        if (keep.has(at++)) { if (!piece.length) from = [old, now]; piece.push(row) } else close()
        if (row[0] !== '+' && row[0] !== '\\') old++
        if (row[0] !== '-' && row[0] !== '\\') now++
      }
      close()
    }
    diff += file.diff.slice(0, file.diff.search(/^@@ /m)) + text
  }
  for (const [path, was] of old) { files.push(path); lines += hunksOf(was).flatMap((h) => h.rows).filter(changes).length }
  return { diff, files, lines }
}
