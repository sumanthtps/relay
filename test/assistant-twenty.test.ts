import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RelayDb } from '../src/core/db'
import { DiaStore } from '../src/core/dia/store'
import { addHabit, addTask, checklists, clock, editTask, habits, saveChecklist, setStatuses, tickHabit, took } from '../src/core/dia/tasks'
import { Dia } from '../src/core/dia/jobs'
import { dateKey, defaults, type DiaItem, type Meeting } from '../src/shared/dia'
import { captured, dueLabel, floating, parseEntry, pastedLines, ranked, standup } from '../src/shared/dia-day'
import { clashes, comesBack, counting, joinLink, load, nextTime, raised, reminders, repeats, slots, spread, streak, usually, waiting, worked } from '../src/shared/dia-plan'

const T = (d: number, h = 9, m = 0) => +new Date(2026, 11, d, h, m) // 28 December 2026 is a Monday
const now = T(29), day = 86400000, minute = 60000
let store: DiaStore, db: RelayDb
beforeEach(() => { vi.useFakeTimers({ now }); db = new RelayDb(join(mkdtempSync(join(tmpdir(), 'twenty-')), 'relay.db')); store = new DiaStore(db) })
afterEach(() => { vi.useRealTimers(); db.close() })
const add = (text: string) => store.get('items', addTask(store, captured(parseEntry(text, now))).id)!
const item = (id: string, more: Partial<DiaItem> = {}): DiaItem => ({ id, title: id, source: 'Manual', url: '', detail: '', at: now, first: now, status: 'open', ...more })
const meet = (id: string, start: number, end: number, more: Partial<Meeting> = {}): Meeting => ({ id, title: id, source: 'Manual', url: '', detail: '', notes: '', at: start, start, end, ...more })
const later = (i: DiaItem) => setStatuses(store, [{ id: i.id, status: 'snoozed', until: Date.now() + day }])

it('1. waits for someone, then asks again', () => {
  const i = add('Waiting for Leah to sign the lease')
  expect(i).toMatchObject({ title: 'Sign the lease', waiting: { who: 'Leah' }, status: 'snoozed', until: T(31) })
  expect(add('Waiting on Omar Rao: the invoice by friday')).toMatchObject({ title: 'The invoice', waiting: { who: 'Omar Rao' }, until: T(32) })
  expect(add('waiting for Leah')).toMatchObject({ title: 'Hear from Leah', waiting: { who: 'Leah' } })
  expect(parseEntry('Waiting room chairs', now).who).toBeUndefined()
  expect(floating(store.all('items'), now)).toEqual([])
  vi.setSystemTime(T(31, 9, 1))
  store.unsnooze(Date.now())
  expect(dueLabel(store.get('items', i.id)!, Date.now())).toBe('No answer from Leah since Tuesday'.replace('Tuesday', new Date(now).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })))
  later(store.get('items', i.id)!)
  expect(store.get('items', i.id)!.delays).toBeUndefined()
  expect(editTask(store.get('items', i.id)!, { waiting: null })).toMatchObject({ status: 'open', waiting: undefined })
})
it('2. keeps someday things out of the way', () => {
  const i = add('Learn the cello someday')
  expect(i).toMatchObject({ title: 'Learn the cello', someday: true, status: 'open' })
  expect([ranked([i]), floating([i], now), waiting({ items: [i] }, ranked([i]), now, now)]).toEqual([[], [], []])
  expect(editTask(i, { due: T(30) }).someday).toBeUndefined()
  expect(editTask(item('x', { due: T(30), repeat: 'week', day: '2026-12-29' }), { someday: true })).toMatchObject({ due: undefined, repeat: undefined, day: undefined })
})
it('3. counts what is put off, and not what is taken back', () => {
  const i = add('Call the bank'), get = () => store.get('items', i.id)!
  for (let n = 1; n < 4; n++) { later(get()); expect(get().delays).toBe(n); vi.setSystemTime(Date.now() + day + 1000); store.unsnooze(Date.now()) }
  later(get())
  setStatuses(store, [{ id: i.id, status: 'open' }])
  expect(get().delays).toBe(3)
})
it('5. reads a pasted list', () => {
  expect(pastedLines('- [ ] Book flights\n* Pack\n\n2. Call Sam tomorrow\n- [x] Pay\n2026 budget')).toEqual(['Book flights', 'Pack', 'Call Sam tomorrow', '2026 budget'])
})
it('8. reminds ahead of time', () => {
  const i = item('call', { due: T(29, 15), dueOverride: true, remind: 60 })
  expect(reminders([i], now)).toEqual({ due: [], next: T(29, 14) })
  expect(reminders([i], T(29, 14)).due).toEqual([i])
  expect(reminders([{ ...i, reminded: T(29, 14) }], T(29, 15))).toEqual({ due: [], next: undefined })
  expect(reminders([{ ...i, remind: undefined, reminded: i.due }], T(29, 16)).due).toEqual([])
})
it('9. repeats every so often, and from when it was finished', () => {
  const two = add('Water the ferns every 2 weeks')
  expect(two).toMatchObject({ repeat: 'week', every: 2 })
  expect(repeats(two)).toBe('Every 2 weeks')
  expect(parseEntry('Swim every other day', now)).toMatchObject({ title: 'Swim', repeat: 'day', every: 2 })
  expect(parseEntry('Swim every day', now).every).toBeUndefined()
  expect(nextTime(T(29), 'week', now, 29, 2)).toBe(T(43))
  expect(nextTime(T(29), 'week', T(44), 29, 2)).toBe(T(57))
  expect([36, 43, 50, 57].map((d) => comesBack(two, T(d)))).toEqual([false, true, false, true])
  const quarter = item('q', { repeat: 'month', every: 3, due: T(29) })
  expect([1, 2, 3].map((m) => comesBack(quarter, +new Date(2027, m - 1, m === 2 ? 28 : 29)))).toEqual([false, false, true])
  store.put('items', item('filter', { due: T(20, 23, 59), repeat: 'week', fromDone: true }))
  setStatuses(store, [{ id: 'filter', status: 'done' }])
  expect(store.all('items').find((i) => i.series === 'filter')).toMatchObject({ due: T(36, 23, 59), fromDone: true })
})
it('10. keeps checklists, one for each name', () => {
  saveChecklist(store, { name: 'Trip', steps: ['Passport'] })
  saveChecklist(store, { name: 'trip', steps: ['Passport', 'Charger'] })
  expect(checklists(store)).toMatchObject([{ name: 'trip', steps: ['Passport', 'Charger'] }])
  expect(() => saveChecklist(store, { name: 'Empty', steps: [] })).toThrow()
})
it('11. times one to-do at a time and learns how long it takes', () => {
  store.put('items', item('Report')); store.put('items', item('Other'))
  clock(store, 'Report', true)
  vi.setSystemTime(now + 38 * minute)
  clock(store, 'Other', true)
  expect(store.get('items', 'Report')).toMatchObject({ spent: 38 * minute })
  expect(store.get('items', 'Report')!.timing).toBeUndefined()
  setStatuses(store, [{ id: 'Report', status: 'done' }])
  store.put('items', item('again', { title: 'report ', spent: 41 * minute }))
  setStatuses(store, [{ id: 'again', status: 'done' }])
  expect(took(store).report).toEqual([38, 41])
  expect(usually(took(store), 'Report')).toBe(40)
  expect(worked({ timing: now }, now + 20 * 3600000)).toBe(4 * 3600000)
})
it('13. brings things up in the right meeting', () => {
  const rows = [item('a', { raise: 'Leah' }), item('b', { raise: 'Design sync' }), item('c', { raise: 'Lea' }), item('d', { raise: 'Leah', status: 'done' })]
  expect(raised(rows, meet('1:1', now, now, { detail: JSON.stringify({ with: ['Leah Kim'] }) })).map((i) => i.id)).toEqual(['a'])
  expect(raised(rows, meet('Design sync', now, now)).map((i) => i.id)).toEqual(['b'])
})
it('14. finds the call, and only from a meeting service', () => {
  const link = (detail: string) => joinLink(meet('m', now, now, { detail }))
  expect(link(JSON.stringify({ where: 'Room 2', about: 'Join https://acme.zoom.us/j/123?pwd=a&amp;b=1 now' }))).toBe('https://acme.zoom.us/j/123?pwd=a&b=1')
  expect(link(JSON.stringify({ join: 'https://meet.google.com/abc-defg-hij' }))).toBe('https://meet.google.com/abc-defg-hij')
  expect(link('https://teams.microsoft.com/l/meetup-join/19%3ameeting')).toContain('meetup-join')
  for (const bad of ['https://zoom.us.evil.com/j/1', 'https://evil.com/zoom.us/j/1', 'http://zoom.us/j/1', 'https://notzoom.us/j/1', 'https://meet.google.com.evil.com/abc']) expect(link(bad)).toBeUndefined()
})
it('16. sees clashes and long runs of meetings', () => {
  const state = { items: [item('Write', { start: T(29, 10, 30) })], meetings: [meet('A', T(29, 10), T(29, 11)), meet('B', T(29, 13), T(29, 14, 30)), meet('C', T(29, 14, 30), T(29, 16))] }
  expect(clashes(slots(state, now)).map((c) => [c.a?.title, c.b?.title, c.from])).toEqual([['A', 'Write', T(29, 10, 30)], [undefined, undefined, T(29, 13)]])
  expect(clashes(slots({ items: [], meetings: [meet('A', T(29, 9), T(29, 11)), meet('B', T(29, 11, 30), T(29, 13))] }, now))).toEqual([])
})
it('17. spreads to-dos over the week, in time and with room left', () => {
  const items = [...Array.from({ length: 8 }, (_, n) => item('t' + n, { estimate: 60 })), item('soon', { due: T(30, 23, 59), estimate: 60 }), item('far', { due: T(50) }), item('late', { due: T(20), estimate: 30 })]
  const state = { settings: defaults, items, meetings: [meet('All morning', T(30, 8), T(30, 17))] }, days = [28, 29, 30, 31, 32, 33, 34].map((d) => T(d, 0))
  const out = spread(state, ranked(items), days, now), on = (id: string) => new Date(out.find((p) => p.id === id)!.start).getDate()
  expect(on('late')).toBe(29)
  expect(on('soon')).toBeLessThanOrEqual(30)
  expect(out.some((p) => p.id === 'far')).toBe(false)
  expect(out.every((p) => p.start >= now && ![0, 6].includes(new Date(p.start).getDay()))).toBe(true)
  const placed = items.map((i) => ({ ...i, start: out.find((p) => p.id === i.id)?.start }))
  for (const d of days) { expect(clashes(slots({ items: placed, meetings: state.meetings }, d))).toEqual([]); expect(load({ items: placed, meetings: [] }, d)).toBeLessThanOrEqual(6 * 60) }
})
it('18. counts habits in a row', () => {
  const id = addHabit(store, 'Walk'), work = addHabit(store, 'Stand up', true)
  for (const d of [26, 27, 28]) tickHabit(store, id, dateKey(new Date(T(d))), true)
  for (const d of [24, 25, 28]) tickHabit(store, work, dateKey(new Date(T(d))), true)
  const [a, b] = habits(store)
  expect([streak(a, now), streak(b, now), streak(a, T(30))]).toEqual([3, 3, 0])
  expect(() => tickHabit(store, id, '2026-12-30', true)).toThrow('not come')
  expect(() => addHabit(store, 'walk')).toThrow('already')
})
it('19. counts down to dates still ahead', () => {
  expect(counting([item('Launch', { countdown: true, due: T(31) }), item('Past', { countdown: true, due: T(20) }), item('No', { due: T(30) })], now).map((i) => i.id)).toEqual(['Launch'])
})
it('20. writes a standup note', () => {
  const items = [item('Fix login', { status: 'done', completedAt: T(28, 15) }), item('Review PR', { due: T(29, 23, 59) }), item('Lease', { waiting: { who: 'Leah', since: now }, status: 'snoozed', until: T(31) }), item('Cello', { someday: true })]
  expect(standup({ items, meetings: [] }, now)).toBe('Yesterday\n- Fix login\n\nToday\n- Review PR\n\nWaiting for\n- Leah: Lease')
})
it('14. says once that a meeting is about to start', () => {
  const said: unknown[] = [], dia = { relay: { db, emit: (_: string, n: unknown) => said.push(n) } }
  const heads = (t: number, on = 5) => (Dia.prototype as any).headsUp.call(dia, [meet('Sync', T(29, 11), T(29, 12)), meet('Holiday', T(29, 11), T(30, 11)), meet('Not read', T(29, 11), T(29, 12), { source: 'google-calendar' })], { ...defaults, headsUp: on }, t)
  expect(heads(now, 0)).toBe(Infinity)
  expect(heads(now)).toBe(T(29, 10, 55))
  expect(said).toEqual([])
  heads(T(29, 10, 56)); heads(T(29, 10, 57)); heads(T(29, 11, 1))
  expect(said).toMatchObject([{ title: 'Sync', job: 'prep', id: 'Sync' }])
})
