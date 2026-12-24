import { describe, expect, it } from 'vitest'
import { parseDiff } from '../src/shared/reviewDiff'
import { linesAt, notesAsk, placeNote, type ThreadNote } from '../src/shared/threadNotes'
import { readWalk, walkAsk } from '../src/shared/walk'

const diff = (body: string, at = '-1,3 +1,4') => `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ ${at} @@\n${body}\n`
const hunks = (d: string) => [...parseDiff(d).values()][0]!
const first = diff(' one\n-two\n+TWO\n+extra\n three')
const note = (o: Partial<ThreadNote>): ThreadNote => ({ id: '1', file: 'src/a.ts', side: 'RIGHT', start: 2, end: 2, code: 'TWO', text: 'Keep this lower case.', ...o })

describe('comments on a thread’s changes', () => {
  it('reads the lines on each side', () => {
    expect(linesAt(hunks(first), 'RIGHT', 2, 3).map((l) => l.text)).toEqual(['TWO', 'extra'])
    expect(linesAt(hunks(first), 'LEFT', 1, 3).map((l) => l.text)).toEqual(['two'])
  })
  it('follows the lines when the file moves, and says when they are gone', () => {
    const moved = hunks(diff(' zero\n+new\n one\n-two\n+TWO\n three'))
    expect(placeNote(note({}), moved)).toEqual({ start: 4, end: 4 })
    expect(placeNote(note({ code: 'TWO\nextra', end: 3 }), hunks(first))).toEqual({ start: 2, end: 3 })
    expect(placeNote(note({ code: 'gone' }), moved)).toBeNull()
    expect(placeNote(note({ side: 'LEFT', code: 'two' }), hunks(first))).toEqual({ start: 2, end: 2 })
  })
  it('writes one message with every comment in order', () => {
    const text = notesAsk([note({ id: '2', start: 9, end: 10, code: 'x\ny', text: 'And this?\nTwice.' }), note({})])
    expect(text).toContain('2 comments on your changes')
    expect(text.indexOf('line 2')).toBeLessThan(text.indexOf('lines 9 to 10'))
    expect(text).toContain('   | x\n   | y\n   And this?\n   Twice.')
    expect(notesAsk([note({ side: 'LEFT' })])).toContain('removed line 2')
  })
})

describe('a walk through the changes', () => {
  const files = { files: [{ path: 'src/a.ts', added: 2, removed: 1, status: 'modified', diff: first }, { path: 'b.md', added: 0, removed: 0, status: 'modified', diff: '' }], added: 2, removed: 1 }
  it('gives the model numbered lines', () => {
    expect(walkAsk('T', 'a', 'b', files)).toContain('2\t+TWO')
  })
  it('drops places that are not in the changes and moves wrong lines to the nearest real one', () => {
    const walk = readWalk({ stops: [{ file: 'src/a.ts', line: 90, say: ' One. ' }, { file: 'nope.ts', line: 1, say: 'x' }, { file: 'src/a.ts', line: null, say: 'Two.' }, { file: 'src/a.ts', line: 1, say: '' }] }, 't', files)
    expect(walk).toEqual({ tree: 't', stops: [{ file: 'src/a.ts', line: 3, say: 'One.' }, { file: 'src/a.ts', line: 2, say: 'Two.' }], missed: ['b.md'] })
    expect(readWalk({ stops: [] }, 't', files)).toBeNull()
    expect(readWalk(null, 't', files)).toBeNull()
  })
})
