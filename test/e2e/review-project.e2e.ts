/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'
import { rateFiles } from '../../src/shared/reviewRisk'

const shots = process.env.SHOTS ?? join(tmpdir(), 'review-project')
mkdirSync(shots, { recursive: true })
const home = realpathSync(mkdtempSync(join(tmpdir(), 'review-project-')))
const git = (at: string, ...a: string[]) => execFileSync('git', ['-C', at, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a])
const clone = (name: string, repo: string) => { const at = join(home, name); mkdirSync(at, { recursive: true }); git(at, 'init', '-q'); git(at, 'remote', 'add', 'origin', `https://github.com/acme/${repo}.git`); git(at, 'commit', '-q', '--allow-empty', '-m', 'start'); return at }
const site = clone('work/site', 'site'), shop = clone('work/my-shop', 'shop'), payments = clone('elsewhere/deep/payments', 'payments')

const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
db.addProject(site)
const repos = ['site', 'shop', 'payments'], run = { model: 'gpt-6-luna', status: 'done', effort: 'medium', found: 1, usage: null, error: null, seconds: 20 }
db.kvSet('cr:index', repos)
repos.forEach((repo, i) => {
  const diff = `diff --git a/src/pay.ts b/src/pay.ts\n--- a/src/pay.ts\n+++ b/src/pay.ts\n@@ -1,2 +1,3 @@\n import { bank } from './bank'\n+export const pay = () => bank.send()\n // end\n`
  const files = rateFiles(diff).map((f) => ({ ...f, read: true })), number = 20 + i
  db.kvSet(`cr:${repo}`, { id: repo, status: 'done', stage: 'Done', consolidator: run, reviewers: [run], error: null, reviewUrl: null, createdAt: Date.now() - 3600e3, summary: 'One thing to look at.', files, order: files.map((f) => f.path),
    comments: [{ id: 'c1', file: 'src/pay.ts', line: 2, title: 'Nothing checks the amount', detail: 'A negative amount would be sent.', severity: 'high', suggestion: null, reviewers: ['Luna'], published: null }],
    pr: { owner: 'acme', repo, number, url: `https://github.com/acme/${repo}/pull/${number}`, title: `Change ${repo}`, author: 'me', additions: 1, deletions: 0, changedFiles: 1, headRefOid: 'abc', commit: 'abc', head: 'pay', base: 'main' } })
  db.kvSet(`cr:diff:${repo}`, diff)
})
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: '/usr/bin:/bin' } })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(15000)
  await w.setViewportSize({ width: 1320, height: 860 })
  await app.evaluate(() => { (globalThis as any).__name = (f: unknown) => f })
  await app.evaluate(({ ipcMain, dialog }, repos) => {
    const g = globalThis as any
    g.pick = null; g.fixes = []
    ;(dialog as any).showOpenDialog = async () => ({ canceled: !g.pick, filePaths: g.pick ? [g.pick] : [] })
    const answers: Record<string, (...a: any[]) => unknown> = {
      crPullQueue: (kind) => kind === 'awaiting' ? repos.map((repo, i) => ({ number: 20 + i, title: `Change ${repo}`, url: `https://github.com/acme/${repo}/pull/${20 + i}`, updatedAt: new Date().toISOString(), repo: `acme/${repo}`, author: 'me', kind, reviewers: [] })) : [],
      crThreads: () => [], crSince: () => null, crCare: () => null, crStanding: () => ({ state: 'ready', base: 'main', others: [] }), crCommits: () => [], crChecks: () => []
    }
    for (const [name, answer] of Object.entries(answers)) { ipcMain.removeHandler('relay:' + name); ipcMain.handle('relay:' + name, async (_e, ...a) => ({ ok: true, value: await answer(...a) })) }
    // Copying needs GitHub, so it is played by a slow choice of a folder.
    const real = (ipcMain as any)._invokeHandlers.get('relay:crFix')
    ipcMain.removeHandler('relay:crFix')
    ipcMain.handle('relay:crFix', async (e, id, comment, said, where) => {
      g.fixes.push(where ?? null)
      if (where !== 'copy') return real(e, id, comment, said, where)
      await new Promise((ok) => setTimeout(ok, 1500))
      return g.offline ? { ok: false, error: 'Could not copy acme/payments from GitHub.' } : real(e, id, comment, said, 'folder')
    })
  }, repos)
  await w.evaluate(() => localStorage.setItem('thunder:cr-rows', '1'))
  const put = (key: string, value: unknown) => app.evaluate((_e, [key, value]) => { (globalThis as any)[key as string] = value }, [key, value])
  const step = async (name: string, work: () => Promise<void>) => { try { await work(); console.log('ok', name) } catch (e) { await w.screenshot({ path: join(shots, 'failed.png') }); throw e } }
  const scan = async (name: string) => {
    await w.waitForTimeout(500)
    await w.screenshot({ path: join(shots, `${name}.png`) })
    await w.evaluate(axe.source)
    const found = await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('.isles'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes[0].target.join(' ')} ${v.nodes[0].failureSummary}`))
    assert.deepEqual(found, [], name)
  }
  const open = async (repo: string) => {
    await w.getByRole('button', { name: 'Code review', exact: true }).first().click()
    await w.locator('.isle-row-pr').filter({ hasText: `Change ${repo}` }).click()
    await w.getByRole('button', { name: /pay\.ts/ }).first().click()
    await w.locator('[data-note="c1"]').click()
    return w.locator('[data-note="c1"]')
  }

  // The chat must do the work, not review the pull request once more.
  const working = async () => {
    await w.locator('.assistant-reply').filter({ hasText: 'echo[' }).first().waitFor()
    assert.equal(await w.getByText('Pull request review').count(), 0)
  }
  await step('a repository that is already a project starts at once', async () => {
    const note = await open('site')
    await note.getByRole('button', { name: 'Fix it' }).click()
    await w.getByText('A chat is fixing it. Nothing is pushed.').waitFor()
    await w.getByText('Fix one review comment on https://github.com/acme/site/pull/20').first().waitFor()
    await working()
  })
  await step('a folder on this Mac becomes a project by itself', async () => {
    const note = await open('shop')
    await note.getByRole('button', { name: 'Fix it' }).click()
    await w.getByText('my-shop is now a project.').waitFor()
    await w.getByText('Fix one review comment on https://github.com/acme/shop/pull/21').first().waitFor()
    await working()
    await w.locator('.side, aside, nav').getByText('my-shop').first().waitFor()
    await w.screenshot({ path: join(shots, '1-found.png') })
  })
  await step('one that is nowhere is asked about on the finding, and nothing is lost on the way', async () => {
    const note = await open('payments')
    await note.getByRole('button', { name: 'Fix it' }).click()
    const ask = note.getByRole('group', { name: 'Where is the code?' })
    await ask.getByText('Thunder could not find acme/payments on this Mac.').waitFor()
    assert.equal(await w.evaluate(() => document.activeElement?.textContent), 'Copy it and fix')
    await scan('2-ask')
    await ask.getByRole('button', { name: 'Choose its folder' }).click()
    await w.waitForTimeout(400)
    await ask.getByRole('button', { name: 'Copy it and fix' }).waitFor()
    await put('pick', site)
    await ask.getByRole('button', { name: 'Choose its folder' }).click()
    await w.getByText('That folder is not a copy of acme/payments.').waitFor()
    await put('offline', true)
    await ask.getByRole('button', { name: 'Copy it and fix' }).click()
    await ask.getByText('Copying acme/payments from GitHub.').waitFor()
    await scan('3-copying')
    await w.getByText('Could not copy acme/payments from GitHub.').waitFor()
    await put('offline', false); await put('pick', payments)
    await ask.getByRole('button', { name: 'Copy it and fix' }).click()
    await w.getByText('payments is now a project.').waitFor()
    await w.getByText('Fix one review comment on https://github.com/acme/payments/pull/22').first().waitFor()
    await working()
  })
  await step('the next fix there needs no question', async () => {
    const note = await open('payments')
    await note.getByRole('button', { name: 'Fix it' }).click()
    await w.getByText('A chat is fixing it. Nothing is pushed.').waitFor()
    assert.deepEqual(await app.evaluate(() => (globalThis as any).fixes), [null, null, null, 'folder', 'folder', 'copy', 'copy', null])
  })
  assert.deepEqual(errors, [])
  console.log('review project e2e passed', shots)
} finally {
  await app.close()
}
