import { describe, expect, it } from 'vitest'
import { whoWrote, withWrote, wroteOf } from '../src/core/lines'

const diff = (body: string) => `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,9 +1,9 @@\n${body}\n`

describe('which thread wrote a line', () => {
  const a = wroteOf('a', 1, diff(' start\n+function total() {\n+  return sum(items)\n+}\n end'))!
  const b = wroteOf('b', 2, diff(' function total() {\n-  return sum(items)\n+  return sum(items) + tax\n }'))!

  it('is the newest one whose line is still there', () => {
    const { planIds, of } = whoWrote('start\nfunction total() {\n  return sum(items) + tax\n}\nend', [a, b])
    expect(of.map((x) => x === null ? null : planIds[x])).toEqual([null, 'a', 'b', 'a', null])
  })

  it('needs a neighbour for a line that could be anyone’s, and forgets edited lines', () => {
    expect(whoWrote('if (x) {\n  y\n}', [a]).of).toEqual([null, null, null])
    expect(whoWrote('other\n\tfunction total() {\nelse', [a]).of).toEqual([null, 0, null])
    expect(whoWrote('function totals() {', [a]).of).toEqual([null])
  })

  it('gives an empty line to the chat around it, and keeps a limited history', () => {
    const c = wroteOf('c', 3, diff('+first long line here\n+\n+second long line here'))!
    expect(whoWrote('first long line here\n\nsecond long line here\n\nx', [c]).of).toEqual([0, 0, 0, null, null])
    expect(wroteOf('d', 4, diff('-gone'))).toBeNull()
    expect(withWrote(Array.from({ length: 80 }, (_, i) => ({ ...a, at: i })), [c]).length).toBe(60)
  })
})
