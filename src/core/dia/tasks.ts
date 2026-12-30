import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { dateKey, repeats, taskPriorities, type Checklist, type DiaItem, type Habit, type TaskCapture, type TaskEdit, type TaskStatusChange } from '../../shared/dia'
import { nextTime, worked } from '../../shared/dia-plan'
import type { DiaStore } from './store'

const time = z.number().int().positive().max(8640000000000000)
const taskFields = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  detail: z.string().trim().max(10000).optional(),
  due: time.nullable().optional(),
  start: time.nullable().optional(),
  repeat: z.enum(repeats).nullable().optional(),
  steps: z.array(z.object({ text: z.string().trim().min(1).max(300), done: z.boolean() })).max(50).optional(),
  priority: z.enum(taskPriorities).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  estimate: z.number().int().min(1).max(1440).nullable().optional(),
  pinned: z.boolean().optional(),
  waiting: z.object({ who: z.string().trim().min(1).max(80), until: time.optional() }).nullable().optional(),
  someday: z.boolean().optional(),
  remind: z.number().int().min(1).max(10080).nullable().optional(),
  every: z.number().int().min(1).max(99).nullable().optional(),
  fromDone: z.boolean().optional(),
  raise: z.string().trim().max(200).nullable().optional(),
  countdown: z.boolean().optional(),
  chat: z.string().max(200).nullable().optional()
})
const captureFields = taskFields.extend({
  title: z.string().trim().min(1).max(500),
  url: z.string().max(4096).regex(/^(https?:\/\/|relay:)/).optional(),
  captureKey: z.string().max(1100).optional()
})
const statusFields = z.object({
  id: z.string(),
  status: z.enum(['open', 'done', 'snoozed', 'archived']),
  until: z.number().optional(),
  completedAt: z.number().int().positive().optional()
})
export function editTask(item: DiaItem, input: TaskEdit): DiaItem {
  const { due, start, repeat, tags, estimate, waiting, someday, remind, every, raise, chat, ...fields } = taskFields.parse(input)
  // A field that was not sent must not wipe what is there. That once left to-dos without notes, and the page crashed on them.
  const next: DiaItem = {
    ...item, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
    ...(due !== undefined ? { due: due ?? undefined, dueOverride: true } : {}),
    ...(start !== undefined ? { start: start ?? undefined } : {}),
    ...(repeat !== undefined ? { repeat: repeat ?? undefined } : {}),
    ...(estimate !== undefined ? { estimate: estimate ?? undefined } : {}),
    ...(tags ? { tags: [...new Set(tags)] } : {}),
    ...(remind !== undefined ? { remind: remind ?? undefined } : {}),
    ...(every !== undefined ? { every: every && every > 1 ? every : undefined } : {}),
    ...(raise !== undefined ? { raise: raise || undefined } : {}),
    ...(chat !== undefined ? { chat: chat ?? undefined } : {})
  }
  const live = item.status === 'open' || item.status === 'snoozed'
  if (waiting && live) Object.assign(next, { waiting: { who: waiting.who, since: item.waiting?.who === waiting.who ? item.waiting.since : Date.now() }, someday: undefined, status: 'snoozed', until: askAgain(waiting.until) })
  else if (waiting === null && item.waiting) Object.assign(next, { waiting: undefined, ...(live ? { status: 'open', until: undefined } : {}) })
  // Someday has no date, so everything that would bring it back goes.
  if (someday && live) Object.assign(next, { someday: true, status: 'open', until: undefined, waiting: undefined, due: undefined, start: undefined, repeat: undefined, day: undefined, delays: undefined })
  else if (someday === false || due || start || repeat || waiting) next.someday = undefined
  // The 31st stays the 31st after a shorter month.
  next.repeatDay = next.repeat ? (due !== undefined || repeat !== undefined || !next.repeatDay ? new Date(next.due ?? Date.now()).getDate() : next.repeatDay) : undefined
  return next
}
// Two days on unless you say when, in the morning when no time is given.
function askAgain(until?: number) {
  const now = Date.now(), d = new Date(until ?? now + 2 * 86400000)
  if (until === undefined || (d.getHours() === 23 && d.getMinutes() === 59)) d.setHours(9, 0, 0, 0)
  return Math.max(+d, now + 60000)
}
// A to-do that is due at the very time it was planned for, such as a call at three, moves as one.
export function place(item: DiaItem, start: number | null, minutes?: number | null): DiaItem {
  const together = item.start !== undefined && item.start === item.due
  const next = editTask(item, { start, ...(together ? { due: start ?? new Date(item.due!).setHours(23, 59, 0, 0) } : {}), ...(minutes === undefined ? {} : { estimate: minutes }) })
  return start !== null && item.status === 'snoozed' && (item.until ?? 0) > start ? { ...next, status: 'open', until: undefined } : next
}
export function addTask(store: DiaStore, input: TaskCapture) {
  const { title, url = '', captureKey, ...fields } = captureFields.parse(input)
  if (captureKey) {
    const existing = store.all('items').find((item) => item.captureKey === captureKey)
    if (existing) return { id: existing.id, added: false }
  }
  const id = randomUUID(), now = Date.now()
  store.put('items', editTask({ id, title, url, captureKey, at: now, first: now, status: 'open', source: 'Manual', detail: '' }, fields))
  return { id, added: true }
}
// The next one of a repeating to-do has a name of its own, so finishing twice cannot make two and undo can find it.
export function following(item: DiaItem, now: number): DiaItem | undefined {
  if (!item.repeat) return
  const at = new Date(item.due ?? new Date(now).setHours(23, 59, 0, 0)), from = item.fromDone ? new Date(now).setHours(at.getHours(), at.getMinutes(), 0, 0) : +at
  const due = nextTime(from, item.repeat, now, item.fromDone ? undefined : item.repeatDay, item.every), series = item.series ?? item.id
  let start: number | undefined
  if (item.start) { const from = new Date(item.start); start = new Date(due).setHours(from.getHours(), from.getMinutes(), 0, 0) }
  const { title, url, source, detail, tags, estimate, priority, pinned, repeat, repeatDay, every, fromDone, remind, raise, countdown } = item
  return { id: `${series}@${dateKey(new Date(due))}`, series, title, url, source, detail, tags, estimate, priority, pinned, repeat, repeatDay: fromDone ? new Date(due).getDate() : repeatDay, every, fromDone, remind, raise, countdown, due, dueOverride: true, start, steps: item.steps?.map((s) => ({ ...s, done: false })), at: now, first: now, ...(rest(due) > now ? { status: 'snoozed', until: rest(due) } : { status: 'open' }) }
}
// The next turn stays out of the way until its own day.
const rest = (due: number) => new Date(due).setHours(0, 0, 0, 0)
export function setStatuses(store: DiaStore, changes: TaskStatusChange[]) {
  const now = Date.now(), updated: DiaItem[] = []
  for (const change of new Map(z.array(statusFields).parse(changes).map((row) => [row.id, row])).values()) {
    const { id, until, completedAt } = change
    const item = store.get('items', id)
    if (!item) continue
    const status = change.status === 'snoozed' && until !== undefined && until <= now ? 'open' : change.status
    const later = until !== undefined && until > now && until < now + 400 * 86400000 ? until : now + 3600000
    const priorCompletion = completedAt ?? (item.status === 'done' ? item.completedAt ?? item.at : now)
    const kept = status === 'open' ? item : clocked(store, item, now, status === 'done'), away = item.status === 'snoozed' && (item.until ?? 0) > now
    const next: DiaItem = {
      ...kept, at: now, status,
      until: status === 'snoozed' ? later : undefined,
      completedAt: status === 'done' ? Math.min(priorCompletion, now) : undefined
    }
    // Taking it back the same day is not putting it off.
    if (!item.waiting && status === 'snoozed' && !away && new Date(later).setHours(0, 0, 0, 0) > now) next.delays = (item.delays ?? 0) + 1
    else if (!item.waiting && status === 'open' && away && item.delays) next.delays = item.delays - 1 || undefined
    updated.push(next)
    const over = (s: DiaItem['status']) => s === 'done' || s === 'archived'
    if (item.repeat && over(status) !== over(item.status)) {
      // Counted from when this one ended, so bringing it back later finds the same next one.
      if (over(status)) {
        const after = following(item, now)!
        next.nextId = after.id
        if (!store.get('items', after.id)) store.put('items', after)
      } else if (item.nextId) {
        const after = store.get('items', item.nextId)
        if (after && after.status !== 'done' && after.status !== 'archived') store.remove('items', after.id)
        next.nextId = undefined
      }
    }
  }
  if (updated.length) store.putTaskStatuses(updated)
  return updated.length
}

// Stops the clock, and remembers how long a finished one took.
const tookKey = 'dia:took'
function clocked(store: DiaStore, item: DiaItem, now: number, done: boolean): DiaItem {
  const spent = worked(item, now), next = item.timing || item.spent ? { ...item, spent, timing: undefined } : item
  if (done && item.status !== 'done' && spent >= 60000) {
    const all = store.db.kvGet<Record<string, number[]>>(tookKey) ?? {}, key = item.title.trim().toLowerCase(), { [key]: old = [], ...rest } = all
    store.db.kvSet(tookKey, Object.fromEntries([...Object.entries(rest).slice(-299), [key, [...old, Math.round(spent / 60000)].slice(-7)]]))
  }
  return next
}
// One clock at a time.
export function clock(store: DiaStore, id: string, on: boolean, now = Date.now()) {
  for (const i of store.all('items')) if (i.timing && (i.id !== id || !on)) store.put('items', clocked(store, i, now, false))
  const item = store.get('items', id)
  if (on && item && !item.timing && item.status !== 'done' && item.status !== 'archived') store.put('items', { ...item, timing: now })
}

const habitsKey = 'dia:habits', listsKey = 'dia:checklists'
export const habits = (store: DiaStore) => store.db.kvGet<Habit[]>(habitsKey) ?? []
export const checklists = (store: DiaStore) => store.db.kvGet<Checklist[]>(listsKey) ?? []
export const took = (store: DiaStore) => store.db.kvGet<Record<string, number[]>>(tookKey) ?? {}
export function addHabit(store: DiaStore, title: string, weekdays = false) {
  const all = habits(store), name = z.string().trim().min(1).max(80).parse(title)
  if (all.length >= 12) throw Error('Twelve habits is the most. Remove one first.')
  if (all.some((h) => h.title.toLowerCase() === name.toLowerCase())) throw Error('You already have that habit.')
  const id = randomUUID()
  store.db.kvSet(habitsKey, [...all, { id, title: name, at: Date.now(), ...(weekdays ? { weekdays } : {}), days: [] }])
  return id
}
export function tickHabit(store: DiaStore, id: string, day: string, on: boolean) {
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(day)
  if (day > dateKey(new Date())) throw Error('That day has not come yet.')
  store.db.kvSet(habitsKey, habits(store).map((h) => (h.id === id ? { ...h, days: [...new Set([...h.days.filter((d) => d !== day), ...(on ? [day] : [])])].sort().slice(-800) } : h)))
}
export const putHabits = (store: DiaStore, rows: Habit[]) => store.db.kvSet(habitsKey, rows)
export function saveChecklist(store: DiaStore, input: { name: string; steps: string[] }) {
  const { name, steps } = z.object({ name: z.string().trim().min(1).max(200), steps: z.array(z.string().trim().min(1).max(300)).min(1).max(50) }).parse(input)
  const old = checklists(store), same = old.find((l) => l.name.toLowerCase() === name.toLowerCase()), list = { id: same?.id ?? randomUUID(), name, steps }
  if (!same && old.length >= 50) throw Error('Fifty checklists is the most. Remove one first.')
  store.db.kvSet(listsKey, same ? old.map((l) => (l === same ? list : l)) : [...old, list])
  return list.id
}
export const putChecklists = (store: DiaStore, rows: Checklist[]) => store.db.kvSet(listsKey, rows)
