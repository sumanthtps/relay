/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'
import { rateFiles } from '../../src/shared/reviewRisk'

const shots = process.env.SHOTS ?? join(tmpdir(), 'review-dead-ends')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'review-dead-ends-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const diff = `diff --git a/src/pay.ts b/src/pay.ts\n--- a/src/pay.ts\n+++ b/src/pay.ts\n@@ -1,2 +1,3 @@\n import { bank } from './bank'\n+export const pay = () => bank.send()\n // end\n`
const url = 'https://github.com/acme/payments/pull/214', files = rateFiles(diff).map((f) => ({ ...f, read: true }))
const run = { model: 'gpt-6-luna', status: 'done', effort: 'medium', found: 0, usage: null, error: null, seconds: 20 }
db.kvSet('cr:index', ['pay'])
db.kvSet('cr:pay', { id: 'pay', status: 'done', stage: 'Done', consolidator: run, reviewers: [run], error: null, reviewUrl: null, createdAt: Date.now() - 3600e3, summary: 'Payments go straight to the bank.', comments: [], files, order: files.map((f) => f.path),
  pr: { owner: 'acme', repo: 'payments', number: 214, url, title: 'Send payments', author: 'maya', additions: 1, deletions: 0, changedFiles: 1, headRefOid: 'abc', commit: 'abc', head: 'pay', base: 'main' } })
db.kvSet('cr:diff:pay', diff)
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: '/usr/bin:/bin' } })
const failed: string[] = [], errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(process.env.QUICK ? 4000 : 12000)
  await w.setViewportSize({ width: 1320, height: 860 })
  await app.evaluate(() => { (globalThis as any).__name = (f: unknown) => f })
  await app.evaluate(({ ipcMain }, diff) => {
    const g = globalThis as any
    g.down = []; g.calls = []
    const row = (n: number, title: string, kind: string) => ({ number: n, title, url: `https://github.com/acme/payments/pull/${n}`, updatedAt: new Date().toISOString(), repo: 'acme/payments', author: 'maya', kind, reviewers: [] })
    const answers: Record<string, (...a: any[]) => unknown> = {
      crPullQueue: (kind) => kind === 'requested' ? [row(214, 'Send payments', kind), row(300, 'Not opened yet', kind)] : kind === 'awaiting' ? [row(301, 'My own change', kind)] : [],
      crDiff: () => diff, crThreads: () => [], crSince: () => ({ files: ['src/pay.ts'], lines: 4, answered: [] }), crCare: () => null, crStanding: () => ({ state: 'ready', base: 'main', others: [] }), crCommits: () => [], crRead: () => null, crStart: () => new Promise((r) => setTimeout(() => r(null), 900)),
      crChecks: () => g.down.includes('one check') ? [{ target: 'x', sha: 'abc', error: true, why: 'GitHub took too long to answer.', runs: [] }] : [{ target: 'x', sha: 'abc', error: false, runs: [{ id: 1, name: 'build', status: 'completed', conclusion: 'success', url: '' }] }]
    }
    for (const name of [...Object.keys(answers), 'crList', 'crConfig']) {
      const real = (ipcMain as any)._invokeHandlers?.get('relay:' + name)
      ipcMain.removeHandler('relay:' + name)
      ipcMain.handle('relay:' + name, async (e, ...a) => {
        g.calls.push(name)
        if (g.down.includes(name)) return { ok: false, error: `Could not reach GitHub (${name}).` }
        return answers[name] ? { ok: true, value: await answers[name]!(...a) } : real(e, ...a)
      })
    }
  }, diff)
  await w.evaluate(() => localStorage.setItem('thunder:cr-rows', '1'))
  const down = (...names: string[]) => app.evaluate((_e, names) => { (globalThis as any).down = names }, names)
  const count = (name: string) => app.evaluate((_e, name) => (globalThis as any).calls.filter((c: string) => c === name).length, name)
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log('ok', name) } catch (e) { failed.push(name); console.log('FAILED', name, '\n   ', String((e as Error).message).split('\n').slice(0, 3).join(' | ')); await w.screenshot({ path: join(shots, `failed-${failed.length}.png`) }) }
  }
  const scan = async (name: string) => {
    await w.waitForTimeout(700)
    await w.screenshot({ path: join(shots, `${name}.png`) })
    await w.evaluate(axe.source)
    assert.deepEqual(await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('.isles'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes[0].target}`)), [], name)
  }
  const side = w.getByRole('complementary', { name: 'Navigation and chats' }), pane = w.getByRole('complementary', { name: 'Details' })
  const page = async (name: string) => { await side.getByRole('button', { name, exact: true }).first().click(); await w.waitForTimeout(150) }
  const fresh = async (...names: string[]) => { await page('Dia'); await down(...names); await page('Code review') }
  const land = (title: string) => w.locator('.isle-row-pr').filter({ hasText: title }).click()
  const alert = (text: string) => w.getByRole('alert').filter({ hasText: text })
  const box = w.getByRole('textbox', { name: 'Pull request links or instructions' }), go = w.locator('.isle-say .send')

  for (const [name, says] of [['crDiff', 'The changed lines could not be loaded.'], ['crThreads', 'The conversation on GitHub could not be loaded.'], ['crSince', 'Thunder could not check for newer changes.'], ['crChecks', 'The checks could not be loaded.'], ['one check', 'The checks could not be loaded.'], ['crCare', 'What Thunder is fixing here could not be loaded.']] as const) await check(`A failed ${name} says so and can be tried again`, async () => {
    await fresh(name)
    await land(name === 'crCare' ? 'My own change' : 'Send payments')
    if (name !== 'crCare') await pane.getByText('Payments go straight to the bank.').waitFor()
    await alert(says).waitFor()
    if (name === 'crThreads') await scan('1-panel')
    const before = await count(name === 'one check' ? 'crChecks' : name)
    await alert(says).getByRole('button', { name: 'Try again' }).click()
    await w.waitForTimeout(300)
    assert.equal(await count(name === 'one check' ? 'crChecks' : name), before + 1)
    await alert(says).waitFor()
    await down()
    await alert(says).getByRole('button', { name: 'Try again' }).click()
    await alert(says).waitFor({ state: 'detached' })
  })
  await check('The reading view says so too, and shows the lines after trying again', async () => {
    await fresh('crDiff', 'crThreads')
    await land('Send payments')
    await pane.getByRole('button', { name: 'Read it', exact: true }).click()
    const read = w.getByRole('region', { name: 'Changes' }).last()
    await read.getByRole('alert').filter({ hasText: 'The changed lines' }).waitFor()
    await read.getByRole('alert').filter({ hasText: 'The conversation' }).waitFor()
    await scan('2-reading')
    await down()
    await read.getByRole('alert').filter({ hasText: 'The changed lines' }).getByRole('button', { name: 'Try again' }).click()
    await read.getByText('bank.send()').waitFor()
  })
  await check('A list that cannot load says so instead of loading forever', async () => {
    await fresh('crList')
    await alert('crList').waitFor()
    await down()
    await alert('crList').getByRole('button', { name: 'Try again' }).click()
    await alert('crList').waitFor({ state: 'detached' })
    await land('Send payments')
    await pane.getByText('Payments go straight to the bank.').waitFor()
  })
  await check('Settings that cannot load say so', async () => {
    await fresh('crConfig')
    await alert('crConfig').waitFor()
    await down()
    await alert('crConfig').getByRole('button', { name: 'Try again' }).click()
    await alert('crConfig').waitFor({ state: 'detached' })
  })
  await check('A pull request that cannot open says so', async () => {
    await fresh('crRead')
    await land('Not opened yet')
    await pane.getByRole('alert').filter({ hasText: 'This pull request could not be opened.' }).waitFor()
    const before = await count('crRead')
    await pane.getByRole('alert').getByRole('button', { name: 'Try again' }).click()
    await w.waitForTimeout(300)
    assert.equal(await count('crRead'), before + 1)
  })
  await check('A review opened from another page still says that settings are missing', async () => {
    await fresh('crConfig')
    await land('Send payments')
    await alert('crConfig').waitFor()
    await down()
    await alert('crConfig').getByRole('button', { name: 'Try again' }).click()
    await pane.getByText('Payments go straight to the bank.').waitFor()
  })
  await check('Start review says why it is off', async () => {
    await fresh()
    await box.fill('')
    assert.equal(await go.getAttribute('title'), 'Paste a pull request link to start a review')
    await go.click({ force: true })
    await w.getByRole('status').filter({ hasText: 'Paste a pull request link to start a review' }).waitFor()
    assert.equal(await box.evaluate((e) => e === document.activeElement), true)
    await scan('3-why')
    await box.fill('look at the totals')
    await w.getByRole('status').filter({ hasText: 'Paste a pull request link' }).waitFor({ state: 'detached' })
    assert.equal(await go.getAttribute('aria-label'), 'Keep this for the next review')
    await box.press('Enter')
    await w.getByText('Next review').waitFor()
    await box.press('Enter')
    const why = await w.locator('.isle-why').boundingBox(), chips = await w.locator('.isle-next span').first().boundingBox(), field = await box.boundingBox()
    await w.screenshot({ path: join(shots, '5-both.png') })
    assert.ok(why!.y + why!.height <= chips!.y + 1 || chips!.y + chips!.height <= why!.y + 1, 'the reason covers what waits')
    assert.ok(why!.y + why!.height <= field!.y + 1 && field!.width > 250)
    await w.getByRole('button', { name: 'Remove: look at the totals' }).click()
    await box.fill(url)
    assert.equal(await go.getAttribute('aria-label'), 'Start review')
    await go.click()
    await w.getByRole('status').filter({ hasText: 'Starting the review' }).waitFor()
    await box.press('Enter')
    assert.equal(await count('crStart'), 1)
    await w.getByRole('status').filter({ hasText: 'Starting the review' }).waitFor({ state: 'detached' })
    await box.fill('')
  })
  await check('Start review with no reviewers opens the place to choose them', async () => {
    await w.evaluate(() => (window as any).relay.call('crSetConfig', { reviewers: [] }))
    await fresh()
    await box.fill(url)
    await box.press('Enter')
    await w.getByRole('status').filter({ hasText: 'Choose a reviewer first' }).waitFor()
    await pane.getByText('Your checks').waitFor()
    await scan('4-reviewers')
    assert.equal(await count('crStart'), 1)
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(failed, [])
  console.log('review dead ends e2e passed', shots)
} finally { await app.close() }
