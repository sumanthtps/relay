import { describe, expect, it } from 'vitest'
import { parseDiff } from '../src/shared/reviewDiff'
import { rowAt, rowsOf } from '../src/shared/reviewRows'

const file = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)
const diff = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -10,2 +10,3 @@\n line 10\n+line 11\n line 12\n@@ -40,3 +41,2 @@\n line 41\n-gone\n line 42\n`
const hunks = parseDiff(diff).get('a.ts')!

describe('reading rows', () => {
  it('shows unchanged lines around a change without moving any number', () => {
    expect(rowsOf(hunks).filter((r) => r.t === 'gap').map((r) => r.gap)).toEqual([0, 1, 2])
    const rows = rowsOf(hunks, [], undefined, { lines: file, open: { 0: 5, 1: 200, 2: 20 } })
    expect(rows.filter((r) => r.t === 'gap').map((r) => r.gap)).toEqual([0])
    expect(rows.filter((r) => r.n !== null).map((r) => r.n)).toEqual(Array.from({ length: 56 }, (_, i) => i + 5))
    expect(rows.every((r) => r.n === null || r.text === `line ${r.n}`)).toBe(true)
    expect(rows.find((r) => r.n === 30)?.o).toBe(29)
    expect(rows.find((r) => r.n === 50)?.o).toBe(50)
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
    expect(rows[rowAt(rows, 30)]?.text).toBe('line 30')
  })
  it('puts a fix after the lines it replaces', () => {
    const rows = rowsOf(hunks, [{ id: 'f', fix: { from: 11, to: 12, code: 'a\nb' } }])
    expect(rows.slice(1, 6).map((r) => [r.t, r.text, !!r.cut])).toEqual([[' ', 'line 10', false], ['+', 'line 11', true], [' ', 'line 12', true], ['new', 'a', false], ['new', 'b', false]])
  })
  it('offers nothing more in a new file', () => {
    expect(rowsOf(parseDiff('diff --git a/b.ts b/b.ts\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1,2 @@\n+a\n+b\n').get('b.ts')!).map((r) => r.t)).toEqual(['+', '+'])
  })
})
