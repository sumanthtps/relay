/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'
import { rateFiles } from '../../src/shared/reviewRisk'
import { prefixDiffPaths } from '../../src/shared/reviewDiff'

const shots = process.env.SHOTS ?? join(tmpdir(), 'isles')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'isles-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const file = (path: string, rows: string[], start = 1) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${start},${rows.filter((r) => r[0] !== '+').length} +${start},${rows.filter((r) => r[0] !== '-').length} @@\n${rows.join('\n')}\n`
const refund = file('src/jobs/retry.ts', [" import { bank } from '../bank'", '+', '+export async function retryRefund(refund: Refund) {', '+  for (let attempt = 0; attempt < 5; attempt++) {', '+    const key = randomUUID()', '+    try {', '+      return await bank.refund(refund.id, { idempotencyKey: key })', '+    } catch (error) {', '+      await wait(2 ** attempt * 1000)', '+    }', '+  }', '+}', ' export default bank'])
const queue = file('src/jobs/queue.ts', [' export function start(queue: Queue) {', '-  queue.every(60_000, run)', '+  queue.every(5_000, run)', '+  queue.on("failed", retryRefund)', ' }'], 10)
const label = file('web/RefundList.tsx', Array.from({ length: 60 }, (_, i) => `+  <Row key={${i}} label="Refund ${i}" />`))
const tests = file('test/retry.test.ts', ["+import { retryRefund } from '../src/jobs/retry'", "+test('retries', async () => {", '+  await retryRefund(sample)', '+})'])
const diff = refund + queue + label + tests + file('package-lock.json', ['+  "bank": "2.1.0"'])
const pull = (repo: string, number: number, title: string, author: string, extra = {}) => ({ owner: 'acme', repo, number, url: `https://github.com/acme/${repo}/pull/${number}`, title, author, additions: 90, deletions: 4, changedFiles: 5, head: 'feat/x', base: 'main', commit: `${number}`.padEnd(40, 'a'), ...extra })
const run = (model: string, found: number, extra = {}) => ({ model, status: 'done', effort: 'medium', found, usage: null, error: null, seconds: 20, ...extra })
const base = { id: '', status: 'done', stage: 'Done', consolidator: run('gpt-6-luna', 3), error: null, reviewUrl: null, createdAt: Date.now() - 3600e3, summary: '', reviewers: [run('gpt-6-luna', 2, { reads: 'all', files: 5 }), run('gpt-6.1-terra', 1, { reads: 'risky', files: 2 }), run('ollama:qwen2.5-coder:14b', 1, { local: true })], comments: [] as any[] }
const by = (...reviewers: string[]) => ({ published: null, reviewers, suggestion: null })
const files = rateFiles(diff).map((f) => ({ ...f, read: f.kind !== 'quiet' }))
const main = { ...base, id: 'refund', pr: pull('payments', 214, 'Retry failed refunds', 'maya'), files, order: files.sort((a, b) => a.order - b.order).map((f) => f.path),
  summary: 'Refunds that fail are tried again up to five times. A retry can pay a customer twice, because each try sends a new key.',
  comments: [
    { id: 'twice', file: 'src/jobs/retry.ts', line: 5, title: 'A retry can refund twice', detail: 'Each try makes a new key, so the bank cannot tell a retry from a second refund. Use `refund.id`.', severity: 'high', ...by('GPT-6 Luna', 'GPT-6.1 Terra'), fix: { from: 5, to: 5, code: '    const key = refund.id' }, basis: 'Refund rules' },
    { id: 'lost', file: 'src/jobs/retry.ts', line: 9, title: 'The last error is lost', detail: 'After five tries nothing says why it failed.', checked: 'The catch block in src/jobs/retry.ts keeps nothing.', severity: 'medium', ...by('GPT-6 Luna') },
    { id: 'often', file: 'src/jobs/queue.ts', line: 11, title: 'It now runs every five seconds', detail: 'That is twelve times as often as before.', severity: 'medium', ...by('GPT-6.1 Terra'), unsettled: true },
    { id: 'gone', file: 'src/jobs/retry.ts', line: 7, title: 'The amount can be empty', detail: 'Nothing checked the amount.', severity: 'high', ...by('GPT-6 Luna'), resolved: true, fixedBy: 'refund() now stops when the amount is empty.' },
    { id: 'odd', file: 'test/retry.test.ts', line: 3, title: 'Sample is not defined', detail: 'It may fail.', severity: 'low', ...by('Qwen 2.5 Coder 14B'), aside: true }
  ],
  dropped: [{ title: 'The queue may start twice', file: 'src/jobs/queue.ts', line: 12, why: 'start() is only called once, in src/main.ts.' }],
  checks: [
    { id: 'c1', group: 'Error handling', text: 'Retries are bounded', state: 'yes', note: 'It stops after five.', file: 'src/jobs/retry.ts', line: 4 },
    { id: 'c2', group: 'Error handling', text: 'Failures are surfaced, not swallowed', state: 'no', note: 'The catch block drops the error.', file: 'src/jobs/retry.ts', line: 8 },
    { id: 'c3', group: 'Your checks', custom: 'mine', text: 'Money is always in cents', state: 'yes', note: 'No amounts change here.', file: null, line: null }
  ],
  walk: [{ file: 'src/jobs/retry.ts', line: 3, say: 'It starts here, with a new retry for refunds.' }, { file: 'src/jobs/queue.ts', line: 12, say: 'The queue calls it whenever a refund fails.' }],
  knew: [{ text: 'A refund must keep one key', source: 'Refund rules', kind: 'notion' }]
}
const pair = { ...base, id: 'pair', pr: pull('ledger-api', 491, 'Send payouts in chunks', 'ben'), related: [pull('shop-web', 140, 'Show chunked payouts', 'ben')], order: ['ledger-api#491', 'shop-web#140'], status: 'running', stage: 'Reviewers are reading', consolidator: null,
  reviewers: [{ ...run('gpt-6-luna', 0), status: 'running', reads: 'all' }, { ...run('sonnet', 0), status: 'running', reads: 'risky' }] }
db.kvSet('cr:index', ['refund', 'done', 'pair'])
db.kvSet('cr:refund', main)
db.kvSet('cr:diff:refund', diff)
const joined = { ...pair, id: 'done', status: 'done', createdAt: Date.now() - 7200e3, summary: 'Payouts are split into chunks.', consolidator: base.consolidator, reviewers: base.reviewers.slice(0, 2), files: rateFiles(prefixDiffPaths(queue, 'ledger-api#491') + prefixDiffPaths(label, 'shop-web#140')).map((f) => ({ ...f, read: true })),
  comments: [{ id: 'sum', file: 'shop-web#140/web/RefundList.tsx', line: 4, title: 'The total leaves out the last chunk', detail: 'See the other side.', severity: 'high', ...by('GPT-6 Luna'), sees: { file: 'ledger-api#491/src/jobs/queue.ts', line: 12 } }] }
db.kvSet('cr:done', joined)
db.kvSet('cr:diff:done', prefixDiffPaths(queue, 'ledger-api#491') + prefixDiffPaths(label, 'shop-web#140'))
db.close()
const row = (repo: string, number: number, title: string, author: string, kind: string, reviewers: unknown[] = []) => ({ number, title, url: `https://github.com/acme/${repo}/pull/${number}`, updatedAt: new Date(Date.now() - number * 60000).toISOString(), author, repo: `acme/${repo}`, kind, added: number, removed: 12, files: 4, reviewers })
const queues = {
  requested: [row('payments', 214, 'Retry failed refunds', 'maya', 'requested', [{ name: 'sam', state: 'waiting', at: null }]), row('search', 77, 'Rank by freshness', 'noor', 'requested', [{ name: 'sam', state: 'waiting', at: null }])],
  awaiting: [row('travel', 31, 'Offline maps', 'sam', 'awaiting', [{ name: 'maya', state: 'approved', at: new Date().toISOString() }, { name: 'ben', state: 'changes', at: new Date().toISOString() }, { name: 'noor', state: 'waiting', at: null }])],
  reviewed: [row('payments', 200, 'Round to cents', 'maya', 'reviewed', [{ name: 'sam', state: 'approved', at: new Date().toISOString() }])]
}
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: '/usr/bin:/bin', THUNDER_UNDO_MS: '1500' } })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  w.setDefaultTimeout(5000)
  await w.setViewportSize({ width: 1440, height: 900 })
  await app.evaluate(() => { (globalThis as any).__name = (f: unknown) => f })
  // Nothing here may reach GitHub. Every call that could is answered by the test and written down.
  await app.evaluate(({ ipcMain }, queues) => {
    const calls: [string, ...unknown[]][] = ((globalThis as any).calls = [])
    const fake = (name: string, answer: (...a: any[]) => unknown) => { ipcMain.removeHandler('relay:' + name); ipcMain.handle('relay:' + name, async (_e, ...a) => { calls.push([name, ...a]); try { return { ok: true, value: await answer(...a) } } catch (e) { return { ok: false, error: (e as Error).message } } }) }
    fake('crPullQueue', (kind) => (queues as any)[kind])
    fake('crMergePage', () => ({ rows: [], checked: 0, cursor: null }))
    fake('crThreads', (url) => String(url).includes('travel') ? [{ id: 'T1', path: 'src/jobs/queue.ts', line: 12, resolved: false, comments: [{ id: 5, author: 'ben', body: 'Can this miss a tile?', url: 'https://github.com/x', at: '' }] }] : String(url).includes('payments') ? [
      { id: 'B1', path: 'src/jobs/queue.ts', line: 13, resolved: false, answered: true, comments: [{ id: 6, author: 'review-helper', body: 'Consider a longer wait here.', url: 'https://github.com/x', at: '' }, { id: 7, author: 'maya', body: 'We tried that, it was too slow.', url: 'https://github.com/x', at: '' }] },
      { id: 'B2', path: 'src/jobs/queue.ts', line: 12, resolved: false, answered: false, comments: [{ id: 8, author: 'review-helper', body: 'This has no limit.', url: 'https://github.com/x', at: '' }] }] : [])
    fake('crSince', (id) => id === 'refund' ? { files: ['src/jobs/retry.ts'], lines: 6, answered: [] } : null)
    fake('crRerun', () => null)
    fake('crChecks', () => [{ target: 'x', sha: 'a', error: false, runs: [{ id: 1, name: 'build', status: 'completed', conclusion: 'success', url: '' }] }])
    fake('crFile', () => Array.from({ length: 60 }, (_, i) => `unchanged ${i + 1}`))
    fake('crPeople', () => ['maya', 'ben', 'lena'])
    for (const name of ['crAskPerson', 'crSend', 'crSendReview', 'crAnswerThread', 'crStart', 'crStartMany', 'crAsk', 'crProve', 'crFix', 'crRead', 'openExternal', 'localModelsStatus', 'crTryLocal', 'crSyncApp', 'crResolveThread']) fake(name, () => null)
    const model = (name: string, size: number) => ({ name, size, need: size * 1.2, prefs: { ctx: 8192, keep: false, auto: true }, checks: null })
    fake('localModelsStatus', () => ({ models: [model('qwen2.5-coder:14b', 9e9), model('qwen2.5-coder:32b', 20e9)], loaded: [], download: null, working: null, opensOllama: true, error: null, ram: 24 * 1024 ** 3, used: 9e9, disk: 200e9 }))
    fake('crTryLocal', () => ({ seconds: 4, found: true }))
  }, queues)
  const calls = (name: string) => app.evaluate((_e, name) => ((globalThis as any).calls as unknown[][]).filter((c) => c[0] === name).map((c) => c.slice(1)), name)
  const shot = (name: string) => w.screenshot({ path: join(shots, `${name}.png`) })
  const scan = async (name: string) => {
    await w.evaluate(axe.source)
    const found = await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('.isles'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.target.join(' ') + ' ' + (n.any[0]?.message ?? '')).join(' | ')}`))
    if (found.length) problems.push(...found.map((f: string) => `${name}: ${f}`))
  }
  const problems: string[] = []
  const step = async (name: string, work: () => Promise<void>) => { await work(); console.log('ok', name) }

  await w.getByRole('button', { name: 'Code review', exact: true }).first().click()
  await step('lists show every pull request and who reviews it', async () => {
    const land = w.locator('.isle-land:not(.isle-off)')
    await land.filter({ hasText: 'Retry failed refunds' }).waitFor()
    await w.waitForFunction(() => document.querySelectorAll('.isle-land:not(.isle-off)').length === 5)
    await w.waitForTimeout(700)
    await shot('1-sea')
    await scan('1-sea')
    await w.getByRole('button', { name: /^Mine in review/ }).click()
    await w.waitForFunction(() => document.querySelectorAll('.isle-land:not(.isle-off)').length === 1)
    assert.match(await w.locator('.isle-land .isle-faces').getAttribute('aria-label') ?? '', /maya approved\. ben asked for changes\. noor has not reviewed yet/)
    await shot('2-mine')
    await w.getByRole('button', { name: /^All/ }).click()
    await w.getByRole('button', { name: 'Show as a list' }).click()
    assert.equal(await w.locator('.isle-row-pr').count(), 5)
    await shot('3-rows')
    await scan('3-rows')
    await w.getByRole('button', { name: /^History/ }).click()
    assert.equal(await w.locator('.isle-row-pr').count(), 2)
    await w.getByRole('button', { name: /^Reviewed by me/ }).click()
    await w.getByText('You approved').waitFor()
    await w.getByRole('button', { name: /^All/ }).click()
    await w.getByRole('button', { name: 'Show islands' }).click()
  })
  await step('several links with words start one review', async () => {
    const box = w.getByRole('textbox', { name: 'Pull request links or instructions' })
    await box.fill('watch the totals')
    await box.press('Enter')
    await w.getByText('Next review').waitFor()
    await box.fill('https://github.com/acme/a/pull/1 https://github.com/acme/b/pull/2 and skip tests')
    await box.press('Enter')
    await w.waitForTimeout(150)
    assert.deepEqual(await calls('crStartMany'), [[['https://github.com/acme/a/pull/1', 'https://github.com/acme/b/pull/2'], { asks: ['watch the totals', 'and skip tests'] }]])
    await w.getByRole('button', { name: 'Remove: watch the totals' }).click()
    await box.fill('')
  })
  await step('reviewers, local models and checks can be chosen', async () => {
    await w.waitForTimeout(1500)
    const steady = w.evaluate(async () => { const el = document.querySelector('.isle-land')!; let hidden = 0; for (let i = 0; i < 16; i++) { hidden += +el.classList.contains('isle-off'); await new Promise((ok) => setTimeout(ok, 40)) } return hidden })
    await w.getByRole('button', { name: 'Reviewers and checks', exact: true }).click()
    assert.equal(await steady, 0, 'names must not blink when something else changes')
    const pane = w.getByRole('complementary', { name: 'Details' })
    await pane.getByRole('switch', { name: 'Qwen 2.5 Coder 14B' }).click()
    await w.waitForFunction(() => document.querySelector('[role=switch][aria-label="Qwen 2.5 Coder 14B"]')?.getAttribute('aria-checked') === 'true')
    await pane.getByText('Too big for the memory of this Mac').waitFor()
    await pane.getByRole('button', { name: 'Get or check local models' }).waitFor()
    await pane.getByRole('textbox', { name: 'New check' }).fill('Money is always in cents')
    await pane.getByRole('button', { name: /^Where it applies:/ }).click()
    await pane.getByRole('option', { name: 'acme/payments' }).click()
    await shot('4-setup')
    await scan('4-setup')
    await pane.getByRole('button', { name: 'Add', exact: true }).click()
    await pane.getByText('Money is always in cents').waitFor()
    const cfg = await w.evaluate(() => (window as any).relay.call('crConfig')).then((r: any) => r.value ?? r)
    assert.equal(cfg.checks[0].scope, 'acme/payments')
    assert.ok(cfg.reviewers.some((r: any) => r.model === 'ollama:qwen2.5-coder:14b'))
    await w.getByRole('button', { name: 'What it knows', exact: true }).click()
    await pane.getByRole('textbox', { name: 'Link to a source' }).fill('github.com/acme/payments')
    await pane.getByRole('button', { name: 'Add this source' }).click()
    await pane.getByRole('switch', { name: 'acme/payments' }).waitFor()
    await pane.getByRole('textbox', { name: 'Link to a source' }).fill('https://acme.slack.com/archives/C01')
    await pane.getByRole('button', { name: 'Add this source' }).click()
    await pane.getByRole('switch').nth(1).waitFor()
    await shot('5-knows')
    await scan('5-knows')
    await w.keyboard.press('Escape')
    await w.keyboard.press('Escape')
  })
  await step('an island opens with its findings, checks and people', async () => {
    await w.locator('.isle-land').filter({ hasText: 'Retry failed refunds' }).click()
    const pane = w.getByRole('complementary', { name: 'Details' })
    await pane.getByText('Refunds that fail are tried again', { exact: false }).waitFor()
    await pane.getByText(/^Only Qwen 2.5 Coder 14B said this$/).waitFor()
    await pane.getByText('1 of 2 hold').waitFor()
    await w.waitForTimeout(1300)
    assert.match(await pane.innerText(), /No reviewer read 1 of 5 files/)
    assert.match(await pane.innerText(), /Worth a look, not proven/)
    await pane.getByText('refund() now stops when the amount is empty.').waitFor()
    await pane.getByText('This has no limit.').waitFor()
    assert.equal(await pane.getByText('Consider a longer wait here.').isVisible(), false)
    await pane.getByText('One bot comment already has an answer').click()
    await pane.getByText('Consider a longer wait here.').waitFor()
    await shot('6-again')
    await pane.getByText('One bot comment already has an answer').click()
    await pane.getByText('6 lines changed since this was read.').waitFor()
    await pane.getByRole('button', { name: 'Read the new part' }).click()
    assert.deepEqual((await calls('crRerun')).at(-1), ['refund', undefined, true])
    await w.getByText('1 left out after checking the code').click()
    await w.getByText('start() is only called once').waitFor()
    await shot('6-over')
    await w.getByText('1 left out after checking the code').click()
    await scan('6-over')
  })
  await step('comments sit level with their lines', async () => {
    await w.getByRole('button', { name: 'Read it', exact: true }).click()
    await w.locator('[data-note=twice]').waitFor()
    await w.waitForTimeout(900)
    const gap = await w.evaluate(() => { const n = document.querySelector('[data-note=twice]')!.getBoundingClientRect(), l = document.querySelector('.isle-line.hot.t1')!.getBoundingClientRect(); return Math.abs(n.top - l.top) })
    assert.ok(gap < 14, `note is ${gap}px from its line`)
    await w.locator('[data-note=twice]').click()
    await w.keyboard.press('f')
    await w.locator('.isle-line.new').getByText('refund.id').waitFor()
    assert.equal(await w.locator('.isle-line.cut').count(), 1)
    await w.waitForTimeout(500)
    await shot('7-read')
    await scan('7-read')
    await w.getByRole('region', { name: 'src/jobs/queue.ts' }).getByRole('button', { name: 'Show more unchanged lines' }).first().click()
    await w.getByText('unchanged 9', { exact: true }).waitFor()
    const overlap = await w.evaluate(() => [...document.querySelectorAll('.isle-side')].some((s) => { const r = [...s.children].map((c) => c.getBoundingClientRect()).sort((a, b) => a.top - b.top); return r.some((x, i) => i && x.top < r[i - 1]!.bottom - 1) }))
    assert.equal(overlap, false, 'notes overlap')
  })
  await step('proving, dropping, commenting and asking use the engine', async () => {
    await w.keyboard.press('p')
    await w.waitForTimeout(100)
    assert.deepEqual(await calls('crProve'), [['refund', 'twice', false]])
    await w.keyboard.press('j')
    await w.locator('[data-note=lost].cur').waitFor()
    await w.keyboard.press('x')
    await w.getByRole('button', { name: 'Just here' }).click()
    await w.locator('[data-note=lost]').getByRole('button', { name: 'Undo' }).click()
    await w.locator('[data-note=lost]').getByText('After five tries').waitFor()
    await w.getByRole('region', { name: 'src/jobs/retry.ts' }).getByRole('button', { name: 'Ask or comment on line 7' }).click()
    await w.getByRole('textbox', { name: 'Ask or comment' }).fill('What if the bank is down?')
    await w.getByRole('textbox', { name: 'Ask or comment' }).press('Enter')
    await w.waitForTimeout(100)
    assert.deepEqual(await calls('crAsk'), [['refund', 'What if the bank is down?', { file: 'src/jobs/retry.ts', line: 7 }]])
    await w.getByRole('textbox', { name: 'Ask or comment' }).fill('Name this better')
    await w.getByRole('button', { name: 'Comment', exact: true }).click()
    await w.locator('.isle-note').getByText('Name this better').waitFor()
    await shot('8-comment')
  })
  await step('reading clears the fog, and the review is sent as one message', async () => {
    await w.waitForFunction(() => document.querySelector('.isle-file [aria-label="Mark as not read"]'), undefined, { timeout: 8000 })
    await w.getByRole('button', { name: /^Send review \(/ }).click()
    const pane = w.getByRole('complementary', { name: 'Details' })
    await pane.getByRole('button', { name: 'Ask for changes' }).waitFor()
    assert.equal(await pane.getByRole('switch', { name: 'Include Sample is not defined' }).getAttribute('aria-checked'), 'false')
    await w.waitForTimeout(600)
    await shot('9-send')
    await scan('9-send')
    await pane.getByRole('button', { name: 'Send as you' }).click()
    await w.waitForTimeout(150)
    const [sent] = await calls('crSendReview') as any[]
    assert.equal(sent[1], 'REQUEST_CHANGES')
    assert.equal(sent[2].length, 3)
  })
  await step('linked pull requests share a review and point at each other', async () => {
    await w.keyboard.press('Escape')
    await w.locator('.isle-land').filter({ hasText: 'Show chunked payouts' }).click()
    const pane = w.getByRole('complementary', { name: 'Details' })
    await pane.getByText('Merge in this order').waitFor()
    await w.waitForTimeout(1200)
    await pane.getByRole('button', { name: /The total leaves out/ }).click()
    await w.locator('[data-note=sum]').getByRole('button', { name: /ledger-api#491/ }).click()
    await w.getByRole('heading', { name: 'Send payouts in chunks' }).waitFor()
    await w.locator('.isle-file').first().waitFor()
    await w.keyboard.press('Escape')
    await w.keyboard.press('Escape')
  })
  await step('a walk moves from line to line', async () => {
    await w.locator('.isle-land').filter({ hasText: 'Retry failed refunds' }).click()
    await w.getByRole('button', { name: 'Walk with Dia' }).click()
    await w.getByText('It starts here, with a new retry for refunds.').waitFor()
    await w.locator('.isle-line.cur').waitFor()
    await w.waitForTimeout(1200)
    await shot('10-walk')
    await w.getByText('The queue calls it whenever').waitFor({ timeout: 9000 })
    await w.getByRole('button', { name: 'Stop the walk' }).click()
  })
  await step('a small window still works', async () => {
    await w.setViewportSize({ width: 960, height: 700 })
    await w.waitForTimeout(900)
    await shot('11-small-read')
    assert.ok(await w.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await w.keyboard.press('Escape')
    await w.waitForTimeout(1100)
    await shot('12-small-over')
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(problems, [])
  assert.equal((await calls('crSend')).length, 0)
  console.log('done, screenshots in', shots)
} catch (e) {
  console.log('errors on the page', errors)
  await (await app.firstWindow()).screenshot({ path: join(shots, 'failed.png') }).catch(() => {})
  throw e
} finally {
  await app.close()
}
