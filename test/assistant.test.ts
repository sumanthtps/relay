import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assistantTitle } from '../src/shared/assistant'
import { Relay } from '../src/core/relay'
import { addTask, editTask, place, setStatuses } from '../src/core/dia/tasks'
import { applyChanges, undoChanges } from '../src/core/dia/changes'
import { defaults, period, type DiaItem, type Meeting } from '../src/shared/dia'
import { asksSomething, captured, endOfDay, floating, parseEntry, ranked, timeline } from '../src/shared/dia-day'
import { comesBack, fit, hours, nextTime, reminders, slots, things, waiting } from '../src/shared/dia-plan'

const on = (h: number, m = 0, d = 23, month = 11) => +new Date(2026, month, d, h, m)
const now = on(10)
const item = (id: string, more: Partial<DiaItem> = {}): DiaItem => ({ id, title: id, source: 'Manual', url: '', detail: '', at: on(8), first: on(8), status: 'open', ...more })
const meeting = (id: string, start: number, end: number): Meeting => ({ id, title: id, source: 'Manual', url: '', detail: '', at: start, start, end, notes: '' })
const make = () => { const relay = new Relay(mkdtempSync(join(tmpdir(), 'assistant-'))); return { relay, dia: relay.dia, store: relay.dia.store } }
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('is named after you, or after the name you choose', () => {
  expect(assistantTitle('', { callName: 'Sumanth', name: 'Sumanth T P' })).toBe('Sumanth’s Assistant')
  expect(assistantTitle('', { callName: '', name: 'Asha Rao' })).toBe('Asha’s Assistant')
  expect(assistantTitle(' Ravi ', { callName: 'Sumanth' })).toBe('Ravi’s Assistant')
  for (const typed of ["Ravi's Assistant", 'Ravi’s assistant', 'Ravi']) expect(assistantTitle(typed)).toBe('Ravi’s Assistant')
  expect(assistantTitle('', null)).toBe('My Assistant')
  expect(assistantTitle('James')).toBe('James’s Assistant')
})

describe('reading what was typed', () => {
  it('finds dates, repeats, lists and lengths', () => {
    expect(parseEntry('Water the plants every monday #home', now)).toMatchObject({ title: 'Water the plants', repeat: 'week', due: endOfDay(on(9, 0, 28)), tags: ['home'] })
    expect(parseEntry('Stand up every weekday at 9:30am', now)).toMatchObject({ title: 'Stand up', repeat: 'weekday', due: on(9, 30, 24) })
    expect(parseEntry('Pay rent monthly', now)).toMatchObject({ title: 'Pay rent', repeat: 'month', due: endOfDay(now) })
    expect(parseEntry('Dentist on 14 Jan at 4pm', now)).toMatchObject({ title: 'Dentist', start: +new Date(2027, 0, 14, 16) })
    expect(parseEntry('Renew passport jan 3', now)).toMatchObject({ title: 'Renew passport', due: endOfDay(+new Date(2027, 0, 3)) })
    expect(parseEntry('Write the report for 90 min tomorrow at 2pm', now)).toMatchObject({ title: 'Write the report', minutes: 90, start: on(14, 0, 24), end: on(15, 30, 24) })
    expect(captured(parseEntry('Send the lease by 4pm', now))).toMatchObject({ title: 'Send the lease', due: on(16), start: undefined })
  })
  it('leaves ordinary words in the title', () => {
    for (const title of ['Fix the daily report', 'Write weekly notes template', 'Issue #12 follow up', 'Plan the party', 'Read chapter 4']) expect(parseEntry(title, now).title).toBe(title.replace(' #12', ''))
    expect(parseEntry('Meet on 31 feb', now)).toMatchObject({ title: 'Meet on 31 feb', due: undefined })
  })
  it('tells a question from a to-do', () => {
    for (const q of ['What should I do next?', 'plan my week', 'Plan the rest of today?', 'am i free on friday', 'Move everything to Monday']) expect(asksSomething(q), q).toBe(true)
    for (const t of ['Plan the party', 'Organise the desk', 'Reschedule dentist', 'Call Meera', 'Whatsapp Ravi']) expect(asksSomething(t), t).toBe(false)
  })
})

describe('planning a day', () => {
  const state = { settings: { ...defaults, morning: '09:00', summary: '18:00' }, items: [] as DiaItem[], meetings: [meeting('Launch', on(11), on(12))], plans: [], digest: [], runs: [], days: {} }
  it('fills free time in order, around meetings, and leaves room', () => {
    const items = [item('late', { due: on(9, 0, 22), estimate: 60 }), item('big', { estimate: 90, priority: 'high' }), item('small'), item('friday', { due: on(9, 0, 25) }), item('set', { start: on(15) })]
    const s = { ...state, items }, order = ranked(items)
    expect(hours(s, now, now).free.map((g) => [g.from, g.to])).toEqual([[on(10), on(11)], [on(12), on(15)], [on(15, 30), on(18)]])
    expect(waiting(s, order, now, now).map((i) => i.id)).toEqual(['late', 'big', 'small'])
    expect(fit(s, order, now, now)).toEqual([{ id: 'late', start: on(10), minutes: 60 }, { id: 'big', start: on(12), minutes: 90 }, { id: 'small', start: on(13, 30), minutes: 30 }])
    const many = Array.from({ length: 20 }, (_, i) => item('t' + i, { estimate: 60 })), placed = fit({ ...state, items: many }, ranked(many), now, now)
    expect(placed.length).toBeLessThanOrEqual(6)
    expect(placed.reduce((n, p) => n + p.minutes, 0)).toBeLessThanOrEqual(7 * 60 * (2 / 3))
    for (const p of placed) expect(p.start + p.minutes * 60000 <= on(11) || p.start >= on(12)).toBe(true)
  })
  it('has no free time once the day is over, and a whole day tomorrow', () => {
    expect(hours(state, now, on(19)).free).toEqual([])
    expect(hours(state, on(12, 0, 24), now).free).toEqual([{ from: on(9, 0, 24), to: on(18, 0, 24) }])
  })
  it('shows planned work on the arc and keeps later work off today', () => {
    const items = [item('Write', { start: on(14) }), item('Later', { start: on(14, 0, 25), priority: 'urgent' })]
    expect(timeline({ ...state, items }, now).stops.map((s) => s.label)).toContain('Write')
    expect(floating(items, now).map((i) => i.id)).toEqual(['Write'])
    expect(slots({ items: [item('put off', { start: on(14), status: 'snoozed', until: on(9, 0, 24) })], meetings: [] }, now)).toEqual([])
  })
  it('knows what each day of a month holds', () => {
    const items = [item('rent', { due: endOfDay(on(9, 0, 31)), repeat: 'month', repeatDay: 31 }), item('gym', { due: endOfDay(on(9, 0, 24)), repeat: 'day' }), item('back', { status: 'snoozed', until: on(8, 0, 28) }), item('done', { status: 'done', due: on(9, 0, 28) })]
    const day = (d: number, m = 11) => things({ items, meetings: state.meetings }, on(12, 0, d, m)).map((t) => t.id)
    expect(day(23)).toEqual(['Launch'])
    expect(day(28)).toEqual(['back'])
    expect(day(31)).toEqual(['rent'])
    expect(comesBack(items[0]!, +new Date(2027, 1, 28, 12))).toBe(true)
    expect(comesBack(items[1]!, on(12, 0, 29))).toBe(false)
  })
})

describe('repeating and reminding', () => {
  it('comes round at the right time', () => {
    expect(nextTime(on(17, 0, 25), 'weekday', on(18, 0, 25))).toBe(on(17, 0, 28))
    expect(nextTime(on(9, 0, 1), 'week', now)).toBe(on(9, 0, 29))
    const jan = +new Date(2027, 0, 31, 9), feb = nextTime(jan, 'month', jan, 31)
    expect(new Date(feb).toDateString()).toBe('Sun Feb 28 2027')
    expect(new Date(nextTime(feb, 'month', feb, 31)).toDateString()).toBe('Wed Mar 31 2027')
  })
  it('makes one next turn, and takes it back on undo', () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const { store } = make()
    const { id } = addTask(store, { title: 'Water plants', due: endOfDay(now), repeat: 'week', steps: [{ text: 'Balcony', done: true }] })
    setStatuses(store, [{ id, status: 'done' }])
    setStatuses(store, [{ id, status: 'done' }])
    const next = store.all('items').filter((i) => i.id !== id)
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ title: 'Water plants', status: 'snoozed', due: endOfDay(on(9, 0, 30)), repeat: 'week', steps: [{ text: 'Balcony', done: false }] })
    setStatuses(store, [{ id, status: 'open' }])
    expect(store.all('items').map((i) => i.id)).toEqual([id])
    store.put('items', editTask(store.get('items', id)!, { repeat: null }))
    setStatuses(store, [{ id, status: 'done' }])
    expect(store.all('items')).toHaveLength(1)
  })
  it('puts work off for months, and moves a call with its time', () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const { store } = make(), { id } = addTask(store, { title: 'Call Meera', due: on(15), start: on(15) })
    expect(place(store.get('items', id)!, on(16))).toMatchObject({ start: on(16), due: on(16) })
    expect(place(store.get('items', id)!, null)).toMatchObject({ start: undefined, due: endOfDay(now) })
    const far = +new Date(2027, 2, 20, 9)
    setStatuses(store, [{ id, status: 'snoozed', until: far }])
    expect(store.get('items', id)!.until).toBe(far)
  })
  it('reminds once, only at a time you chose', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const items = [item('mine', { due: on(9, 58), dueOverride: true }), item('mail', { due: on(9, 58) }), item('day', { due: endOfDay(now), dueOverride: true }), item('next', { due: on(11), dueOverride: true }), item('old', { due: on(9, 0, 22), dueOverride: true })]
    expect(reminders(items, now)).toEqual({ due: [items[0]], next: on(11) })
    const { relay, dia, store } = make(), told: string[] = []
    relay.on('dia-notice', (n: { title: string }) => told.push(n.title))
    for (const i of items) store.put('items', i)
    dia.running = true
    dia.wake()
    await vi.advanceTimersByTimeAsync(1000)
    expect(told).toEqual(['mine'])
    await vi.advanceTimersByTimeAsync(61 * 60000)
    expect(told).toEqual(['mine', 'next'])
    dia.stop()
  })
})

describe('asking', () => {
  const answer = (dia: ReturnType<typeof make>['dia'], relay: Relay, data: (rows: { title: string }[]) => unknown) => {
    const seen: string[] = []
    vi.spyOn(dia as any, 'model').mockReturnValue({ engine: 'claude', model: 'haiku' })
    vi.spyOn(relay, 'oneShot').mockImplementation(async (o: any) => {
      seen.push(o.prompt)
      const rows = JSON.parse(/\n(\[.*\])<\/data>/s.exec(o.prompt)![1]!)
      return { ok: true, text: JSON.stringify({ text: '', data: data(rows) }), usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 } } as any
    })
    return seen
  }
  it('answers from what is here, changes nothing by itself, and undoes what you agreed to', async () => {
    const { relay, dia, store } = make(), t = Date.now(), soon = new Date(t + 86400000), month = +new Date(new Date(t).getFullYear(), new Date(t).getMonth() + 1, 5)
    store.put('items', item('lease', { title: 'Send the lease' }))
    store.put('items', item('old', { title: 'Fix the tap', status: 'done', completedAt: t - 86400000 }))
    const seen = answer(dia, relay, (rows) => { const at = rows.findIndex((r) => r.title === 'Send the lease'); return { glance: 'Two things.', changes: [
      { kind: 'todo', title: 'Book the room', due: soon.toISOString(), minutes: 45 }, { kind: 'goal', title: 'Close the books', level: 'month', when: new Date(month).toISOString() },
      { kind: 'move', index: at, start: soon.toISOString() }, { kind: 'steps', index: at, steps: ['Read it', ' '] }, { kind: 'event', title: 'Walk', start: soon.toISOString() },
      { kind: 'move', index: 999, start: soon.toISOString() }, { kind: 'todo', title: 'Yesterday', due: '2020-01-01' }, { kind: 'send', title: 'Email everyone' }, { kind: 'event', title: 'No time' }] } })
    const run = await dia.run('ask', undefined, false, false, 'Plan tomorrow')
    expect(run.status, run.text).toBe('done')
    expect(seen[0]).toContain('request: "Plan tomorrow"')
    expect(seen[0]).toContain('Finished ')
    expect(run.data!.changes!.map((c) => c.kind)).toEqual(['todo', 'goal', 'move', 'steps', 'event', 'todo'])
    expect(run.data!.changes![5]!.due).toBeUndefined()
    expect(store.all('items')).toHaveLength(2)
    expect(store.all('plans')).toEqual([])
    const before = JSON.stringify(store.get('items', 'lease'))
    expect(applyChanges(dia, run.id, [0, 1, 2, 3, 4])).toBe(5)
    expect(store.get('items', 'lease')).toMatchObject({ start: +soon, steps: [{ text: 'Read it', done: false }] })
    expect(store.all('plans')).toMatchObject([{ level: 'month', period: period('month', new Date(month)), goals: 'Close the books' }])
    expect(store.all('meetings').map((m) => m.title)).toEqual(['Walk'])
    expect(() => applyChanges(dia, run.id, [0])).toThrow('already')
    store.put('items', item('mine', { title: 'Added since' }))
    undoChanges(dia, run.id)
    expect(JSON.stringify(store.get('items', 'lease'))).toBe(before)
    expect(store.all('items').map((i) => i.id).sort()).toEqual(['lease', 'mine', 'old'])
    expect(store.all('plans')).toEqual([])
    expect(store.all('meetings')).toEqual([])
  })
  it('needs a question, and plans the next month without touching this one', async () => {
    const { dia, store } = make()
    await expect(dia.run('ask')).rejects.toThrow()
    const d = new Date(), next = +new Date(d.getFullYear(), d.getMonth() + 1, 10)
    dia.savePlan('month', 'This', true)
    dia.savePlan('month', 'Next', true, undefined, next)
    expect(store.all('plans').map((p) => [p.period, p.goals]).sort()).toEqual([[period('month', d), 'This'], [period('month', new Date(next)), 'Next']].sort())
  })
})
