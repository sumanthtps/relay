import type { DLine } from '../../../shared/reviewDiff'
import type { CodeFix } from '../../../core/codereview'

export const ROW = 21
export interface Row { key: string; t: ' ' | '+' | '-' | 'gap' | 'new'; o: number | null; n: number | null; text: string; old?: boolean; cut?: boolean }

export function rowsOf(hunks: DLine[][], fixes: { id: string; fix: CodeFix }[] = [], fresh?: number[]): Row[] {
  const isNew = fresh && new Set(fresh), out: Row[] = []
  hunks.forEach((hunk, h) => {
    if (h) out.push({ key: `gap${h}`, t: 'gap', o: null, n: null, text: '' })
    hunk.forEach((line, i) => {
      const fix = line.n !== null ? fixes.find((x) => line.n! >= x.fix.from && line.n! <= x.fix.to) : undefined
      out.push({ key: `${h}:${i}`, ...line, old: isNew && line.t !== ' ' ? !(line.n !== null && isNew.has(line.n)) : undefined, cut: !!fix })
      if (fix && line.n === fix.fix.to && fix.fix.code) fix.fix.code.split('\n').forEach((text, k) => out.push({ key: `${fix.id}:${k}`, t: 'new', o: null, n: null, text }))
    })
  })
  return out
}

// Where a line sits among the rows. A line the diff does not show goes to the nearest one before it.
export function rowAt(rows: Row[], line: number | null, side: 'LEFT' | 'RIGHT' = 'RIGHT'): number {
  if (line === null) return 0
  let best = 0
  rows.forEach((row, i) => { const n = side === 'LEFT' ? row.o : row.n; if (n !== null && n <= line) best = i })
  return best
}
