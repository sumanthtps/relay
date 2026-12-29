/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'pr-care')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'pr-care-')), repo = join(home, 'shop'), remote = join(home, 'shop.git')
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
execFileSync('git', ['init', '-q', '-b', 'main', repo])
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' }).trim()
git('remote', 'add', 'origin', remote)
writeFileSync(join(repo, 'a.js'), 'export const a = 1\n'); git('add', '-A'); git('commit', '-qm', 'Start'); git('push', '-q', 'origin', 'main')
const value = ['gh', 'p_', 'k7Q'.repeat(12)].join('')
writeFileSync(join(repo, 'a.js'), `export const a = 1\nexport const t = '${value}'\n`); git('commit', '-qam', 'Add')
const there = () => git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]
const before = there()

const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const url = 'https://github.com/acme/travel/pull/31'
db.kvSet('cr:index', ['maps'])
db.kvSet('cr:maps', { id: 'maps', quick: true, status: 'done', stage: '', summary: '', reviewers: [], consolidator: null, comments: [], error: null, reviewUrl: null, createdAt: Date.now(), pr: { owner: 'acme', repo: 'travel', number: 31, url, title: 'Offline maps', author: 'sam', additions: 1, deletions: 1, changedFiles: 1, head: 'maps', base: 'main', commit: 'a' }, files: [] })
const diff = 'diff --git a/src/tiles.ts b/src/tiles.ts\n--- a/src/tiles.ts\n+++ b/src/tiles.ts\n@@ -1,2 +1,2 @@\n export const size = 256\n-export const zoom = 25\n+export const zoom = 22\n'
db.kvSet('cr:diff:maps', diff)
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.on('dialog', (d) => void d.accept())
  w.setDefaultTimeout(8000)
  await w.setViewportSize({ width: 1440, height: 900 })
  await app.evaluate(() => { (globalThis as any).__name = (f: unknown) => f })
  const work = { id: 'w', at: Date.now(), kind: 'checks', title: 'test failed', status: 'done', text: 'The map asked for a zoom level that does not exist.', url: url + '/commits/a', files: [{ path: 'src/tiles.ts', added: 1, removed: 1, status: 'modified', diff }] }
  const held = { ...work, id: 'h', kind: 'comments', title: 'A comment on keys.ts', status: 'held', text: 'Moved the key.', files: undefined, url: undefined, secrets: [{ id: 's', file: 'src/keys.ts', line: 4, kind: 'GitHub token', commit: 'abc' }] }
  await app.evaluate(({ ipcMain }, { url, work, held }) => {
    const g = globalThis as any
    g.calls = []
    g.care = { url, on: false, busy: false, lookedAt: null, note: '', work: [] }
    const fake = (name: string, answer: (...a: any[]) => unknown) => { ipcMain.removeHandler('relay:' + name); ipcMain.handle('relay:' + name, async (_e, ...a) => { g.calls.push([name, ...a]); return { ok: true, value: await answer(...a) } }) }
    fake('crPullQueue', (kind) => kind === 'awaiting' ? [{ number: 31, title: 'Offline maps', url, updatedAt: new Date().toISOString(), author: 'sam', repo: 'acme/travel', kind, added: 1, removed: 1, files: 1, reviewers: [] }] : [])
    fake('crMergePage', () => ({ rows: [], checked: 0, cursor: null }))
    fake('crStanding', () => ({ state: 'ready', base: 'main', others: [] })); fake('crCommits', () => []); fake('crThreads', () => []); fake('crSince', () => null); fake('crChecks', () => []); fake('crRead', () => null); fake('openExternal', () => null)
    fake('crCare', () => g.care)
    fake('crSetCare', (_u, on) => (g.care = { ...g.care, on, lookedAt: Date.now(), work: on ? [held, work] : [] }))
    fake('crCareDecide', (_u, id, send) => (g.care = { ...g.care, work: g.care.work.map((x: any) => x.id === id ? { ...x, status: send ? 'done' : 'left', text: 'You stopped this push. Nothing was sent.' } : x) }))
  }, { url, work, held })
  const calls = (name: string) => app.evaluate((_e, name) => ((globalThis as any).calls as unknown[][]).filter((c) => c[0] === name).map((c) => c.slice(1)), name)
  const scan = async (name: string, inside: string) => {
    await w.waitForTimeout(500)
    await w.screenshot({ path: join(shots, `${name}.png`) })
    await w.evaluate(axe.source)
    const found = await w.evaluate(async (inside) => (await (window as any).axe.run(document.querySelector(inside), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.target + ' ' + n.failureSummary).join(' | ')}`), inside)
    assert.deepEqual(found, [], name)
  }

  await w.getByRole('button', { name: /^New/ }).first().click()
  await w.locator('#composer').fill('hello')
  await w.locator('#composer').press('Enter')
  await w.locator('.assistant-reply').first().waitFor()
  await app.evaluate(({ dialog }, p) => { (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, repo)
  await w.getByTitle(/Press to change it/).click()
  await w.getByRole('button', { name: 'Review', exact: true }).click()
  const push = async () => { await w.getByRole('button', { name: 'Commit', exact: true }).click(); await w.getByRole('menuitem', { name: /^Push/ }).click() }
  await push()
  const ask = w.getByRole('dialog', { name: 'Possible secrets' })
  await ask.getByText('a.js, line 2').waitFor()
  assert.equal((await w.locator('body').innerText()).includes(value), false)
  await scan('4-push', 'dialog')
  await ask.getByRole('button', { name: 'Don’t push' }).click()
  assert.equal(there(), before)
  await push()
  await ask.getByRole('button', { name: 'Push anyway' }).click()
  await ask.waitFor({ state: 'detached' })
  assert.equal(there(), git('rev-parse', 'HEAD'))
  console.log('ok a push with a secret waits, and goes only when told to')
  await w.getByRole('button', { name: 'Code review', exact: true }).first().click()
  await w.locator('.isle-land').filter({ hasText: 'Offline maps' }).click()
  const pane = w.getByRole('complementary', { name: 'Details' })
  const depth = pane.getByRole('group', { name: 'How deep to read' })
  await pane.getByText(/The riskiest part is read twice\. Roughly \d+k tokens/).waitFor()
  await depth.getByRole('button', { name: 'Light' }).click()
  await pane.getByText(/not the tests or docs\. Roughly \d+k tokens/).waitFor()
  await scan('0-depth', '.isle-pane')
  const flip = pane.getByRole('switch', { name: 'Look after this pull request' })
  assert.equal(await flip.getAttribute('aria-checked'), 'false')
  await flip.scrollIntoViewIfNeeded()
  await scan('1-off', '.isle-pane')
  await flip.click()
  await pane.getByText('src/keys.ts, line 4').waitFor()
  await pane.getByText('test failed').click()
  await pane.getByText('src/tiles.ts').first().waitFor()
  await scan('2-on', '.isle-pane')
  await pane.getByRole('button', { name: 'Don’t push' }).click()
  await pane.getByText('Left for you').waitFor()
  assert.deepEqual(await calls('crSetCare'), [[url, true]])
  assert.deepEqual(await calls('crCareDecide'), [[url, 'h', false]])
  await w.setViewportSize({ width: 620, height: 800 })
  await flip.scrollIntoViewIfNeeded()
  assert.equal(await w.evaluate(() => { const p = document.querySelector('.isle-pane')!; return p.scrollWidth > p.clientWidth }), false)
  await scan('3-small', '.isle-pane')
  await w.setViewportSize({ width: 1440, height: 900 })
  console.log('ok a pull request can be looked after, and shows what changed')

  assert.deepEqual(errors, [])
  console.log('pr care e2e passed', shots)
} finally { await app.close() }
