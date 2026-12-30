import { parseDiff } from '../shared/reviewDiff'

// When a thread is merged, its new lines are remembered by what they say, so they are still found after they move.
export interface Wrote { planId: string; at: number; lines: string[]; near: string[] }

const KEEP = 60
const MOST = 20_000

function hash(s: string): string {
  let a = 5381, b = 52711
  for (let i = 0; i < s.length; i++) { const n = s.charCodeAt(i); a = (a * 33) ^ n; b = (b * 31) ^ n }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}
// Stands for what is above a file's first line.
const TOP = '\u0002'
const word = (s: string) => s.trim()
const pair = (a: string, b: string) => hash(`${word(a)}\n${word(b)}`)

export function wroteOf(planId: string, at: number, diff: string): Wrote | null {
  const lines = new Set<string>(), near = new Set<string>()
  for (const hunk of [...parseDiff(diff).values()][0] ?? []) {
    const now = hunk.filter((l) => l.t !== '-')
    now.forEach((l, i) => {
      if (l.t !== '+' || !word(l.text)) return
      lines.add(hash(word(l.text)))
      if (i) near.add(pair(now[i - 1]!.text, l.text))
      else if (l.n === 1) near.add(pair(TOP, l.text))
      if (i < now.length - 1) near.add(pair(l.text, now[i + 1]!.text))
    })
  }
  return lines.size && lines.size <= MOST ? { planId, at, lines: [...lines], near: [...near] } : null
}

export const withWrote = (had: Wrote[] | null, add: Wrote[]): Wrote[] => [...had ?? [], ...add].sort((a, b) => a.at - b.at).slice(-KEEP)

// The newest chat that wrote this line where it stands. A line like "}" needs a neighbour from the same chat to count.
export function whoWrote(text: string, records: Wrote[]): { planIds: string[]; of: (number | null)[] } {
  const newest = [...records].sort((a, b) => b.at - a.at).map((r) => ({ id: r.planId, lines: new Set(r.lines), near: new Set(r.near) }))
  const planIds = [...new Set(newest.map((r) => r.id))]
  const lines = text.split(/\r?\n/)
  const of = lines.map((l, i): number | null => {
    const own = word(l)
    if (!own) return null
    const h = hash(own)
    const mine = newest.filter((r) => r.lines.has(h))
    const hit = mine.find((r) => r.near.has(pair(i ? lines[i - 1]! : TOP, l)) || (i < lines.length - 1 && r.near.has(pair(l, lines[i + 1]!)))) ?? (own.length >= 16 ? mine[0] : undefined)
    return hit ? planIds.indexOf(hit.id) : null
  })
  // An empty line belongs to the chat around it.
  return { planIds, of: of.map((x, i) => x === null && !word(lines[i]!) && i && of[i - 1] === of[i + 1] ? of[i - 1]! : x) }
}
