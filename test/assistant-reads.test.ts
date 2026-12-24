import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../src/core/relay'
import { aboutApps, parseItems } from '../src/core/dia/sources'
import { asksSomething } from '../src/shared/dia-day'
import type { DiaRun, Source } from '../src/shared/dia'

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
    expect(seen[0]).toContain('"foundJustNow":{"Gmail":1}')
    expect(seen[0]).toContain('Slack needs you to sign in.')
    expect(run.unread).toEqual([
      { source: 'notion', why: 'You haven’t let me read Notion.', fix: 'choose' }, { source: 'slack', why: 'Slack needs you to sign in.', fix: 'connect' }])
    const reads = dia.store.state().reads!
    expect(reads.gmail).toMatchObject({ found: 1 })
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
