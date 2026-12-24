import { dateKey, type DiaItem, type DiaState, type Meeting, type Repeat } from './dia'

// Planning a day by the hour, with no model: what is on it, what is free, and what fits.
const minute = 60000
const hour = 60 * minute
export const usual = 30
type Day = Pick<DiaState, 'settings' | 'items' | 'meetings'>
const same = (a: number, b: number) => dateKey(new Date(a)) === dateKey(new Date(b))
const at = (day: number, time: string) => { const [h, m] = time.split(':').map(Number); return new Date(day).setHours(h, m, 0, 0) }
export const timed = (t?: number) => t !== undefined && t !== new Date(t).setHours(23, 59, 0, 0)

export const repeatWords: Record<Repeat, string> = { day: 'Every day', weekday: 'Every weekday', week: 'Every week', month: 'Every month', year: 'Every year' }
// The first time after now that this comes round again.
export function nextTime(due: number, repeat: Repeat, now: number, day = new Date(due).getDate()): number {
  const from = new Date(due), today = new Date(now).setHours(23, 59, 59, 999), next = new Date(due)
  for (let n = 1; n < 5000; n++) {
    if (repeat === 'month' || repeat === 'year') {
      const month = from.getMonth() + (repeat === 'month' ? n : n * 12), last = new Date(from.getFullYear(), month + 1, 0).getDate()
      next.setTime(+new Date(from.getFullYear(), month, Math.min(day, last), from.getHours(), from.getMinutes()))
    } else next.setTime(+new Date(from.getFullYear(), from.getMonth(), from.getDate() + n * (repeat === 'week' ? 7 : 1), from.getHours(), from.getMinutes()))
    if (repeat === 'weekday' && (next.getDay() === 0 || next.getDay() === 6)) continue
    if (+next > today) break
  }
  return +next
}

export interface Slot { id: string; start: number; end: number; title: string; meeting?: Meeting; item?: DiaItem }
// Meetings, and to-dos you gave a time. One that was put off past its time has lost it.
export function slots(state: Pick<Day, 'items' | 'meetings'>, day: number): Slot[] {
  const out: Slot[] = state.meetings.filter((m) => same(m.start, day) && m.end - m.start < 10 * hour).map((meeting) => ({ id: meeting.id, start: meeting.start, end: meeting.end, title: meeting.title, meeting }))
  for (const item of state.items) {
    const { start } = item
    if (item.status === 'archived' || start === undefined || !same(start, day) || (item.status === 'snoozed' && (item.until ?? 0) > start)) continue
    out.push({ id: item.id, start, end: start + (item.estimate ?? usual) * minute, title: item.title, item })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}
export function gaps(taken: { start: number; end: number }[], from: number, to: number) {
  const out: { from: number; to: number }[] = []
  let at = from
  for (const s of [...taken].sort((a, b) => a.start - b.start)) {
    if (s.start > at) out.push({ from: at, to: Math.min(s.start, to) })
    at = Math.max(at, s.end)
    if (at >= to) break
  }
  if (at < to) out.push({ from: at, to })
  return out.filter((g) => g.to - g.from >= 15 * minute)
}
export function hours(state: Day, day: number, now: number) {
  const round = 15 * minute, from = Math.max(at(day, state.settings.morning), same(day, now) ? Math.ceil(now / round) * round : 0), to = Math.max(at(day, state.settings.summary), at(day, state.settings.morning) + hour)
  const open = slots(state, day).filter((s) => s.item?.status !== 'done')
  return { from, to, free: from < to ? gaps(open, from, to) : [] }
}
// What this day should hold: due by then first, then whatever matters most. Work planned or due on a later day stays there.
export function waiting(state: Pick<Day, 'items'>, ordered: DiaItem[], day: number, now: number) {
  const end = new Date(day).setHours(23, 59, 59, 999), today = same(day, now), begin = new Date(day).setHours(0, 0, 0, 0)
  const placed = (i: DiaItem) => i.start !== undefined && (i.start >= new Date(now).setHours(0, 0, 0, 0))
  const due = (i: DiaItem) => i.due !== undefined && i.due <= end && (today || i.due >= begin)
  const ok = [...ordered, ...state.items.filter((i) => i.status === 'snoozed' && (i.until ?? 0) <= end)].filter((i) => !placed(i) && (i.due === undefined || due(i)))
  return [...ok.filter(due), ...ok.filter((i) => !due(i))]
}
export interface Placed { id: string; start: number; minutes: number }
// Fills free time in order of importance and leaves a third of it alone, because days never go to plan.
export function fit(state: Day, ordered: DiaItem[], day: number, now: number): Placed[] {
  const { free } = hours(state, day, now), out: Placed[] = []
  let left = free.reduce((sum, g) => sum + g.to - g.from, 0) * (2 / 3)
  for (const item of waiting(state, ordered, day, now)) {
    if (out.length === 6) break
    const minutes = item.estimate ?? usual, size = minutes * minute, gap = free.find((g) => g.to - g.from >= size)
    if (!gap || size > left) continue
    out.push({ id: item.id, start: gap.from, minutes })
    gap.from += Math.ceil(size / (15 * minute)) * 15 * minute
    left -= size
  }
  return out
}

// A to-do reminds you only at a time you chose yourself.
export function reminders(items: DiaItem[], now: number) {
  const on = items.filter((i) => (i.status === 'open' || i.status === 'snoozed') && i.dueOverride && timed(i.due) && i.reminded !== i.due)
  return {
    due: on.filter((i) => i.due! <= now && i.due! > now - 12 * hour),
    next: on.reduce<number | undefined>((soon, i) => (i.due! > now && (soon === undefined || i.due! < soon) ? i.due : soon), undefined)
  }
}
// Weekly, monthly and yearly to-dos show on the days they will come back. Daily ones would only fill the page.
export function comesBack(i: DiaItem, day: number) {
  if (!i.repeat || !i.due || i.status === 'done' || i.status === 'archived' || new Date(day).setHours(0, 0, 0, 0) <= i.due) return false
  const d = new Date(day), due = new Date(i.due), date = i.repeatDay ?? due.getDate()
  if (i.repeat === 'week') return d.getDay() === due.getDay()
  const falls = d.getDate() === Math.min(date, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())
  return falls && (i.repeat === 'month' || (i.repeat === 'year' && d.getMonth() === due.getMonth()))
}
export interface Thing { id: string; title: string; start?: number; meeting?: boolean; item?: DiaItem }
// Everything a day holds: what has a time first, then what is due, back, or comes round again.
export function things(state: Pick<Day, 'items' | 'meetings'>, day: number): Thing[] {
  const at = slots(state, day).filter((s) => s.item?.status !== 'done'), has = new Set(at.map((s) => s.id))
  const rest = state.items.filter((i) => (i.status === 'open' || i.status === 'snoozed') && !has.has(i.id) &&
    ((i.due !== undefined && same(i.due, day)) || (i.status === 'snoozed' && !i.due && i.until !== undefined && same(i.until, day)) || comesBack(i, day)))
  return [...at.map((s) => ({ id: s.id, title: s.title, start: s.start, meeting: !!s.meeting, item: s.item })), ...rest.map((item) => ({ id: item.id, title: item.title, item, start: timed(item.due) && same(item.due!, day) ? item.due : undefined }))]
}
export function moved(level: 'week' | 'month' | 'quarter', t: number, by: number) {
  const d = new Date(t)
  return level === 'week' ? +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * by) : +new Date(d.getFullYear(), d.getMonth() + (level === 'month' ? by : 3 * by), 1)
}
export function daysOf(level: 'week' | 'month', t: number) {
  const d = new Date(t), from = level === 'week' ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)) : new Date(d.getFullYear(), d.getMonth(), 1)
  const n = level === 'week' ? 7 : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return Array.from({ length: n }, (_, i) => +new Date(from.getFullYear(), from.getMonth(), from.getDate() + i))
}
