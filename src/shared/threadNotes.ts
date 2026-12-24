import type { DLine } from './reviewDiff'

// A comment on lines of a thread's changes, kept until it is sent back.
export interface ThreadNote { id: string; file: string; side: 'LEFT' | 'RIGHT'; start: number; end: number; code: string; text: string }

const MAX_CODE = 12

const numberOf = (l: DLine, side: ThreadNote['side']) => side === 'LEFT' ? l.t === '-' ? l.o : null : l.n

export function linesAt(hunks: DLine[][], side: ThreadNote['side'], start: number, end: number): DLine[] {
  return hunks.flat().filter((l) => { const n = numberOf(l, side); return n !== null && n >= start && n <= end })
}

// Where the commented lines are now. The thread may have edited the file since.
export function placeNote(note: ThreadNote, hunks: DLine[][]): { start: number; end: number } | null {
  const rows = hunks.flatMap((h) => h.filter((l) => numberOf(l, note.side) !== null))
  const want = note.code.split('\n')
  let best: { start: number; end: number } | null = null
  for (let i = 0; i + want.length <= rows.length; i++) {
    if (!want.every((text, k) => rows[i + k]!.text === text)) continue
    const start = numberOf(rows[i]!, note.side)!, end = numberOf(rows[i + want.length - 1]!, note.side)!
    if (!best || Math.abs(start - note.start) < Math.abs(best.start - note.start)) best = { start, end }
  }
  return best
}

export function notesAsk(notes: ThreadNote[]): string {
  const where = (n: ThreadNote) => `${n.file}, ${n.side === 'LEFT' ? 'removed ' : ''}${n.start === n.end ? `line ${n.start}` : `lines ${n.start} to ${n.end}`}`
  const code = (n: ThreadNote) => { const l = n.code.split('\n'); return [...l.slice(0, MAX_CODE), ...(l.length > MAX_CODE ? ['…'] : [])].map((x) => `   | ${x}`).join('\n') }
  const sorted = [...notes].sort((a, b) => a.file.localeCompare(b.file) || a.start - b.start)
  return `${notes.length === 1 ? 'A comment' : `${notes.length} comments`} on your changes. Settle ${notes.length === 1 ? 'it' : 'each one'} in the code, or say why it should stay.\n\n${
    sorted.map((n, i) => `${i + 1}. ${where(n)}\n${code(n)}\n   ${n.text.trim().replace(/\n/g, '\n   ')}`).join('\n\n')}`
}
