import { it, expect, describe, vi, afterEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../src/core/relay'
import { defaults, period, type Meeting } from '../src/shared/dia'
import { quiet, schedule, minute } from '../src/core/dia/scheduler'
import { parseItems, collect } from '../src/core/dia/sources'
import { entry, parseFeed, rank } from '../src/core/dia/digest'
import { day } from '../src/core/dia/store'
import { trim } from '../src/core/dia/jobs'

const settings = { ...defaults, enabled: true, ai: true }
const meeting: Meeting = {
  ...entry('calendar', 'Sync', 'https://example.org'),
  start: +new Date(2026, 11, 18, 10),
  end: +new Date(2026, 11, 18, 11),
  notes: ''
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
describe('Dia clock', () => {
  it('rolls over calendar periods and skips past meetings', () => {
    const fri = new Date(2026, 11, 18, 9, 52)
    const fires = schedule(settings, fri, [meeting])
    expect(fires.find((x) => x.job === 'prep')?.time).toBe(meeting.start - 15 * minute)
    expect(fires.find((x) => x.job === 'after')?.time).toBe(meeting.end + 5 * minute)
    expect(fires.filter((x) => x.job === 'morning')).toHaveLength(1)
    expect(fires.find((x) => x.job === 'weekly')?.time).toBe(+new Date(2026, 11, 18, 18))
    expect(fires.find((x) => x.job === 'daily')?.time).toBe(+new Date(2026, 11, 19, 18))
    expect(schedule(settings, new Date(meeting.start), [meeting]).some((x) => x.job === 'prep')).toBe(false)
    expect(period('week', new Date(2027, 0, 3))).toBe('2026-12-28')
    expect(
      schedule(settings, new Date(2028, 0, 3), [])
        .slice(0, 9)
        .map((x) => x.job)
    ).toEqual(expect.arrayContaining(['quarter', 'month', 'week']))
  })
  it('uses local time with overnight quiet hours', () => {
    for (const zone of ['Asia/Kolkata', 'America/New_York']) {
      vi.stubEnv('TZ', zone)
      expect(quiet(settings, new Date(2026, 2, 8, 7, 59))).toBe(true)
      expect(quiet(settings, new Date(2026, 2, 8, 8))).toBe(false)
      expect(quiet(settings, new Date(2026, 2, 8, 21))).toBe(true)
    }
  })
  it('runs once on wake, observes allowance and preserves accepted goals', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 18, 18, 34))
    const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
    const d = relay.dia
    const model = vi
      .spyOn(relay, 'oneShot')
      .mockResolvedValue({
        ok: true,
        text: '{"text":"Good day","goals":["Ship"],"actions":[{"title":"Review","urgent":true}]}',
        structured: null,
        usage: { inputTokens: 40, outputTokens: 20, cacheReadTokens: 700, cacheWriteTokens: 1 },
        nativeId: null,
        cancelled: false,
        limitReached: null,
        error: null
      })
    d.configure({ ...settings, ai: false })
    d.running = true
    for (let i = 0; i < 6; i++) await d.tick()
    expect(
      d.store
        .all('runs')
        .map((r) => r.job)
        .sort()
    ).toEqual(['morning', 'pending', 'weekly'])
    expect(d.store.state().today).toBe(183)
    expect(d.store.all('items')).toHaveLength(1)
    expect(d.store.all('runs').find((r) => r.job === 'morning')?.late).toBe(true)
    d.savePlan('day', 'Accepted', true)
    await d.run('morning')
    expect(d.store.all('plans')[0].goals).toBe('Accepted')
    d.configure({ allowance: 1 })
    vi.setSystemTime(Date.now() + 3600000)
    await d.tick()
    expect(model).toHaveBeenCalledTimes(4)
    d.stop()
    d.store.prune(Date.now() + 91 * day)
    expect(d.store.all('runs')).toHaveLength(0)
    d.clear()
    expect(d.store.all('plans')).toHaveLength(0)
    relay.db.close()
  })
})
it('filters unsafe URLs, malformed meetings, muted topics and duplicate feeds before ranking', () => {
  expect(parseItems('gmail', '[{"title":"no","url":"file:///tmp/x"}]')).toEqual([])
  expect(parseItems('google-calendar', '[{"title":"no","url":"https://example.org"}]')).toEqual([])
  const rss = parseFeed(
    '<rss><channel><item><title>RAG &amp; Rust</title><link>https://example.org/1</link></item></channel></rss>',
    'news'
  )
  const atom = parseFeed('<feed><entry><title>Rust</title><link href="https://example.org/2"/></entry></feed>', 'arXiv')
  const results = rank([...atom, ...rss, ...rss], settings, [])
  expect(results.map((x) => x.title)).toEqual(['RAG & Rust', 'Rust'])
  expect(rank(rss, { ...settings, topics: { RAG: -1 } }, [])).toEqual([])
  expect(rank(rss, { ...settings, muted: ['NEWS'] }, [])).toEqual([])
  expect(rank(rss, settings, [{ ...results[0], vote: 1 }])[0].score).toBe(results[0].score + 1)
  expect(trim(results, Buffer.byteLength(JSON.stringify(results[0])) + 10)).toHaveLength(1)
})
it('reads sources through isolated fake Claude and shares the calendar cache', async () => {
  vi.stubEnv('FAKE_DIA', '1')
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  relay.engines.claudeCli.path = resolve('test/fakes/fake-claude.mjs')
  const usage = vi.fn()
  for (const source of ['gmail', 'slack', 'linear', 'notion', 'google-calendar', 'youtube'] as const) {
    const rows = await collect(relay, source, Date.now() - day, new AbortController().signal, usage)
    expect(rows[0].source).toBe(source)
  }
  expect(usage).toHaveBeenCalledTimes(6)
  relay.dia.configure({ sources: ['google-calendar'] })
  const future = Date.now() + day
  relay.dia.store.put('meetings', {
    ...meeting, id: 'local-meeting', source: 'Manual', at: future, start: future, end: future + 30 * minute
  })
  expect((await relay.dia.run('calendar')).tokens).toBe(120)
  expect((await relay.dia.run('calendar')).tokens).toBe(0)
  expect(relay.dia.store.all('meetings')).toHaveLength(2)
  expect(relay.dia.store.get('meetings', 'local-meeting')?.source).toBe('Manual')
  relay.db.close()
}, 45_000)

it('retains pinned reports and saved stories through automatic cleanup', () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  const store = relay.dia.store
  const now = Date.now()
  const report = { job: 'daily', status: 'done', at: now - 91 * day, tokens: 0, late: false, links: [], text: 'Summary' } as const
  store.put('runs', { ...report, links: [], id: 'pinned', pinned: true })
  store.put('runs', { ...report, links: [], id: 'ordinary' })
  const story = { ...entry('Research', 'Guide', 'https://example.org/guide'), at: now - 31 * day, topics: [], score: 1, vote: 0, why: '' }
  store.put('digest', { ...story, id: 'saved', saved: true })
  store.put('digest', { ...story, id: 'unsaved' })
  store.prune(now)
  expect(store.state().runs.map((run) => run.id)).toEqual(['pinned'])
  expect(store.state().digest.map((item) => item.id)).toEqual(['saved'])
  relay.db.close()
})

it('runs each report, preserves plan ancestry, and ranks only known stories', async () => {
  const digest = await import('../src/core/dia/digest')
  vi.spyOn(digest, 'feeds').mockResolvedValue([
    entry('arXiv', 'RAG paper', 'https://arxiv.org/abs/example'),
    entry('other', 'Muted result', 'https://example.org/muted')
  ])
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  const d = relay.dia
  d.configure({ muted: ['muted'] })
  d.store.put('meetings', { ...meeting, notes: 'Bring designs' })
  const model = vi.spyOn(relay, 'oneShot').mockImplementation(async ({ prompt }) => {
    expect(prompt).not.toContain('Muted result')
    return {
      ok: true,
      text: JSON.stringify({
        text: 'Report',
        goals: ['A goal'],
        actions: [{ title: 'Follow up', index: 0 }],
        picks: [
          { index: 0, reason: 'Matches research' },
          { index: 99, reason: 'Unknown' }
        ]
      }),
      structured: null,
      usage: { inputTokens: 40, outputTokens: 20, cacheReadTokens: 700, cacheWriteTokens: 1 },
      nativeId: null,
      cancelled: false,
      limitReached: null,
      error: null
    }
  })
  for (const job of ['quarter', 'month', 'week', 'day', 'morning', 'daily', 'weekly', 'pending', 'prep', 'after', 'digest'] as const) {
    const report = await d.run(job, ['prep', 'after'].includes(job) ? meeting.id : undefined)
    expect(report.status).toBe('done')
  }
  const plans = d.store.all('plans')
  expect(plans.find((p) => p.level === 'day')?.parent).toBe(plans.find((p) => p.level === 'week')?.id)
  expect(model.mock.calls.find(([x]) => x.prompt.includes('Summarize decisions'))?.[0].prompt).toContain('Bring designs')
  expect(d.store.all('digest').map((x) => x.title)).toEqual(['RAG paper'])
  expect(d.store.all('meetings')[0].recap).toBe('Report')
  expect(d.store.all('items').some((x) => x.url === meeting.url)).toBe(true)
  relay.db.close()
})

it('never resurrects a report after clearing data mid-run', async () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  vi.spyOn(relay, 'oneShot').mockImplementation(
    ({ signal }) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(Error('Stopped'))))
  )
  const d = relay.dia
  const run = d.run('morning')
  await expect(d.run('daily')).rejects.toThrow('already running')
  d.clear()
  await run
  expect(d.store.all('runs')).toEqual([])
  relay.db.close()
})
