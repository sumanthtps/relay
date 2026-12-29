import { slots, type Slot } from './dia-plan'
import { dateKey, period, planGoals, taskPriority, type Repeat, type DiaItem, type DiaState, type DigestItem, type Meeting, type Ref, type TaskCapture } from './dia'

// Everything the day page and the spoken summary work out from Dia's data, with no window and no model.
const minute = 60000
const hour = 60 * minute
type Day = Pick<DiaState, 'settings' | 'items' | 'meetings' | 'plans' | 'digest' | 'runs' | 'days'>

export const plain = (glance: string) => glance.replace(/\[\d+\|([^\]]*)\]/g, '$1')
// "needs [0|an owner]" becomes text, and a part that points at the first pick.
export function glanceParts(glance: string): { text: string; pick?: number }[] {
  const out: { text: string; pick?: number }[] = []
  let end = 0
  for (const m of glance.matchAll(/\[(\d+)\|([^\]]*)\]/g)) {
    if (m.index > end) out.push({ text: glance.slice(end, m.index) })
    out.push({ text: m[2], pick: Number(m[1]) })
    end = m.index + m[0].length
  }
  if (end < glance.length) out.push({ text: glance.slice(end) })
  return out
}
export const at = (day: number, time: string) => {
  const d = new Date(day), [h, m] = time.split(':').map(Number)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime()
}
export const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export const count = (n: number) => words[n] ?? String(n)
export const Count = (n: number) => count(n).replace(/^./, (c) => c.toUpperCase())
const sameDay = (a: number, b: number) => dateKey(new Date(a)) === dateKey(new Date(b))
// A due date with no time of its own is kept as the last minute of that day.
export const endOfDay = (t: number) => new Date(t).setHours(23, 59, 0, 0)

export function dueLabel(item: Pick<DiaItem, 'due' | 'source' | 'status' | 'until' | 'waiting'>, now: number, source = item.source) {
  if (item.waiting && (item.status === 'open' || item.status === 'snoozed')) return item.status === 'snoozed' && item.until ? `Waiting for ${item.waiting.who}, back ${dayWord(item.until, now)}` : `No answer from ${item.waiting.who} since ${dayWord(item.waiting.since, now)}`
  if (item.status === 'snoozed' && item.until) return 'Back ' + dayWord(item.until, now)
  if (!item.due) return source
  const timed = item.due !== endOfDay(item.due)
  if (sameDay(item.due, now)) return timed ? (item.due < now ? 'Was due ' : 'Due ') + clock(item.due) : 'Due today'
  return item.due < now ? 'Overdue' : 'Due ' + dayWord(item.due, now)
}
export function dayWord(t: number, now: number) {
  const days = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return new Date(t).toLocaleDateString(undefined, days > 1 && days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' })
}

const weight = { urgent: 3, high: 2, normal: 1, low: 0 }
export function ranked(items: DiaItem[]) {
  return items.filter((i) => i.status === 'open' && !i.someday).sort((a, b) =>
    Number(!!b.pinned) - Number(!!a.pinned) || weight[taskPriority(b)] - weight[taskPriority(a)] || (a.due ?? Infinity) - (b.due ?? Infinity) || a.first - b.first)
}
export const finishedToday = (i: DiaItem, now: number) => i.status === 'done' && sameDay(i.completedAt ?? i.at, now)
// Three things at most. Dia's picks for today keep their place once done; only pressing work fills a gap.
export function floating(items: DiaItem[], now: number): DiaItem[] {
  const today = dateKey(new Date(now))
  const picked = items.filter((i) => i.day === today && (i.status === 'open' || finishedToday(i, now))).sort((a, b) => a.first - b.first || a.id.localeCompare(b.id)).slice(0, 3)
  // Work with a time on a later day waits for that day.
  const rest = ranked(items).filter((i) => !picked.includes(i) && !(i.start && i.start > endOfDay(now)))
  const pressing = rest.filter((i) => i.pinned || weight[taskPriority(i)] > 1 || (i.due !== undefined && i.due <= endOfDay(now)))
  return [...picked, ...(picked.length ? pressing : [...pressing, ...rest.filter((i) => !pressing.includes(i))])].slice(0, 3)
}
export const todaysBrief = (state: Pick<Day, 'runs'>, now: number) => state.runs.find((r) => r.job === 'morning' && r.status === 'done' && sameDay(r.at, now))
export const meetingsOn = (state: Pick<Day, 'meetings'>, t: number) =>
  state.meetings.filter((m) => sameDay(m.start, t) && m.end - m.start < 10 * hour).sort((a, b) => a.start - b.start)

export type View = 'brief' | 'read' | 'prep' | 'live' | 'recap' | 'free' | 'close' | 'night'
export interface Stop { id: string; at: number; label: string }
export interface Timeline { from: number; to: number; stops: Stop[]; meetings: Meeting[]; planned: Slot[]; brief: number; read?: number; close: number }

type Taken = { start: number; end: number }
export function freeAfter(meetings: Taken[], t: number, end: number) {
  let from = t
  for (const m of meetings) if (m.end > from) { if (m.start - from >= hour) return { from, to: m.start }; from = Math.max(from, m.end) }
  return end - from >= hour ? { from, to: end } : undefined
}
function longestFree(meetings: Taken[], from: number, end: number) {
  let best: { from: number; to: number } | undefined
  for (let gap = freeAfter(meetings, from, end); gap; gap = gap.to < end ? freeAfter(meetings, gap.to, end) : undefined) if (!best || gap.to - gap.from > best.to - best.from) best = gap
  return best
}
export function timeline(state: Day, now: number): Timeline {
  const { settings: s } = state, meetings = meetingsOn(state, now)
  const brief = at(now, s.morning), close = Math.max(at(now, s.summary), brief + hour), read = s.ai ? Math.max(at(now, s.digest), brief + 45 * minute) : undefined
  const stops: Stop[] = [{ id: 'brief', at: brief, label: 'Brief' }]
  if (read) stops.push({ id: 'read', at: read, label: 'Read' })
  for (const m of meetings) stops.push({ id: m.id, at: m.start + Math.min(m.end - m.start, hour) / 2, label: m.title })
  const planned = slots(state, now).filter((x) => x.item?.status === 'open')
  for (const p of planned) stops.push({ id: p.id, at: p.start, label: p.title })
  const free = longestFree(slots(state, now), Math.max(at(now, '10:00'), (read ?? brief) + 30 * minute), close)
  if (free) stops.push({ id: 'free', at: Math.min(free.from + 20 * minute + (free.to - free.from) / 4, free.to - 20 * minute), label: free.to === close ? 'Free' : 'Free until ' + clock(free.to) })
  stops.push({ id: 'close', at: close, label: 'Close' })
  const edge = (t: number, h: number, way: -1 | 1) => way < 0 ? Math.min(at(now, String(h) + ':00'), t - 30 * minute) : Math.max(at(now, String(h) + ':00'), t + 60 * minute)
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  return {
    from: Math.max(midnight, edge(Math.min(brief, meetings[0]?.start ?? brief), 7, -1)),
    to: Math.min(midnight + 24 * hour - minute, edge(Math.max(close, ...meetings.map((m) => m.end)), 20, 1)),
    stops: stops.sort((a, b) => a.at - b.at), meetings, planned, brief, read, close
  }
}
export const hasNotes = (m: Meeting) => !!(m.recap || m.recapData || m.transcript || m.notes.trim())
export function viewAt(day: Timeline, t: number, now: number, lead: number): { view: View; meeting?: Meeting } {
  // Time with other people comes before your own when the two overlap.
  const on = day.meetings.filter((m) => m.start <= t && m.end > t), live = on.findLast((m) => !m.alone) ?? on.at(-1)
  if (live) return { view: 'live', meeting: live }
  const next = day.meetings.find((m) => !m.alone && m.start > t && m.start - Math.max(lead, 30) * minute <= t)
  if (next) return { view: 'prep', meeting: next }
  if (t >= day.close - 20 * minute) return { view: t > Math.max(day.close + 75 * minute, day.to - 30 * minute) ? 'night' : 'close' }
  const last = day.meetings.findLast((m) => !m.alone && m.end <= t && t < m.end + hour && m.end <= now)
  if (last && hasNotes(last)) return { view: 'recap', meeting: last }
  if (t < day.brief + 30 * minute) return { view: 'brief' }
  if (day.read && t >= day.read - 15 * minute && t < day.read + 30 * minute) return { view: 'read' }
  return { view: 'free' }
}

// The last delivery only, with an end. Everything kept stays findable.
export function todaysStories(state: Pick<Day, 'digest' | 'settings' | 'runs'>): DigestItem[] {
  const run = state.runs.find((r) => r.job === 'digest' && r.status === 'done')
  const from = run ? run.at - 60 : (state.digest[0]?.at ?? 0) - 60
  return state.digest.filter((d) => d.at >= from && !d.dismissed && !d.topics.some((t) => state.settings.topics[t] < 0)).slice(0, state.settings.count)
}

// What to call them together: meetings, unless some are your own time.
export const booked = (rows: Meeting[], n = rows.length) => (rows.some((m) => m.alone) ? 'event' : 'meeting') + (n === 1 ? '' : 's')

export interface Line { text: string; at?: number; item?: string }
const sentence = (t: string) => { const s = t.trim().replace(/^./, (c) => c.toUpperCase()); return /[.!?]$/.test(s) ? s : s + '.' }
const first = (t = '') => /^.*?[.!?](?=\s|$)/.exec(t.trim())?.[0] ?? t.trim()
const spokenClock = (t: number) => clock(t).replace(/:00(?=\D|$)/, '')
function itemLine(i: DiaItem, now: number): Line {
  const due = i.due && sameDay(i.due, now) && i.due !== endOfDay(i.due) ? (i.due < now ? 'It was due at ' : 'Due at ') + spokenClock(i.due) + '.' : ''
  return { text: [sentence(i.title), i.why ? sentence(first(i.why)) : due, i.draft ? 'A reply is ready.' : ''].filter(Boolean).join(' '), item: i.id, at: i.due && sameDay(i.due, now) && i.due > now ? i.due : undefined }
}
// Only what is left from this moment on, in about half a minute.
export function spoken(state: Day, now: number): Line[] {
  const day = timeline(state, now), left = floating(state.items, now).filter((i) => i.status === 'open'), done = state.items.filter((i) => finishedToday(i, now)).length
  const tomorrow = meetingsOn(state, now + 86400000)[0]
  if (now >= day.close - 20 * minute) return [
    { text: done ? `${Count(done)} done today.` : 'Nothing was ticked off today.' },
    ...left.map((i) => ({ text: sentence(i.title) + ' That is still open.', item: i.id })),
    { text: tomorrow ? `Tomorrow starts at ${spokenClock(tomorrow.start)} with ${tomorrow.title}.` : 'Nothing is booked for tomorrow yet.' }
  ]
  const out: Line[] = [], early = new Date(now).getHours() < 12
  const settled = day.meetings.findLast((m) => m.end <= now && m.recapData?.glance)
  if (settled) out.push({ text: `From ${settled.title}: ${sentence(plain(settled.recapData!.glance!))}` })
  out.push({ text: (early ? 'Good morning. ' : '') + (left.length ? `${Count(left.length)} ${left.length > 1 ? 'things matter' : 'thing matters'} ${early ? 'today' : 'now'}.` : 'Nothing urgent is left today.'), at: now })
  out.push(...left.map((i) => itemLine(i, now)))
  const ahead = day.meetings.filter((m) => m.end > now)
  for (const m of ahead.slice(0, 2)) out.push({ text: m.start <= now ? `${sentence(m.title)} It runs until ${spokenClock(m.end)}.` : `${sentence(m.title)} That is at ${spokenClock(m.start)}.`, at: Math.max(m.start, now) })
  if (ahead.length > 2) out.push({ text: `Then ${count(ahead.length - 2)} more ${booked(ahead, ahead.length - 2)}.` })
  const free = freeAfter(day.meetings, now, day.close)
  if (free) out.push(free.from <= now + minute
    ? { text: ahead.length ? `You are free until ${spokenClock(free.to)}.` : 'The rest of the day is yours.', at: free.from + hour }
    : { text: `You are free from ${spokenClock(free.from)} to ${spokenClock(free.to)}.`, at: free.from })
  return out
}
export function spokenPlan(state: Day, level: 'week' | 'month' | 'quarter', now: number): Line[] {
  const plan = state.plans.find((p) => p.level === level && p.period === period(level, new Date(now)))
  const goals = planGoals(plan?.goals ?? ''), left = goals.filter((g) => !plan?.completedGoals?.includes(g))
  if (!goals.length) return [{ text: `There are no goals for this ${level} yet.` }]
  return [
    { text: left.length ? `${Count(goals.length - left.length)} of ${count(goals.length)} goals done this ${level}.` : `Every goal for this ${level} is done.` },
    ...left.slice(0, 3).map((g) => ({ text: sentence(g) })),
    ...(plan!.accepted ? [] : [{ text: 'These are a draft. Keep them, or change them.' }])
  ]
}
export const asksForDay = (text: string) => /^\s*(?:(?:hey |ok |okay )?dia[,. ]+)?(?:please )?(?:what(?:'|’)?s (?:on )?(?:my|today(?:'|’)s) (?:day|plan)(?: like| look like)?|what is my day(?: like)?|how(?:'|’)?s my day(?: look(?:ing)?)?|how does my day look|brief me|read me my (?:day|brief)|(?:sum up|summari[sz]e) my day)(?: today)?\s*[?.!]*\s*$/i.test(text)

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
// "Design sync tomorrow 3-4pm" gives a title, a day, and times when there are any.
// "every weekday", "#home" and "for 45 min" are read too, and "by 4pm" is a deadline without a place in the day.
export interface Entered { title: string; due?: number; start?: number; end?: number; by?: boolean; repeat?: Repeat; tags?: string[]; minutes?: number; every?: number; who?: string; someday?: boolean }
const every: [RegExp, Repeat][] = [[/\s(?:every\s?day|daily$)(?=\s|$)/i, 'day'], [/\s(?:every (?:week|work)day|on weekdays)(?=\s|$)/i, 'weekday'], [/\s(?:every week|weekly$)(?=\s|$)/i, 'week'], [/\s(?:every month|monthly$)(?=\s|$)/i, 'month'], [/\s(?:every year|yearly$)(?=\s|$)/i, 'year']]
const monthNames = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const exact = new RegExp(`\\s(?:(?:on|by|due)\\s)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s(${monthNames})|(${monthNames})\\s(\\d{1,2})(?:st|nd|rd|th)?)(?=\\s|$)`, 'i')
export function parseEntry(input: string, now: number): Entered {
  let title = input.trim().replace(/\s+/g, ' '), repeat: Repeat | undefined, minutes: number | undefined, by = false, step: number | undefined
  // "Waiting for Leah to sign the lease", "Waiting on Leah: the lease", and "Waiting for Leah".
  const wait = /^waiting (?:on|for) ([\p{L}][\p{L}\p{N}'’.-]*(?: [\p{Lu}][\p{L}\p{N}'’.-]*){0,2})(?:(?:: ?| to | for | about )(.+)|((?: (?:by|until|till|tomorrow|next|on) ?.*)?))$/iu.exec(title), who = wait?.[1]
  if (wait) title = wait[2] ?? 'Hear from ' + who + (wait[3] ?? '').replace(/ (?:until|till) /i, ' by ')
  const some = /^someday:? (?=\S)|\ssomeday$/i.exec(title)
  if (some) title = title.replace(some[0], '')
  const cut = (found: RegExpExecArray | null) => { if (found) title = title.replace(found[0], ''); return found }
  const tags = [...title.matchAll(/\s#([\p{L}\p{N}_-]{1,40})(?=\s|$)/gu)].map((m) => m[1])
  if (tags.length) title = title.replace(/\s#[\p{L}\p{N}_-]{1,40}(?=\s|$)/gu, '')
  const long = cut(/\sfor (\d{1,3}) ?(m|min|mins|minutes|h|hr|hrs|hours?)(?=\s|$)/i.exec(title))
  if (long) minutes = Math.min(1440, Math.max(1, Number(long[1]) * (/^h/i.test(long[2]) ? 60 : 1)))
  for (const [words, kind] of every) if (!repeat && cut(words.exec(title))) repeat = kind
  const nth = /\severy (?:(\d{1,2})|(other|second)) (day|week|month|year)s?(?=\s|$)/i.exec(title)
  if (nth && Number(nth[1] ?? 2) > 0) { repeat = nth[3].toLowerCase() as Repeat; step = Number(nth[1] ?? 2); title = title.replace(nth[0], '') }
  const weekly = /\severy (?=(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?(?:\s|$))/i.exec(title)
  if (weekly) { repeat = 'week'; title = title.replace(weekly[0], ' on ') }
  let day: number | undefined, start: number | undefined, end: number | undefined
  const time = /\s(?:(?:at|from|by)\s)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?:\s?(?:-|–|to)\s?(\d{1,2})(?::(\d{2}))?\s?(am|pm)?)?(?=\s|$)/gi
  const date = /\s(?:(?:on|by|due)\s)?(today|tonight|tomorrow|(?:next\s)?(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?)(?=\s|$)/i
  const fixed = cut(exact.exec(title))
  if (fixed) {
    const today = new Date(now), month = monthNames.split('|').findIndex((m) => (fixed[2] ?? fixed[3]).toLowerCase().startsWith(m.slice(0, 3))), n = Number(fixed[1] ?? fixed[4])
    const on = (year: number) => new Date(year, month, n)
    if (on(today.getFullYear()).getMonth() === month) day = +(+on(today.getFullYear()) < new Date(now).setHours(0, 0, 0, 0) ? on(today.getFullYear() + 1) : on(today.getFullYear()))
    else title = input.trim().replace(/\s+/g, ' ')
  }
  const d = day === undefined ? date.exec(title) : null
  if (d) {
    const word = d[1].toLowerCase(), base = new Date(now)
    base.setHours(0, 0, 0, 0)
    if (word === 'tomorrow') base.setDate(base.getDate() + 1)
    else if (!word.startsWith('to') || word.startsWith('tu')) {
      const name = word.replace('next ', ''), want = weekdays.findIndex((w) => w.startsWith(name.slice(0, 3)))
      base.setDate(base.getDate() + ((want - base.getDay() + 7) % 7 || 7))
    }
    day = +base
  }
  for (const m of title.matchAll(time)) {
    // A bare number is part of the title: "Read chapter 4".
    if (!m[2] && !m[3] && !m[6] && !/\s(?:at|from|by)\s/i.test(m[0]) ) continue
    const to24 = (h: string, half?: string) => { const n = Number(h); return half ? (n % 12) + (/pm/i.test(half) ? 12 : 0) : n < 7 ? n + 12 : n }
    const h = to24(m[1], m[3] ?? (m[4] && Number(m[1]) <= Number(m[4]) ? m[6] : undefined)), base = day ?? new Date(now).setHours(0, 0, 0, 0)
    if (h > 23 || Number(m[2] ?? 0) > 59) continue
    start = new Date(base).setHours(h, Number(m[2] ?? 0), 0, 0)
    if (day === undefined && start < now) start += 86400000
    if (m[4]) { const stop = new Date(start).setHours(to24(m[4], m[6]), Number(m[5] ?? 0), 0, 0); if (stop > start) end = stop }
    by = /\sby\s/i.test(m[0])
    title = title.replace(m[0], '')
    break
  }
  if (d) title = title.replace(d[0], '')
  title = title.trim() || input.trim()
  // Something that repeats starts today, or on the next working day.
  if (repeat && day === undefined && start === undefined) { const d = new Date(now); while (repeat === 'weekday' && (d.getDay() === 0 || d.getDay() === 6)) d.setDate(d.getDate() + 1); day = +d }
  if (some) return { title: title.replace(/^./, (c) => c.toUpperCase()), someday: true, ...(tags.length ? { tags } : {}), ...(minutes ? { minutes } : {}) }
  return { title: title.replace(/^./, (c) => c.toUpperCase()), ...(who ? { who } : {}), ...(repeat && step && step > 1 ? { every: step } : {}), due: start ?? (day === undefined ? undefined : endOfDay(day)), start, end: start && (end ?? start + (minutes ?? 30) * minute),
    ...(by && start ? { by } : {}), ...(repeat ? { repeat } : {}), ...(tags.length ? { tags } : {}), ...(minutes || end ? { minutes: minutes ?? Math.round((end! - start!) / minute) } : {}) }
}
// What a to-do made from those words keeps.
export const captured = (e: Entered): TaskCapture => ({ title: e.title.slice(0, 500), tags: e.tags, estimate: e.minutes, ...(e.someday ? { someday: true }
  : e.who ? { waiting: { who: e.who, until: e.due } } : { due: e.due, start: e.by ? undefined : e.start, repeat: e.repeat, every: e.every }) })
// A pasted list, one to-do on each line. Ticked lines are finished already.
export const pastedLines = (text: string) => text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*(?:[-*+•]\s*)?\[x\]/i.test(l)).map((l) => l.replace(/^\s*(?:(?:[-*+•–]|\d{1,3}[.)])\s+)?(?:\[ ?\]\s*)?/, '').trim().slice(0, 500)).filter(Boolean).slice(0, 100)
// Yesterday, today and what you wait for, ready to paste.
export function standup(state: Pick<Day, 'items' | 'meetings'>, now: number) {
  const done = (t: number) => state.items.filter((i) => i.status === 'done' && sameDay(i.completedAt ?? i.at, t)), list = (rows: string[]) => rows.map((r) => '- ' + r).join('\n')
  const day = [1, 2, 3, 4].map((n) => { const d = new Date(now); d.setDate(d.getDate() - n); return +d }).find((t) => done(t).length)
  const today = [...new Set([...floating(state.items, now), ...ranked(state.items).filter((i) => (i.start && sameDay(i.start, now)) || (i.due && i.due <= endOfDay(now)))])].filter((i) => !i.waiting).map((i) => i.title + (i.status === 'done' ? ' (done)' : ''))
  const waits = state.items.filter((i) => i.waiting && (i.status === 'open' || i.status === 'snoozed')).map((i) => `${i.waiting!.who}: ${i.title}`)
  const word = day === undefined ? 'Yesterday' : dayWord(day, now) === 'yesterday' ? 'Yesterday' : new Date(day).toLocaleDateString(undefined, { weekday: 'long' })
  return [`${word}\n${list(day === undefined ? ['Nothing ticked off'] : done(day).map((i) => i.title))}`, `Today\n${list(today.length ? today : ['Nothing planned yet'])}`, waits.length ? `Waiting for\n${list(waits)}` : ''].filter(Boolean).join('\n\n')
}
export const asksSomething = (text: string) => /\?\s*$/.test(text) || /^\s*(?:what|when|which|who|why|how|where|am i|do i|did i|can you|could you|should i|help me|suggest|plan (?:(?:my|the|this|next) (?:day|week|month|quarter|morning|afternoon|evening)|today|tomorrow|out)|prioriti[sz]e my|move (?:all|everything)|clear my|any(?:thing)?)\b/i.test(text)
  || /^\s*(?:read|check|show|search|summari[sz]e|look (?:at|in|through)|go through|catch me up on)\b.*\b(?:e?-?mails?|gmail|inbox|calendar|slack|notion|linear|github|apps)\b/i.test(text)
export const refItem = (items: DiaItem[], ref?: Ref) => ref && items.find((i) => i.id === ref.item)
