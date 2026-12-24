// Days are 'YYYY-MM-DD' and times are 'HH:MM', as the browser's own fields write them.
const two = (n: number) => String(n).padStart(2, '0')
export const dayKey = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
// Noon keeps the day right when the clocks change.
export const dayOf = (key: string): Date => { const [y, m, d] = key.split('-').map(Number); return new Date(y!, m! - 1, d!, 12) }
export const addDays = (key: string, n: number): string => { const d = dayOf(key); d.setDate(d.getDate() + n); return dayKey(d) }
// The 31st moved to a shorter month becomes its last day.
export function addMonths(key: string, n: number): string {
  const d = dayOf(key), day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  return dayKey(d)
}
// Whole weeks from Monday that cover the month `key` is in.
export function monthDays(key: string): string[] {
  const d = dayOf(key), first = new Date(d.getFullYear(), d.getMonth(), 1, 12), lead = (first.getDay() + 6) % 7
  const count = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return Array.from({ length: Math.ceil((lead + count) / 7) * 7 }, (_, i) => addDays(dayKey(first), i - lead))
}
export const halfHours = Array.from({ length: 48 }, (_, i) => `${two(i >> 1)}:${i % 2 ? '30' : '00'}`)
// Reads 16:00, 4pm, 4.30 pm, 930 and 9.
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2})[:.\s]?(\d{2})?\s*(?:([ap])\.?\s?m?\.?)?$/i.exec(text.trim())
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2] ?? 0), half = m[3]?.toLowerCase()
  if (half && (h < 1 || h > 12)) return null
  if (half) h = h % 12 + (half === 'p' ? 12 : 0)
  return h < 24 && min < 60 ? `${two(h)}:${two(min)}` : null
}
