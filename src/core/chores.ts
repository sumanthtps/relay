import type { Chore } from '../shared/types'

// Things shown once in the browser, and pages to watch. Both run without a model until something changes.

export const choreName = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chore'

export function nextChore(c: Pick<Chore, 'every' | 'time' | 'day'>, from: number): number | null {
  if (!c.every) return null
  const [h, m] = c.time.split(':').map((x) => Number(x) || 0)
  const d = new Date(from)
  d.setHours(h!, m!, 0, 0)
  if (c.every === 'daily') {
    if (d.getTime() <= from) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  const on = (year: number, month: number) => new Date(year, month, Math.min(c.day ?? 1, new Date(year, month + 1, 0).getDate()), h, m).getTime()
  const now = on(d.getFullYear(), d.getMonth())
  return now > from ? now : on(d.getFullYear(), d.getMonth() + 1)
}

// Clocks, counters and the numbers of things to press change on every visit and mean nothing.
const steady = (text: string): string[] => text.split('\n')
  .map((l) => l.replace(/\[\d+ /g, '[').trim())
  .filter((l) => l && !/\b\d{1,2}:\d{2}:\d{2}\b|\b(just now|(seconds?|minutes?|hours?) ago)\b/i.test(l))

export function whatChanged(before: string, after: string): { added: string[]; gone: string[] } {
  const a = steady(before)
  const b = steady(after)
  const [had, has] = [new Set(a), new Set(b)]
  return { added: b.filter((l) => !had.has(l)).slice(0, 40), gone: a.filter((l) => !has.has(l)).slice(0, 40) }
}
