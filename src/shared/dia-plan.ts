import { dateKey, type DiaItem, type DiaState, type Habit, type Meeting, type Repeat } from './dia'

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
export function nextTime(due: number, repeat: Repeat, now: number, day = new Date(due).getDate(), every = 1): number {
  const from = new Date(due), today = new Date(now).setHours(23, 59, 59, 999), next = new Date(due)
  for (let k = 1; k < 5000; k++) {
    const n = repeat === 'weekday' ? k : k * every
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
  const ok = [...ordered, ...state.items.filter((i) => i.status === 'snoozed' && !i.waiting && (i.until ?? 0) <= end)].filter((i) => !placed(i) && (i.due === undefined || due(i)))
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
  const on = items.filter((i) => (i.status === 'open' || i.status === 'snoozed') && i.dueOverride && timed(i.due) && i.reminded !== rings(i))
  return {
    due: on.filter((i) => rings(i) <= now && rings(i) > now - 12 * hour),
    next: on.reduce<number | undefined>((soon, i) => { const t = rings(i); return t > now && (soon === undefined || t < soon) ? t : soon }, undefined)
  }
}
export const rings = (i: Pick<DiaItem, 'due' | 'remind'>) => i.due! - (i.remind ?? 0) * minute
// Weekly, monthly and yearly to-dos show on the days they will come back. Daily ones would only fill the page.
export function comesBack(i: DiaItem, day: number) {
  if (!i.repeat || !i.due || i.fromDone || i.status === 'done' || i.status === 'archived' || new Date(day).setHours(0, 0, 0, 0) <= i.due) return false
  const d = new Date(day), due = new Date(i.due), date = i.repeatDay ?? due.getDate(), every = i.every ?? 1
  const apart = Math.round((+new Date(d.getFullYear(), d.getMonth(), d.getDate()) - +new Date(due.getFullYear(), due.getMonth(), due.getDate())) / 86400000)
  const months = (d.getFullYear() - due.getFullYear()) * 12 + d.getMonth() - due.getMonth()
  if (i.repeat === 'day') return every > 1 && apart % every === 0
  if (i.repeat === 'week') return apart % (7 * every) === 0
  if (months % (i.repeat === 'year' ? 12 * every : every)) return false
  const falls = d.getDate() === Math.min(date, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())
  return falls && (i.repeat === 'month' || i.repeat === 'year')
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

const units: Record<Repeat, string> = { day: 'days', weekday: 'weekdays', week: 'weeks', month: 'months', year: 'years' }
export const repeats = (i: Pick<DiaItem, 'repeat' | 'every' | 'fromDone'>) => !i.repeat ? ''
  : ((i.every ?? 1) > 1 ? `Every ${i.every} ${units[i.repeat]}` : repeatWords[i.repeat]) + (i.fromDone ? ', once done' : '')

// Puts a week's to-dos on its days: the most important first, each on the least busy day that is still in time.
export function spread(state: Day, ordered: DiaItem[], days: number[], now: number): Placed[] {
  const today = new Date(now).setHours(0, 0, 0, 0), out: Placed[] = []
  const open = days.map((d) => d + 12 * hour).filter((d) => d >= today && (state.settings.weekends || ![0, 6].includes(new Date(d).getDay()))).map((day) => {
    const { free } = hours(state, day, now), room = free.reduce((sum, g) => sum + g.to - g.from, 0) * (2 / 3)
    return { day, free, room, load: 0, n: 0 }
  })
  const last = open.at(-1)
  if (!last) return out
  for (const item of ordered) {
    if (item.status !== 'open' || (item.start !== undefined && item.start >= today) || (item.due !== undefined && item.due > new Date(last.day).setHours(23, 59, 59, 999))) continue
    const minutes = item.estimate ?? usual, size = minutes * minute, late = item.due !== undefined && item.due < now
    const can = open.filter((d) => d.n < 5 && d.load + size <= d.room && d.free.some((g) => g.to - g.from >= size) && (late || item.due === undefined || new Date(d.day).setHours(0, 0, 0, 0) <= item.due))
    const best = late ? can[0] : can.reduce<(typeof open)[number] | undefined>((a, b) => (!a || b.load / b.room < a.load / a.room ? b : a), undefined)
    if (!best) continue
    const gap = best.free.find((g) => g.to - g.from >= size)!
    if (item.due !== undefined && !late && gap.from + size > item.due) continue
    out.push({ id: item.id, start: gap.from, minutes })
    gap.from += Math.ceil(size / (15 * minute)) * 15 * minute
    best.load += size
    best.n++
  }
  return out
}
// Minutes already taken on a day.
export const load = (state: Pick<Day, 'items' | 'meetings'>, day: number) => slots(state, day).filter((s) => s.item?.status !== 'done').reduce((n, s) => n + (s.end - s.start) / minute, 0)

export interface Clash { from: number; to: number; a?: Slot; b?: Slot }
// Two things at once, and meetings that run on for three hours with no break between them.
export function clashes(list: Slot[]): Clash[] {
  const on = list.filter((s) => s.item?.status !== 'done'), out: Clash[] = []
  on.forEach((a, n) => { for (const b of on.slice(n + 1)) if (b.start < a.end) out.push({ from: b.start, to: Math.min(a.end, b.end), a, b }) })
  let from = 0, to = 0, count = 0
  const close = () => { if (count > 1 && to - from >= 3 * hour) out.push({ from, to }) }
  for (const m of on.filter((s) => s.meeting && !s.meeting.alone)) {
    if (count && m.start - to < 5 * minute) { to = Math.max(to, m.end); count++ } else { close(); from = m.start; to = m.end; count = 1 }
  }
  close()
  return out.sort((a, b) => a.from - b.from)
}

// Meeting services only, so a link in someone's invite cannot pass for one.
const calls = /https:\/\/(?:(?:[\w-]+\.)*zoom\.us\/(?:j|my|s|w)\/|meet\.google\.com\/[a-z]|teams\.microsoft\.com\/(?:l\/meetup-join|meet)\/|teams\.live\.com\/meet\/|(?:[\w-]+\.)*webex\.com\/|whereby\.com\/|facetime\.apple\.com\/join)[^\s"'<>\\)\]]*/i
export const joinLink = (m: Meeting) => calls.exec([m.url, m.detail, m.notes].join('\n'))?.[0].replace(/&amp;/g, '&')
export function peopleIn(m: Meeting): string[] {
  try {
    const who = JSON.parse(m.detail).with
    return Array.isArray(who) ? who.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}
// What you wanted to bring up here: by the name of the meeting, or of someone in it.
export function raised(items: DiaItem[], m: Meeting) {
  const names = [m.title, m.who ?? '', ...peopleIn(m)].map((x) => x.toLowerCase()).filter(Boolean)
  const has = (name: string, want: string) => name === want || new RegExp(`(^|[^\\p{L}\\p{N}])${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(name)
  return items.filter((i) => (i.status === 'open' || i.status === 'snoozed') && i.raise && names.some((n) => has(n, i.raise!.toLowerCase())))
}

const back = (d: Date, n = 1) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)
const works = (h: Habit, d: Date) => !h.weekdays || (d.getDay() > 0 && d.getDay() < 6)
export const habitToday = (h: Habit, now: number) => works(h, new Date(now))
// Days in a row, up to today. Today counts once it is done and costs nothing until it is over.
export function streak(h: Habit, now: number) {
  const did = new Set(h.days)
  let d = new Date(now), n = 0
  if (!did.has(dateKey(d))) d = back(d)
  for (let k = 0; k < 800; k++, d = back(d)) {
    if (did.has(dateKey(d))) n++
    else if (works(h, d)) break
  }
  return n
}
export const daysLeft = (i: Pick<DiaItem, 'due'>, now: number) => Math.round((new Date(i.due!).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)
export const counting = (items: DiaItem[], now: number) => items.filter((i) => i.countdown && i.due && i.status !== 'done' && i.status !== 'archived' && daysLeft(i, now) >= 0).sort((a, b) => a.due! - b.due!)
const titled = (t: string) => t.trim().toLowerCase()
export function usually(took: Record<string, number[]> | undefined, title: string) {
  const all = [...(took?.[titled(title)] ?? [])].sort((a, b) => a - b)
  return all.length > 1 ? Math.max(5, Math.round(all[Math.floor(all.length / 2)] / 5) * 5) : undefined
}
export const longest = 4 * hour
// A clock left running overnight counts four hours at most.
export const worked = (i: Pick<DiaItem, 'spent' | 'timing'>, now: number) => (i.spent ?? 0) + (i.timing ? Math.max(0, Math.min(now - i.timing, longest)) : 0)
