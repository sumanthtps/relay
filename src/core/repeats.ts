import { keywords } from './memory'

// Notices the same request coming back. All of this happens on this Mac, without a model.

const LOOSE = new Set('january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday today yesterday tomorrow week month year new next last again now here there please thanks can could would will just make get give need want some any all more'.split(' '))

export const gist = (text: string): string[] => keywords(text.slice(0, 600)).filter((w) => !LOOSE.has(w) && !/\d/.test(w)).map((w) => w.length > 4 ? w.replace(/([^s])s$/, '$1') : w)

export function alike(a: string[], b: string[]): boolean {
  if (a.length < 2 || b.length < 2) return false
  const both = a.filter((w) => b.includes(w)).length
  return both >= 2 && both / new Set([...a, ...b]).size >= 0.6
}

export function findRepeat(text: string, past: { text: string; at: number }[], refused: { words: string[]; n: number }[]): string[] | null {
  if (text.length > 600 || /^[/$]/.test(text.trim())) return null
  const now = gist(text)
  if (refused.some((r) => r.n >= 2 && alike(r.words, now))) return null
  const before = past.filter((p) => p.text.length <= 600 && alike(gist(p.text), now)).sort((a, b) => a.at - b.at)
  return before.length >= 2 ? [...before.slice(-2).map((p) => p.text), text] : null
}
