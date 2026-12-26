import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CodeReviewer, joinFindings } from '../src/core/codereview-runner'
import type { Relay } from '../src/core/relay'
import * as github from '../src/core/review'
import * as local from '../src/core/localModels'
import * as history from '../src/core/reviewHistory'
import * as review from '../src/core/codereview'
import { localPieces } from '../src/core/reviewLocal'
import { mergeOrder, rateFiles } from '../src/shared/reviewRisk'
import { issueKeys, notesFor, readSource, repeatsNote } from '../src/shared/reviewApps'

const url = 'https://github.com/team/shop/pull/24'
const file = (path: string, rows: string[], start = 1) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${start},1 +${start},${rows.length} @@\n${rows.join('\n')}\n`
const risky = file('src/refund.ts', [' export function refund() {', '+  const key = randomUUID()', '+  return bank.pay(key)', ' }'])
const calm = file('src/label.ts', ['+export const label = "Refund"'])
const diff = risky + calm
const info = { title: 'Retry refunds', url, body: '', headRefName: 'pay', baseRefName: 'main', additions: 3, deletions: 0, changedFiles: 2, author: 'pat', headRefOid: 'a'.repeat(40) }
const double = { file: 'src/refund.ts', line: 2, title: 'It can refund twice', detail: 'Each try makes a new key.', severity: 'high', suggestion: null, fixFrom: 2, fixTo: 2, fixCode: '  const key = refund.id', basis: null, seesFile: null, seesLine: null }

function fixture(answer: (o: any) => unknown = () => ({ summary: 'Refunds retry.', findings: [double], reviewers: [] })) {
  const storage = new Map<string, unknown>()
  const calls: any[] = []
  const relay = {
    localPrefs: () => ({ ctx: 8192, keep: false, auto: true }),
    db: { kvGet: (k: string) => structuredClone(storage.get(k)), kvSet: (k: string, v: unknown) => storage.set(k, structuredClone(v)), kvDelete: (k: string) => storage.delete(k), listProjects: () => [] },
    emit: vi.fn(), catalog: () => [],
    oneShot: async (o: any) => { calls.push(o); const structured = answer(o); return structured instanceof Error ? { ok: false, error: structured.message, structured: null, text: '' } : { ok: true, structured, text: '', usage: null } }
  }
  vi.spyOn(github, 'fetchPr').mockResolvedValue({ info, diff })
  vi.spyOn(github, 'pullHead').mockResolvedValue(info.headRefOid)
  vi.spyOn(github, 'ghPath').mockReturnValue(null)
  vi.spyOn(history, 'reviewHistory').mockResolvedValue({ text: '', report: { lookups: [], sources: [] } })
  const reviewer = new CodeReviewer(relay as unknown as Relay)
  const team = (...models: string[]) => reviewer.setConfig({ reviewers: models.map((model) => ({ model, effort: 'low' as const })), consolidator: { model: 'gpt-6-luna', effort: 'low' } })
  const finish = async (id: string) => { await vi.waitFor(() => expect(reviewer.get(id)?.status).not.toBe('running')); return reviewer.get(id)! }
  return { reviewer, calls, team, finish }
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('who reads what', () => {
  it('gives every file to the merger and only risky files to the others', async () => {
    const { reviewer, calls, team, finish } = fixture()
    team('sonnet', 'gpt-6-luna')
    const r = await finish((await reviewer.start(url)).id)
    const luna = calls.find((c) => c.model === 'gpt-6-luna')!, sonnet = calls.find((c) => c.model === 'sonnet')!
    expect(luna.prompt).toContain('+++ b/src/label.ts')
    expect(luna.jsonSchema.required).toContain('checks')
    expect(sonnet.prompt).toContain('+++ b/src/refund.ts')
    expect(sonnet.prompt).not.toContain('+++ b/src/label.ts')
    expect(r.reviewers.map((x) => [x.reads, x.files])).toEqual([['risky', 1], ['all', 2]])
    expect(r.files!.every((f) => f.read)).toBe(true)
  })

  it('skips the others when nothing is risky, and another reviewer takes over from one that fails', async () => {
    const quiet = fixture()
    vi.mocked(github.fetchPr).mockResolvedValue({ info, diff: calm })
    quiet.team('gpt-6-luna', 'sonnet')
    const r = await quiet.finish((await quiet.reviewer.start(url)).id)
    expect(r.reviewers.map((x) => x.status)).toEqual(['done', 'skipped'])
    expect(quiet.calls.map((c) => c.model)).toEqual(['gpt-6-luna', 'gpt-6-luna'])
    vi.restoreAllMocks()
    const broken = fixture((o) => o.model === 'gpt-6-luna' ? new Error('No plan left') : { summary: '', findings: [] })
    broken.team('gpt-6-luna', 'sonnet')
    const b = await broken.finish((await broken.reviewer.start(url)).id)
    expect(b.files!.map((f) => [f.path, f.read])).toEqual([['src/refund.ts', true], ['src/label.ts', true]])
    expect(b.reviewers.map((x) => x.status)).toEqual(['failed', 'done'])
  })

  it('answers each check, and sends words from the chat box to every reviewer', async () => {
    const { reviewer, calls, team, finish } = fixture((o) => ({ summary: '', findings: [], checks: [...o.prompt.matchAll(/^(c\d+)\. (.*)$/gm)].map(([, id, text]) => ({ id, state: text === 'Money is in cents' ? 'no' : 'yes', note: 'Seen', file: 'src/refund.ts', line: 2 })) }))
    team('gpt-6-luna', 'sonnet')
    reviewer.setConfig({ checks: [{ id: 'x', text: 'Money is in cents', scope: 'team/shop' }, { id: 'y', text: 'Other app', scope: 'team/other' }] })
    const r = await finish((await reviewer.start(url, undefined, { asks: ['watch the totals'] })).id)
    expect(r.checks!.find((c) => c.custom)).toMatchObject({ text: 'Money is in cents', state: 'no', file: 'src/refund.ts', line: 2 })
    expect(r.checks!.some((c) => c.text === 'Other app')).toBe(false)
    expect(calls.slice(0, 2).every((c) => c.prompt.includes('- watch the totals'))).toBe(true)
    expect(r.asks).toMatchObject([{ text: 'watch the totals', status: 'sent' }])
  })
})

describe('local reviewers', () => {
  it('joins comments that say the same thing near the same line, and nothing else', () => {
    const say = (line: number, title: string, detail: string) => ({ file: 'a.ts', line, severity: 'high' as const, title, detail, suggestion: null })
    const joined = joinFindings([
      { label: 'Luna', findings: [say(5, 'Retry creates another refund', 'Every attempt sends a different idempotency key')] },
      { label: 'Qwen', findings: [say(6, 'Another refund on retry', 'Each attempt creates a different idempotency key'), say(5, 'Missing timeout', 'The bank call can hang forever')] }
    ])
    expect(joined.map((c) => [c.title, c.reviewers])).toEqual([['Retry creates another refund', ['Luna', 'Qwen']], ['Missing timeout', ['Qwen']]])
  })
  it('keeps what only a local model said out of the review, and never swaps a failed one', async () => {
    const chat = vi.spyOn(local, 'chatLocal').mockResolvedValue({ text: '{"findings":[{"line":2,"severity":"high","title":"Odd key","detail":"x"}]}', elapsedMs: 1, tokensPerSecond: 1 })
    const { reviewer, calls, team, finish } = fixture((o) => o.jsonSchema === review.CONSOLIDATED_SCHEMA
      ? { summary: '', findings: [{ ...double, reviewers: ['gpt-6-luna'] }, { ...double, line: 3, title: 'Odd key', reviewers: ['Qwen 2.5 Coder 14B'] }] } : { summary: '', findings: [double] })
    team('gpt-6-luna', 'ollama:qwen2.5-coder:14b')
    const r = await finish((await reviewer.start(url)).id)
    expect(r.comments.map((c) => [c.title, !!c.aside])).toEqual([['It can refund twice', false], ['Odd key', true]])
    expect(calls.every((c) => !c.model.includes('qwen'))).toBe(true)
    chat.mockRejectedValue(new Error('Could not reach the local Ollama app.'))
    const calm = calls.length
    const again = await finish((await reviewer.start(url)).id)
    expect(again.reviewers[1]).toMatchObject({ status: 'failed', local: true, error: 'Could not reach the local Ollama app.' })
    expect(calls.length - calm).toBe(2)
    team('ollama:qwen2.5-coder:14b')
    await expect(reviewer.start(url)).rejects.toThrow('on your plans')
  })

  it('splits long files into pieces that fit', () => {
    const pieces = localPieces(file('src/long.ts', Array.from({ length: 600 }, (_, i) => `+const value${i} = ${'x'.repeat(40)}`)))
    expect(pieces.length).toBeGreaterThan(3)
    expect(pieces.every((p) => p.text.length < 9600)).toBe(true)
    expect(pieces.flatMap((p) => [...p.lines])).toHaveLength(600)
  })
})

describe('sending', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  const ready = async () => {
    const f = fixture()
    f.team('gpt-6-luna')
    const post = vi.spyOn(review, 'publishComment').mockResolvedValue({ url: url + '#1', id: 1 })
    const r = await f.finish((await f.reviewer.start(url)).id)
    return { ...f, post, r, c: r.comments[0]! }
  }

  it('waits five seconds, and undo keeps it off GitHub', async () => {
    const { reviewer, post, r, c } = await ready()
    const first = reviewer.send(r.id, c.id)
    expect(reviewer.get(r.id)!.comments[0]!.sending).toBeGreaterThan(Date.now())
    await vi.advanceTimersByTimeAsync(4500)
    expect(reviewer.undo(`${r.id}:${c.id}`)).toBe(true)
    expect(await first).toBeNull()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(post).not.toHaveBeenCalled()
    const second = reviewer.send(r.id, c.id)
    await vi.advanceTimersByTimeAsync(5100)
    expect(await second).toBe(url + '#1')
    expect(reviewer.get(r.id)!.comments[0]).toMatchObject({ published: url + '#1' })
  })

  it('moves a comment with its lines after a new commit, and holds back one whose lines changed', async () => {
    const { reviewer, post, r, c } = await ready()
    vi.mocked(github.pullHead).mockResolvedValue('b'.repeat(40))
    const shifted = file('src/refund.ts', ['+// A note.', ' export function refund() {', '+  const key = randomUUID()', '+  return bank.pay(key)', ' }'])
    vi.mocked(github.fetchPr).mockResolvedValue({ info: { ...info, headRefOid: 'b'.repeat(40) }, diff: shifted })
    const sent = reviewer.send(r.id, c.id)
    await vi.advanceTimersByTimeAsync(5100)
    await sent
    expect(post).toHaveBeenCalledWith(expect.anything(), 'b'.repeat(40), shifted, expect.objectContaining({ line: 3, fix: { from: 3, to: 3, code: '  const key = refund.id' } }))
    vi.mocked(github.fetchPr).mockResolvedValue({ info, diff })
    vi.mocked(github.pullHead).mockResolvedValue(info.headRefOid)
    const next = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(next.id)?.status).toBe('done'))
    vi.mocked(github.pullHead).mockResolvedValue('c'.repeat(40))
    vi.mocked(github.fetchPr).mockResolvedValue({ info: { ...info, headRefOid: 'c'.repeat(40) }, diff: risky.replace('randomUUID()', 'refund.id') })
    const held = reviewer.send(next.id, reviewer.get(next.id)!.comments[0]!.id)
    await vi.advanceTimersByTimeAsync(5100)
    expect(await held).toBeNull()
    expect(reviewer.get(next.id)!.comments[0]!.sendError).toContain('changed in a newer revision')
    expect(post).toHaveBeenCalledTimes(1)
    await expect(reviewer.publishAll(next.id, 'APPROVE', [])).rejects.toThrow('before you approve')
    expect(await reviewer.since(next.id)).toMatchObject({ files: ['src/refund.ts'], lines: 1 })
  })

  it('writes a fix as a GitHub suggestion on exactly its lines', () => {
    const c = { ...double, severity: 'high' as const, fix: { from: 2, to: 3, code: 'const a = `x`\n' } }
    expect(review.commentBody(c)).toContain('```suggestion\nconst a = `x`\n```')
    expect(review.inlinePlace(diff, c)).toEqual({ line: 3, side: 'RIGHT', start_line: 2, start_side: 'RIGHT' })
    expect(review.inlinePlace(diff, { ...c, fix: { from: 2, to: 40, code: '' } })).toBeNull()
    expect(review.commentBody({ ...c, fix: { from: 2, to: 2, code: '```js' } })).toContain('````suggestion')
  })
})

describe('what it knows', () => {
  const note = (text: string, source: string, kind: any) => ({ id: text, text, source, kind })
  it('reads only the links it supports', () => {
    expect(readSource('github.com/acme/ledger-api')).toMatchObject({ kind: 'repo', name: 'acme/ledger-api' })
    expect(readSource('https://www.notion.so/acme/Refund-rules-0123456789abcdef0123456789abcdef')).toMatchObject({ kind: 'notion', name: 'Refund rules' })
    expect(readSource('https://acme.slack.com/archives/C01')).toMatchObject({ kind: 'slack' })
    expect(readSource('https://linear.app/acme/project/payments-1a2b3c4d5e6f')).toMatchObject({ kind: 'linear', name: 'payments' })
    for (const bad of ['https://evil.com/notion.so', 'http://github.com/a/b', 'https://notion.so.evil.com/x', 'words']) expect(readSource(bad)).toBeNull()
    expect(issueKeys('PAY-212: fix UTF-8 and pay-3')).toEqual(['PAY-212'])
  })

  it('sends only notes a change needs and never lets a private one reach GitHub', async () => {
    const app = { repo: 'team/shop', sources: [{ id: '1', kind: 'slack' as const, url: '', name: '#payments', on: true }], notes: [note('Refunds must reuse the same bank key every time', '#payments', 'slack'), note('Phone numbers are digits', '#payments', 'slack'), note('Leave naming alone', 'You', 'you')] }
    expect(notesFor(app, diff).map((n) => n.text)).toEqual(['Leave naming alone', 'Refunds must reuse the same bank key every time'])
    expect(notesFor({ ...app, sources: [{ ...app.sources[0]!, on: false }] }, diff)).toHaveLength(1)
    expect(repeatsNote('As agreed, refunds must reuse the same bank key every time.', app.notes)).toBe(true)
    expect(repeatsNote('Use the same key for each try.', app.notes)).toBe(false)
    const { reviewer, calls, team, finish } = fixture(() => ({ summary: '', findings: [{ ...double, detail: 'Refunds must reuse the same bank key every time.' }] }))
    team('gpt-6-luna')
    reviewer.setConfig({ apps: { 'team/shop': app } })
    const r = await finish((await reviewer.start(url)).id)
    expect(calls[0].prompt).toContain('reuse the same bank key')
    expect(calls[0].prompt).not.toContain('Phone numbers')
    await expect(reviewer.send(r.id, r.comments[0]!.id)).rejects.toThrow('private note from #payments')
  })

  it('syncs with read-only tools, skips what did not change and keeps forgotten notes away', async () => {
    let changed = true
    const { reviewer, calls } = fixture(() => ({ found: true, changed, stamp: '2026-12-20', name: 'Refund rules', notes: ['Never pay twice', 'Email every change'] }))
    reviewer.setConfig({ apps: { 'team/shop': { repo: 'team/shop', sources: [{ id: '1', kind: 'notion', url: 'https://notion.so/x', name: 'Page', on: true }], notes: [] } } })
    let app = (await reviewer.syncApp('team/shop')).apps['team/shop']!
    expect(calls[0]).toMatchObject({ tools: true, readOnly: true })
    expect(app.notes.map((n) => [n.text, n.source])).toEqual([['Never pay twice', 'Refund rules'], ['Email every change', 'Refund rules']])
    reviewer.forgetNote('team/shop', app.notes[1]!.id)
    app = (await reviewer.syncApp('team/shop')).apps['team/shop']!
    expect(app.notes.map((n) => n.text)).toEqual(['Never pay twice'])
    changed = false
    app = (await reviewer.syncApp('team/shop')).apps['team/shop']!
    expect(calls[2].prompt).toContain('2026-12-20')
    expect(app.notes.map((n) => n.text)).toEqual(['Never pay twice'])
  })
})

describe('asking and ordering', () => {
  it('answers an instruction on an open review, adds what it finds and drops what no longer applies', async () => {
    const { reviewer, calls, team, finish } = fixture((o) => o.jsonSchema === review.ASK_SCHEMA ? { answer: 'Tests are left out now.', findings: [{ ...double, line: 3, title: 'The bank error is lost' }], drop: [JSON.parse(o.prompt.match(/Open comments \(data\):\n(.*)/)[1])[0].id] } : { summary: '', findings: [double] })
    team('gpt-6-luna')
    const r = await finish((await reviewer.start(url)).id)
    reviewer.ask(r.id, 'What happens here?', { file: 'src/refund.ts', line: 3 })
    await vi.waitFor(() => expect(reviewer.get(r.id)!.asks![0]!.status).toBe('done'))
    expect(calls.at(-1).prompt).toContain('line 3 of src/refund.ts')
    expect(calls.at(-1).prompt).not.toContain('+++ b/src/label.ts')
    const after = reviewer.get(r.id)!
    expect(after.asks![0]).toMatchObject({ answer: 'Tests are left out now.' })
    expect(after.comments.map((c) => [c.title, c.disposition])).toEqual([['It can refund twice', 'false-positive'], ['The bank error is lost', undefined]])
  })

  it('merges the pull request that others need first', () => {
    const uses = file('web/list.ts', ['+import { chunkPayouts } from "api"', '+render(chunkPayouts(rows))'])
    const defines = file('api/chunk.ts', ['+export function chunkPayouts(rows) { return rows }'])
    expect(mergeOrder([{ key: 'web', diff: uses }, { key: 'api', diff: defines }])).toEqual(['api', 'web'])
    const rated = rateFiles(risky + calm + file('test/refund.test.ts', ['+test()']) + file('package-lock.json', ['+x']))
    expect(rated.map((f) => [f.kind, f.order])).toEqual([['risky', 0], ['normal', 1], ['test', 2], ['quiet', 3]])
  })
})
