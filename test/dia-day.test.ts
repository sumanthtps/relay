import { describe, expect, it } from 'vitest'
import { defaults, type DiaItem, type DiaState, type Meeting } from '../src/shared/dia'
import { asksForDay, dueLabel, endOfDay, floating, glanceParts, parseEntry, plain, spoken, spokenPlan, timeline, todaysStories, viewAt } from '../src/shared/dia-day'

const on = (h: number, m = 0, d = 23) => +new Date(2026, 11, d, h, m)
const item = (id: string, more: Partial<DiaItem> = {}): DiaItem => ({ id, title: id, source: 'gmail', url: '', detail: '', at: on(8), first: on(8), status: 'open', ...more })
const meeting = (id: string, start: number, end: number, more: Partial<Meeting> = {}): Meeting => ({ id, title: id, source: 'google-calendar', url: '', detail: '', at: start, start, end, notes: '', ...more })
const state = (more: Partial<DiaState> = {}): DiaState => ({ settings: { ...defaults, enabled: true, ai: true }, runs: [], items: [], plans: [], meetings: [], digest: [], days: {}, today: 0, week: 0, ...more })

describe('the day', () => {
  it('reads marks in the brief and speaks it without them', () => {
    const glance = 'Launch still needs [0|an owner] and [2|the lease] is due.'
    expect(plain(glance)).toBe('Launch still needs an owner and the lease is due.')
    expect(glanceParts(glance)).toEqual([{ text: 'Launch still needs ' }, { text: 'an owner', pick: 0 }, { text: ' and ' }, { text: 'the lease', pick: 2 }, { text: ' is due.' }])
    expect(glanceParts('Plain day.')).toEqual([{ text: 'Plain day.' }])
  })
  it('floats three at most, keeps picks in place once done, and fills gaps only with pressing work', () => {
    const today = '2026-12-23', now = on(10)
    const items = [item('b', { day: today, first: 2 }), item('a', { day: today, first: 1, status: 'done', completedAt: on(9) }), item('someday'), item('due', { due: on(16) })]
    expect(floating(items, now).map((i) => i.id)).toEqual(['a', 'b', 'due'])
    expect(floating([item('x'), item('y'), item('z'), item('w')], now)).toHaveLength(3)
    expect(floating([item('x', { day: '2026-12-22' }), item('gone', { status: 'archived', day: today })], now).map((i) => i.id)).toEqual(['x'])
  })
  it('knows what each hour is for', () => {
    const s = state({ meetings: [meeting('Launch', on(11), on(11, 45), { notes: 'x' }), meeting('Sync', on(16, 30), on(17)), meeting('Holiday', on(0), on(23, 59))] })
    const see = (t: number, now = on(20)) => viewAt(timeline(s, now), t, now, 15).view
    expect([on(8, 30), on(9, 30), on(10, 45), on(11, 10), on(12), on(14), on(17, 50), on(19, 50)].map((t) => see(t))).toEqual(['brief', 'read', 'prep', 'live', 'recap', 'free', 'close', 'night'])
    expect(see(on(12), on(9))).toBe('free')
    const day = timeline(s, on(9))
    expect(day.stops.map((x) => x.label).filter((l) => /Free|Launch|Sync/.test(l))).toHaveLength(3)
    expect([day.from, day.to]).toEqual([on(7), on(20)])
    const late = timeline(state({ meetings: [meeting('Night', on(21), on(22))] }), on(9))
    expect(late.to).toBe(on(23))
  })
  it('says only what is left, and closes the day in the evening', () => {
    const s = state({ items: [item('Answer Leah', { day: '2026-12-23', why: 'She asked twice. It was about June.', draft: 'Yes' }), item('Old', { day: '2026-12-23', status: 'done', completedAt: on(8, 5) })], meetings: [meeting('Launch review', on(11), on(12)), meeting('Design sync', on(10, 0, 24), on(11, 0, 24))] })
    const morning = spoken(s, on(8, 30))
    expect(morning[0].text).toBe('Good morning. One thing matters today.')
    expect(morning[1]).toMatchObject({ text: 'Answer Leah. She asked twice. A reply is ready.', item: 'Answer Leah' })
    expect(morning.map((l) => l.text).join(' ')).not.toContain('Old')
    expect(spoken(s, on(14)).some((l) => l.text.includes('Launch review'))).toBe(false)
    const evening = spoken(s, on(18)).map((l) => l.text)
    expect(evening[0]).toBe('One done today.')
    expect(evening.at(-1)).toMatch(/^Tomorrow starts at 10.* with Design sync\.$/)
    expect(spoken(state(), on(9)).length).toBeGreaterThan(0)
    expect(spokenPlan(s, 'week', on(9))[0].text).toBe('There are no goals for this week yet.')
  })
  it('keeps the last delivery of stories only', () => {
    const story = (id: string, at: number, more = {}) => ({ ...item(id), at, topics: [], score: 1, vote: 0, why: '', ...more })
    const s = state({ runs: [{ id: 'r', job: 'digest', at: on(9), status: 'done', tokens: 0, text: '', late: false, links: [] }], digest: [story('1', on(9)), story('2', on(9) - 1), story('x', on(9) - 2, { dismissed: true }), story('old', on(9, 0, 22))] })
    expect(todaysStories(s).map((d) => d.id)).toEqual(['1', '2'])
  })
  it('understands what is typed into the one box', () => {
    const now = on(10)
    expect(parseEntry('return the library books', now)).toEqual({ title: 'Return the library books', due: undefined, start: undefined, end: undefined })
    expect(parseEntry('Pay rent tomorrow', now)).toMatchObject({ title: 'Pay rent', due: endOfDay(on(9, 0, 24)) })
    expect(parseEntry('Design sync tomorrow 3-4pm', now)).toMatchObject({ title: 'Design sync', start: on(15, 0, 24), end: on(16, 0, 24) })
    expect(parseEntry('Call Ravi at 16:30', now)).toMatchObject({ title: 'Call Ravi', due: on(16, 30), end: on(17) })
    expect(parseEntry('Review on friday at 9am', now)).toMatchObject({ title: 'Review', start: on(9, 0, 25) })
    expect(parseEntry('Read chapter 4', now)).toMatchObject({ title: 'Read chapter 4', due: undefined })
    expect(parseEntry('Buy 3 to 4 lamps', now).start).toBeUndefined()
    expect(parseEntry('tomorrow', now).title).toBe('Tomorrow')
  })
  it('names due times in plain words', () => {
    const now = on(10)
    expect(dueLabel(item('a', { due: endOfDay(now) }), now)).toBe('Due today')
    expect(dueLabel(item('a', { due: on(9, 0, 22) }), now)).toBe('Overdue')
    expect(dueLabel(item('a', { due: on(9, 0, 24) }), now)).toBe('Due tomorrow')
    expect(dueLabel(item('a'), now, 'Gmail')).toBe('Gmail')
  })
  it('hears a question about the day and nothing else', () => {
    for (const yes of ['What’s my day?', "what's my day like today", 'Dia, brief me', 'Read me my day', 'summarise my day']) expect(asksForDay(yes), yes).toBe(true)
    for (const no of ['Brief me on the lease', 'Write a summary of my day in Notes', 'open my calendar']) expect(asksForDay(no), no).toBe(false)
  })
})
