import type { DLine } from './reviewDiff'
import type { CodeFix } from '../core/codereview'

export const ROW = 21
export interface Row { key: string; t: ' ' | '+' | '-' | 'gap' | 'new'; o: number | null; n: number | null; text: string; old?: boolean; cut?: boolean; gap?: number }
// The whole file, and how many unchanged lines are showing in each gap between changes.
export interface More { lines: string[]; open: Record<number, number> }
export const STEP = 20

export function rowsOf(hunks: DLine[][], fixes: { id: string; fix: CodeFix }[] = [], fresh?: number[], more?: More): Row[] {
  const isNew = fresh && new Set(fresh), out: Row[] = []
  let n = 0, o = 0
  const put = (line: DLine) => {
    const fix = line.n !== null ? fixes.find((x) => line.n! >= x.fix.from && line.n! <= x.fix.to) : undefined
    out.push({ key: `${line.o ?? ''}:${line.n ?? ''}`, ...line, old: isNew && line.t !== ' ' ? !(line.n !== null && isNew.has(line.n)) : undefined, cut: !!fix })
    if (fix && line.n === fix.fix.to && fix.fix.code) fix.fix.code.split('\n').forEach((text, k) => out.push({ key: `${fix.id}:${k}`, t: 'new', o: null, n: null, text }))
    n = line.n ?? n
    o = line.o ?? o
  }
  const plain = (from: number, to: number) => { const shift = o - n; for (let i = from; i <= to; i++) put({ t: ' ', o: i + shift, n: i, text: more!.lines[i - 1] ?? '' }) }
  const changed = hunks.some((hunk) => hunk.some((line) => line.t !== '+')) && hunks.some((hunk) => hunk.some((line) => line.n !== null))
  hunks.forEach((hunk, h) => {
    const start = hunk.find((line) => line.n !== null)?.n ?? n + 1, hidden = start - n - 1, open = Math.min(hidden, more?.open[h] ?? 0)
    if (hidden > open) out.push({ key: `gap${h}`, t: 'gap', o: null, n: null, text: '', gap: h })
    if (open > 0) plain(start - open, start - 1)
    hunk.forEach(put)
  })
  if (!changed) return out
  const left = more ? more.lines.length - n - (more.lines.at(-1) === '' ? 1 : 0) : 1, open = Math.min(left, more?.open[hunks.length] ?? 0)
  if (open > 0) plain(n + 1, n + open)
  if (left > open) out.push({ key: `gap${hunks.length}`, t: 'gap', o: null, n: null, text: '', gap: hunks.length })
  return out
}

// Where a line sits among the rows. A line the diff does not show goes to the nearest one before it.
export function rowAt(rows: Row[], line: number | null, side: 'LEFT' | 'RIGHT' = 'RIGHT'): number {
  if (line === null) return 0
  let best = 0
  rows.forEach((row, i) => { const n = side === 'LEFT' ? row.o : row.n; if (n !== null && n <= line) best = i })
  return best
}
