import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { dateKey, repeats, taskPriorities, type DiaItem, type TaskCapture, type TaskEdit, type TaskStatusChange } from '../../shared/dia'
import { nextTime } from '../../shared/dia-plan'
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
  pinned: z.boolean().optional()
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
  const { due, start, repeat, tags, estimate, ...fields } = taskFields.parse(input)
  // A field that was not sent must not wipe what is there. That once left to-dos without notes, and the page crashed on them.
  const next: DiaItem = {
    ...item, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
    ...(due !== undefined ? { due: due ?? undefined, dueOverride: true } : {}),
    ...(start !== undefined ? { start: start ?? undefined } : {}),
    ...(repeat !== undefined ? { repeat: repeat ?? undefined } : {}),
    ...(estimate !== undefined ? { estimate: estimate ?? undefined } : {}),
    ...(tags ? { tags: [...new Set(tags)] } : {})
  }
  // The 31st stays the 31st after a shorter month.
  next.repeatDay = next.repeat ? (due !== undefined || repeat !== undefined || !next.repeatDay ? new Date(next.due ?? Date.now()).getDate() : next.repeatDay) : undefined
  return next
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
  const due = nextTime(item.due ?? new Date(now).setHours(23, 59, 0, 0), item.repeat, now, item.repeatDay), series = item.series ?? item.id
  let start: number | undefined
  if (item.start) { const from = new Date(item.start); start = new Date(due).setHours(from.getHours(), from.getMinutes(), 0, 0) }
  const { title, url, source, detail, tags, estimate, priority, pinned, repeat, repeatDay } = item
  return { id: `${series}@${dateKey(new Date(due))}`, series, title, url, source, detail, tags, estimate, priority, pinned, repeat, repeatDay, due, dueOverride: true, start, steps: item.steps?.map((s) => ({ ...s, done: false })), at: now, first: now, ...(rest(due) > now ? { status: 'snoozed', until: rest(due) } : { status: 'open' }) }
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
    const next = {
      ...item, at: now, status,
      until: status === 'snoozed' ? later : undefined,
      completedAt: status === 'done' ? Math.min(priorCompletion, now) : undefined
    }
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
