import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../src/core/relay'
import { found } from '../src/core/dia/found'
import { aboutApps, parseItems } from '../src/core/dia/sources'
import { asksSomething } from '../src/shared/dia-day'
import { schedule } from '../src/core/dia/scheduler'
import { booked, freeAfter, timeline, viewAt } from '../src/shared/dia-day'
import { defaults, type DiaRun, type Meeting, type Source } from '../src/shared/dia'

const make = () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'reads-')))
  relay.engines.claudeCli.path = resolve('test/fakes/fake-claude.mjs')
  const seen: string[] = []
  vi.spyOn(relay.dia as any, 'model').mockReturnValue({ engine: 'claude', model: 'haiku' })
  vi.spyOn(relay, 'oneShot').mockImplementation(async (o: any) => { seen.push(o.prompt); return { ok: true, text: '{"text":"","data":{"glance":"One mail."}}', usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 } } as any })
  return { relay, dia: relay.dia, seen }
}
const ask = (dia: Relay['dia'], text: string) => dia.run('ask', undefined, false, false, text)
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('a question', () => {
  const all: Source[] = ['google-calendar', 'gmail', 'slack']
  it('is about the apps it names, or means', () => {
    expect(aboutApps('Any new emails from Leah?', all)).toEqual({ read: ['gmail'], closed: [] })
    expect(aboutApps('What meetings do I have on Friday?', all).read).toEqual(['google-calendar'])
    expect(aboutApps('What needs a reply?', all).read).toEqual(all)
    expect(aboutApps('Is there anything in Notion or Gmail about the lease?', all)).toEqual({ read: ['gmail'], closed: ['notion'] })
    for (const q of ['Plan the rest of today', 'What did I finish this week?', 'Break this to-do into small steps: Pay rent']) expect(aboutApps(q, all), q).toEqual({ read: [], closed: [] })
  })
  it('can be typed without a question mark', () => {
    for (const q of ['Check my email', 'read my inbox', 'Summarise Slack', 'any new mail']) expect(asksSomething(q), q).toBe(true)
    for (const t of ['Read chapter 4', 'Check the tyres', 'Email Leah']) expect(asksSomething(t), t).toBe(false)
  })
  it('opens the app there and then, and says which ones it could not open', async () => {
    vi.stubEnv('FAKE_DIA', '1')
    vi.stubEnv('FAKE_SIGNED_OUT', 'claude.ai Slack')
    const { relay, dia, seen } = make()
    dia.configure({ sources: ['gmail', 'slack'] })
    const run = await ask(dia, 'Anything in my mail, Slack or Notion about the launch?')
    expect(run.status, run.text).toBe('done')
    expect(seen[0]).toContain('Review launch checklist')
    expect(seen[0]).toContain('"foundJustNow":{"Gmail":{"found":2,"unread":1}}')
    expect(seen[0]).toContain('Please agree on owners by Friday.')
    expect(seen[0]).toContain('Slack needs you to sign in.')
    expect(run.unread).toEqual([
      { source: 'notion', why: 'You haven’t let me read Notion.', fix: 'choose' }, { source: 'slack', why: 'Slack needs you to sign in.', fix: 'connect' }])
    const reads = dia.store.state().reads!
    expect(reads.gmail).toMatchObject({ found: 2 })
    expect(reads.gmail!.at).toBeGreaterThan(0)
    expect(reads.slack).toMatchObject({ trouble: { fix: 'connect' } })
    expect(reads.slack!.at).toBeUndefined()
    vi.stubEnv('FAKE_SIGNED_OUT', '')
    await relay.connectorStatus(null, true)
    await ask(dia, 'Check Slack')
    expect(dia.store.state().reads!.slack!.found).toBe(1)
    expect(dia.store.state().reads!.slack!.trouble).toBeUndefined()
    relay.db.close()
  }, 60_000)
  it('about nothing outside opens no app', async () => {
    vi.stubEnv('FAKE_DIA', '1')
    const { relay, dia } = make()
    dia.configure({ sources: ['gmail'] })
    await ask(dia, 'What should I do next?')
    expect(dia.store.state().reads).toEqual({})
    relay.db.close()
  }, 30_000)
})

it('keeps mail that has no link of its own, and a list with words around it', () => {
  const rows = parseItems('gmail', 'Here you go:\n[{"id":"a","title":"One"},{"id":"b","title":"Two"}]\nDone.')
  expect(rows.map((r) => r.title)).toEqual(['One', 'Two'])
  expect(new Set(rows.map((r) => r.id)).size).toBe(2)
  expect(parseItems('slack', '[{"title":"One"}]')).toEqual([])
})

it('looks once more after a check that could not open an app, but not when you need to sign in', async () => {
  const { relay, dia } = make(), d = dia as any, now = Date.now(), minute = 60000
  const fire = { job: 'pending', time: now - 60 * minute, key: 'pending:x' }
  const run = (more: Partial<DiaRun>) => [{ id: 'r', job: 'pending', at: now - 40 * minute, status: 'done', skipped: ['gmail'], ...more } as DiaRun]
  expect(d.again(fire, run({ skipped: undefined }), now)).toBe(false)
  expect(d.again(fire, run({ at: now - minute }), now)).toBe(false)
  expect(d.again(fire, run({ unread: [{ source: 'gmail', why: '', fix: 'connect' }] }), now)).toBe(false)
  expect(d.again({ ...fire, time: now - 200 * minute }, run({}), now)).toBe(false)
  expect(d.again(fire, run({}), now)).toBe(true)
  expect(d.again(fire, run({}), now)).toBe(false)
  relay.db.close()
})

describe('your own time in the calendar', () => {
  const day = (h: number, m = 0) => +new Date(2026, 11, 23, h, m), iso = (h: number) => new Date(day(h)).toISOString()
  const event = (id: string, from: number, to: number, more = {}) => ({ id, title: id, url: 'https://example.org/' + id, start: iso(from), end: iso(to), ...more })
  const rows = parseItems('google-calendar', JSON.stringify([
    event('focus', 9, 11, { others: 0, declined: false }), event('review', 10, 11, { others: 3 }), event('no', 12, 13, { others: 2, declined: true }), event('unsure', 15, 16)])) as Meeting[]
  const state = { settings: { ...defaults, enabled: true, transcribe: true, morning: '08:00', summary: '18:00' }, items: [], meetings: rows, plans: [], digest: [], runs: [], days: {} }
  it('is kept, and declined events are not', () => {
    expect(rows.map((m) => [m.title, m.alone])).toEqual([['focus', true], ['review', false], ['unsure', false]])
  })
  it('is never prepared, transcribed or recapped', () => {
    const jobs = schedule(state.settings, new Date(day(8, 30)), rows.map((m) => ({ ...m, notes: 'mine' }))).filter((f) => f.meeting)
    expect(jobs.some((f) => f.meeting === rows[0]!.id)).toBe(false)
    expect(new Set(jobs.map((f) => f.meeting)).size).toBe(2)
  })
  it('takes up time on the page, but gives way to a meeting', () => {
    const at = timeline(state, day(8, 30))
    expect(at.meetings).toHaveLength(3)
    expect(freeAfter(at.meetings, day(9), day(18))!.from).toBe(day(11))
    expect(viewAt(at, day(8, 45), day(8, 45), 10).view).not.toBe('prep')
    expect(viewAt(at, day(9, 15), day(9, 15), 10)).toMatchObject({ view: 'live', meeting: { title: 'focus' } })
    expect(viewAt(at, day(10, 15), day(10, 15), 10).meeting!.title).toBe('review')
    expect([booked(rows), booked([rows[1]!]), booked(rows, 1)]).toEqual(['events', 'meeting', 'event'])
  })
})

describe('an answer about an app', () => {
  it('has who, when and a link from the app itself, and no link the model made up', async () => {
    vi.stubEnv('FAKE_DIA', '1')
    const { relay, dia } = make(), asked: any[] = []
    dia.configure({ sources: ['gmail', 'slack'] })
    vi.spyOn(relay, 'oneShot').mockImplementation(async (o: any) => {
      asked.push(o)
      const rows = JSON.parse(/\n(\[.*\])<\/data>/s.exec(o.prompt)![1]!), n = rows.findIndex((r: any) => r.title === 'Review launch checklist')
      return { ok: true, text: JSON.stringify({ data: { glance: 'One needs you.', items: [
        { title: 'Agree on owners', who: 'Somebody', why: 'By Friday.', index: n }, { title: 'In Slack', url: 'https://example.org/slack/1' }, { title: 'Made up', url: 'https://evil.example/' }], rest: 'One is about lunch.' } }), usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 } } as any
    })
    const run = await ask(dia, 'Anything new in Gmail or Slack?')
    expect(run.status, run.text).toBe('done')
    expect(asked[0].effort).toBe('low')
    expect(run.data!.items).toMatchObject([{ title: 'Agree on owners', who: 'Leah', url: 'https://mail.example.org/1' }, { url: 'https://example.org/slack/1' }, { title: 'Made up' }])
    expect(run.data!.items![0]!.at).toBeGreaterThan(0)
    expect(run.data!.items![2]!.url).toBeUndefined()
    expect(run.data!.rest).toBe('One is about lunch.')
    relay.db.close()
  }, 60_000)
  it('keeps one row for a thread, with its newest message and the text that was opened', () => {
    const m = (id: string, at: number, more = {}) => ({ id, threadId: 't', sender: 'a@example.org', subject: 'Plan', internalDate: String(1700000000000 + at), snippet: 'Short', ...more })
    const { rows, unread } = found('gmail', [JSON.stringify({ threads: [{ messages: [m('1', 1), m('2', 2, { labelIds: ['UNREAD'] })] }] }), JSON.stringify({ messages: [m('1', 1, { plaintextBody: 'Old' }), m('2', 2, { labelIds: ['UNREAD'], plaintextBody: 'The whole text' })] })])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: '2', who: 'a@example.org', at: 1700000000002 })
    expect(rows[0]!.detail).toContain('The whole text')
    expect(unread).toBe(1)
  })
  it('is empty when the app found nothing, and keeps answers it does not know as they are', () => {
    expect(found('gmail', ['{}']).rows).toEqual([])
    expect(found('google-calendar', ['{"calendars":[{"id":"a"}]}', '{"defaultReminders":[],"summary":"a"}']).rows).toEqual([])
    expect(found('google-calendar', [JSON.stringify({ events: [{ id: 'e', summary: 'Sync', start: { dateTime: '2026-12-28T10:00:00Z' }, end: { dateTime: '2026-12-28T11:00:00Z' }, attendees: [{ self: true, responseStatus: 'declined' }, { email: 'b@example.org' }] }] })]).rows[0]!.detail).toContain('"myAnswer":"declined"')
    expect(found('gmail', ['Two mails']).rows[0]!.detail).toBe('Two mails')
    expect(found('slack', ['x'.repeat(50000), 'y'.repeat(50000)]).rows.map((r) => r.detail.length)).toEqual([15000, 15000])
  })
})
