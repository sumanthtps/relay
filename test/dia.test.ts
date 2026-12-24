import { it, expect, describe, vi, afterEach } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../src/core/relay'
import { dateKey, defaults, period, type Meeting } from '../src/shared/dia'
import { floating } from '../src/shared/dia-day'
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
    expect(fires.some((x) => x.job === 'after')).toBe(false)
    const recap = (m: Partial<Meeting>) => schedule(settings, fri, [{ ...meeting, ...m }]).find((x) => x.job === 'after')?.time
    expect(recap({ notes: 'Ship it' })).toBe(meeting.end + 5 * minute)
    expect(recap({ transcript: '/tmp/x' })).toBe(meeting.end)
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

it('waits for an app to be ready before reading it, and says when it needs a sign-in', async () => {
  vi.stubEnv('FAKE_DIA', '1')
  vi.stubEnv('FAKE_SLOW_APPS', '1500')
  const dir = mkdtempSync(join(tmpdir(), 'dia-'))
  const ready = join(dir, 'ready.log')
  vi.stubEnv('FAKE_READY_LOG', ready)
  const relay = new Relay(dir)
  relay.engines.claudeCli.path = resolve('test/fakes/fake-claude.mjs')
  relay.dia.configure({ sources: ['google-calendar'] })
  expect((await relay.dia.run('calendar')).status).toBe('done')
  expect(readFileSync(ready, 'utf8').trim()).toBe('[]')
  vi.stubEnv('FAKE_SLOW_APPS', '')
  vi.stubEnv('FAKE_SIGNED_OUT', 'claude.ai Google Calendar')
  // The page may still say connected from its last look. The read itself has to notice.
  const none = () => {}
  await expect(collect(relay, 'google-calendar', 0, new AbortController().signal, none)).rejects.toThrow('Google Calendar needs you to sign in. Open Connectors in Settings and press Sign in.')
  await relay.connectorStatus(null, true)
  await expect(collect(relay, 'google-calendar', 0, new AbortController().signal, none)).rejects.toThrow('Google Calendar needs you to sign in')
  vi.unstubAllEnvs()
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

const answer = (body: unknown) => ({
  ok: true, text: JSON.stringify(body), structured: null, usage: { inputTokens: 40, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
  nativeId: null, cancelled: false, limitReached: null, error: null
})
const item = (id: string, more = {}) => ({ ...entry('gmail', id, 'https://example.org/' + id), id, status: 'open' as const, first: 1, ...more })

it('prepares a meeting while the digest is still running', async () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  const d = relay.dia
  d.store.put('meetings', meeting)
  let release = () => {}
  const held = new Promise<void>((r) => { release = r })
  vi.spyOn(relay, 'oneShot').mockImplementation(async ({ prompt }) => {
    if (prompt.includes('Summarize today')) await held
    return answer({ text: 'Done' })
  })
  const slow = d.run('daily')
  expect((await d.run('prep', meeting.id)).status).toBe('done')
  expect(d.store.all('runs').find((r) => r.job === 'daily')?.status).toBe('running')
  await expect(d.run('morning')).rejects.toThrow('already running')
  release()
  expect((await slow).status).toBe('done')
  relay.db.close()
})

it('floats the picks of the brief with a reason and a draft, and lets go of earlier picks', async () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  const d = relay.dia, today = dateKey(new Date())
  d.store.put('items', item('lease', { source: 'Manual' }))
  d.store.put('items', item('old', { day: today }))
  d.store.put('items', item('finished', { status: 'done', completedAt: Date.now() }))
  vi.spyOn(relay, 'oneShot').mockImplementation(async ({ prompt }) => {
    const rows = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1, prompt.lastIndexOf('</data>')))
    return answer({ text: 'Brief', data: { glance: 'The [0|lease] is due.', top: [{ title: 'Answer the landlord', why: 'It lapses today.', draft: 'Yes please.', index: rows.findIndex((r: any) => r.id === 'lease') }, { title: 'Call Leah', index: null }] } })
  })
  const run = await d.run('morning')
  expect(run.data?.top?.map((t) => t.item)).toEqual(['lease', d.store.all('items').find((i) => i.title === 'Call Leah')!.id])
  expect(d.store.get('items', 'lease')).toMatchObject({ day: today, why: 'It lapses today.', draft: 'Yes please.', title: 'lease' })
  expect(d.store.get('items', 'old')?.day).toBeUndefined()
  expect(floating(d.store.all('items'), Date.now()).map((i) => i.title).sort()).toEqual(['Call Leah', 'lease'])
  relay.db.close()
})

it('suggests work is done with a source and never finishes it alone', async () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  const d = relay.dia
  d.store.put('items', item('leah'))
  vi.spyOn(await import('../src/core/dia/sources'), 'local').mockReturnValue([entry('gmail', 'I replied', 'https://example.org/sent')])
  const model = vi.spyOn(relay, 'oneShot').mockResolvedValue(answer({ text: 'Checked', done: [{ item: 0, proof: 'You replied at 10:12', index: 0 }, { item: 9, proof: 'Nothing', index: 0 }, { item: 0, proof: 'No source', index: 40 }] }))
  await d.run('pending')
  expect(model.mock.calls[0][0].prompt).toContain('"openWork":[{"item":0,"title":"leah"')
  expect(d.store.get('items', 'leah')).toMatchObject({ status: 'open', proof: { text: 'You replied at 10:12', url: 'https://example.org/sent' } })
  d.store.put('items', { ...d.store.get('items', 'leah')!, proof: { text: 'You replied', url: 'https://example.org/sent', refused: true } })
  await d.run('pending')
  expect(d.store.get('items', 'leah')?.proof?.refused).toBe(true)
  relay.db.close()
})

it('writes the recap while people talk and has it ready when they stop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dia-')), relay = new Relay(dir), d = relay.dia, path = join(dir, 'talk.txt')
  writeFileSync(path, 'You: We launch on Thursday.\n'.repeat(20))
  d.store.put('meetings', { ...meeting, transcript: path })
  const seen: string[] = []
  vi.spyOn(relay, 'oneShot').mockImplementation(async ({ prompt }) => {
    seen.push(prompt)
    return answer({ glance: 'You launch on Thursday.', decisions: seen.length > 1 ? ['Launch on Thursday', 'Ravi writes the notes'] : ['Launch on Thursday'] })
  })
  expect(await d.catchUp(meeting.id)).toBe(false)
  expect(d.store.get('meetings', meeting.id)).toMatchObject({ recapData: { decisions: ['Launch on Thursday'] } })
  expect(d.store.get('meetings', meeting.id)?.recap).toBeUndefined()
  await d.catchUp(meeting.id)
  expect(seen).toHaveLength(1)
  appendFileSync(path, 'Others: Ravi writes the notes.\n')
  expect(await d.catchUp(meeting.id, true)).toBe(true)
  expect(seen[1]).toContain('Ravi writes the notes')
  expect(seen[1].match(/We launch on Thursday/g)).toBeNull()
  expect(d.store.get('meetings', meeting.id)).toMatchObject({ recap: 'You launch on Thursday.' })
  expect(d.store.all('runs').filter((r) => r.job === 'after')).toHaveLength(1)
  relay.db.close()
})

it('remembers how much was finished after the work itself expires, and moves the old fifteen stories to five', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dia-')), relay = new Relay(dir), store = relay.dia.store, then = Date.now() - 40 * day
  store.put('items', item('gone', { status: 'done', completedAt: then }))
  store.put('items', item('now', { status: 'done', completedAt: Date.now() }))
  store.prune(Date.now())
  expect(store.all('items').map((i) => i.id)).toEqual(['now'])
  expect(store.state().days).toEqual({ [dateKey(new Date(then))]: 1, [dateKey(new Date())]: 1 })
  relay.db.kvDelete('dia:five')
  relay.db.kvSet('dia:settings', { ...defaults, count: 15 })
  store.settle()
  expect(store.settings.count).toBe(5)
  relay.dia.configure({ count: 15 })
  store.settle()
  expect(store.settings.count).toBe(15)
  relay.db.close()
})

it('says what a run would cost, and never prices older runs', async () => {
  const relay = new Relay(mkdtempSync(join(tmpdir(), 'dia-')))
  const d = relay.dia
  vi.spyOn(relay, 'oneShot').mockResolvedValue({ ...answer({ text: 'Done' }), usage: { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 } })
  const run = await d.run('daily')
  expect(run.spent?.usd).toBeCloseTo(0.61)
  expect(d.store.state().spend?.week).toMatchObject({ usd: expect.closeTo(0.61), unknown: 0 })
  d.store.put('runs', { id: 'old', job: 'daily', at: Date.now(), status: 'done', late: false, links: [], text: '', tokens: 500 })
  expect(d.store.state().spend?.today).toMatchObject({ usd: expect.closeTo(0.61), unknown: 500 })
  relay.db.close()
})
