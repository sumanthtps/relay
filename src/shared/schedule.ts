import type { ScheduledTask } from './types'

type When = Pick<ScheduledTask, 'every' | 'time' | 'day'>
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function nextRunAt(t: When, from: number): number {
  const d = new Date(from)
  if (t.every === 'hourly') {
    const min = Number(t.time.split(':')[1] ?? 0) || 0
    d.setMinutes(min, 0, 0)
    if (d.getTime() <= from) d.setHours(d.getHours() + 1)
    return d.getTime()
  }
  const [h, m] = t.time.split(':').map((x) => Number(x) || 0)
  d.setHours(h, m, 0, 0)
  if (d.getTime() <= from) d.setDate(d.getDate() + 1)
  if (t.every === 'weekdays') while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1)
  if (t.every === 'weekly') while (d.getDay() !== (t.day ?? 1)) d.setDate(d.getDate() + 1)
  return d.getTime()
}

// Every start between two times, at most 48 of them.
export function runsBetween(t: When, from: number, to: number): number[] {
  const out: number[] = []
  for (let at = nextRunAt(t, from); at <= to && out.length < 48; at = nextRunAt(t, at)) out.push(at)
  return out
}

export function repeats(t: When): string {
  if (t.every === 'hourly') return `Every hour at :${t.time.split(':')[1]}`
  if (t.every === 'weekly') return `${DAYS[t.day ?? 1]}s at ${t.time}`
  return `${t.every === 'weekdays' ? 'Weekdays' : 'Every day'} at ${t.time}`
}
