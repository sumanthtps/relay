/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'home')
mkdirSync(shots, { recursive: true })
const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'relay-home-')))
const now = Date.now()
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()
const shop = join(dataDir, 'shop-site')
mkdirSync(shop)
writeFileSync(join(shop, 'charge.ts'), 'export const charge = 1\n')
git(shop, 'init', '-q'); git(shop, 'add', '.'); git(shop, 'commit', '-qm', 'first')

const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark' } as any)
const site = db.addProject(shop, 'shop-site')
const trip = join(dataDir, 'trip')
mkdirSync(trip); writeFileSync(join(trip, 'search.ts'), 'export const find = 1\n')
git(trip, 'init', '-q'); git(trip, 'add', '.'); git(trip, 'commit', '-qm', 'first')
const notes = db.addProject(trip, 'travel-notes')
const chat = (title: string, projectId: string | null) => {
  const s = db.createSession({ title, projectId, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as any)
  db.addMessage({ sessionId: s.id, role: 'user', content: 'Can you help?', meta: {} })
  db.addMessage({ sessionId: s.id, role: 'assistant', content: 'Yes.', meta: {} })
  ;(db as any).db.prepare('UPDATE session SET updated_at = ?, created_at = ? WHERE id = ?').run(now - 60000, now - 60000, s.id)
  return s
}
const work = chat('Shop work', site.id)
const last = chat('Weekend in Lisbon', null)
db.savePlan({ id: 'coupons', sessionId: work.id, version: 1, title: 'Add coupons', status: 'draft', planningUsage: null, withinBudget: true, autoApprove: false, createdAt: now - 60000,
  rows: [{ id: 'r1', title: 'Read the cart code', status: 'pending', dependsOn: [], attempts: 0, resultSummary: null, assignment: { engine: 'claude', model: 'sonnet', effort: 'medium' }, estimate: { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 0, confidence: 'high' } } }] } as any)
const done = chat('Notes work', notes.id)
db.savePlan({ id: 'search', sessionId: done.id, version: 1, title: 'Faster search', status: 'done', planningUsage: null, withinBudget: true, autoApprove: false, createdAt: now - 50000, finishedAt: now - 30000,
  tree: { root: trip, sub: '', path: trip, base: git(trip, 'rev-parse', 'HEAD') }, diff: { files: [{ path: 'search.ts', added: 5, removed: 2, status: 'modified' }], added: 5, removed: 2 },
  rows: [{ id: 'r1', title: 'Faster search', status: 'done', dependsOn: [], attempts: 1, resultSummary: 'Search now answers as you type.', assignment: { engine: 'claude', model: 'sonnet', effort: 'medium' }, estimate: { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 0, confidence: 'high' } } }] } as any)
db.kvSet('ui:last', { sessionId: last.id, planId: null })
db.close()

const env = { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud'), HOME: dataDir, OLLAMA_HOST: '127.0.0.1:9' } as Record<string, string>
const launch = async () => {
  const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env })
  const w = await app.firstWindow()
  await w.setViewportSize({ width: 1360, height: 900 })
  w.setDefaultTimeout(5000)
  w.on('pageerror', (e) => errors.push(e.message))
  await w.getByRole('complementary', { name: 'Navigation and chats' }).waitFor()
  return { app, w }
}
const errors: string[] = []
let { app, w } = await launch()
const home = () => w.locator('.home')
const box = () => w.locator('#composer')
const place = (id: string) => home().locator(`[data-place="${id}"]`)
const hits = () => home().locator('.home-place.hit').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.place))
const call = (name: string, ...args: any[]): Promise<any> => w.evaluate(([n, a]) => (window as any).relay.call(n, ...a), [name, args] as const)
const shot = async (n: string) => { await w.waitForTimeout(900); await w.screenshot({ path: join(shots, `${n}.png`) }) }
const newChat = async () => { await w.keyboard.press('Escape'); await w.getByTitle('New chat ⌘N').click(); await home().waitFor() }
const undo = () => w.getByRole('button', { name: 'Undo' }).click()
const scan = async (name: string) => {
  await w.waitForTimeout(400)
  await w.evaluate((source) => { if (!(window as any).axe) (0, eval)(source) }, axe.source)
  const found = await w.evaluate(async () => (await (window as any).axe.run({ include: [['.home']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map((v: any) => [v.id, v.nodes.map((n: any) => n.html.slice(0, 160) + ' ' + n.failureSummary)]))
  assert.deepEqual(found, [], name)
}
const fits = () => home().evaluate((e) => e.scrollWidth <= e.clientWidth)
let failed = 0
const step = async (name: string, fn: () => Promise<unknown>) => {
  try { await fn(); console.log('ok', name) } catch (e) { failed++; console.log('FAIL', name, '\n  ', (e as Error).message.split('\n').slice(0, 24).join('\n   ')); await w.screenshot({ path: join(shots, `fail-${failed}.png`) }); await w.keyboard.press('Escape') }
}
try {
  await step('a short break opens the last chat', async () => {
    await w.getByText('Can you help?').waitFor()
    assert.equal(await home().count(), 0)
  })
  await step('New chat opens Home, adds no row, and starts nothing', async () => {
    const before = (await call('state')).sessions?.length
    await newChat(); await newChat()
    await w.waitForFunction(() => document.activeElement?.id === 'composer')
    assert.equal(await w.locator('.sb').getByText('New chat', { exact: true }).count(), 1)
    if (before !== undefined) assert((await call('state')).sessions.length <= before + 1)
    await shot('dark'); await scan('dark')
  })
  await step('the word picks the place, and the page says where Return goes', async () => {
    await box().fill('Add a size guide to shop-site')
    await home().getByText('Return: shop-site').waitFor()
    assert.deepEqual(await hits(), [site.id])
    assert.equal(await home().locator('mark').innerText(), 'shop-site')
    await shot('dark-bolt'); await scan('dark-bolt')
  })
  await step('a click moves the bolt, and a new message forgets it', async () => {
    await place('chat').click()
    assert.deepEqual(await hits(), ['chat'])
    await box().fill('Something else in shop-site')
    assert.deepEqual(await hits(), [site.id])
  })
  await step('two places fork the bolt, and Undo gives the words back', async () => {
    const text = 'Add a size guide to shop-site and also remind me to call the bank at 5'
    await box().fill(text)
    assert.deepEqual((await hits()).sort(), [site.id, 'dia'].sort())
    await shot('dark-fork')
    await box().press('Enter')
    await w.getByText('2 jobs started').waitFor()
    assert.equal((await call('diaState')).items.filter((i: any) => i.title === 'Call the bank' && i.status === 'open').length, 1)
    await w.waitForTimeout(500)
    await undo()
    await w.waitForFunction((t) => (document.getElementById('composer') as HTMLTextAreaElement)?.value === t, text)
    assert.equal((await call('diaState')).items.filter((i: any) => i.title === 'Call the bank' && i.status === 'open').length, 0)
    assert.deepEqual((await call('projectPlans', site.id)).map((p: any) => p.id), ['coupons'])
  })
  await step('a project message opens its new thread', async () => {
    await box().fill('Add a size guide to shop-site')
    await box().press('Enter')
    await w.locator('.river-page').waitFor()
    await w.getByText('Sent to shop-site').waitFor()
    assert.equal((await call('projectPlans', site.id)).length, 2)
  })
  await step('a plain message becomes a chat, and Undo removes it', async () => {
    await newChat()
    await box().fill('What is a closure?')
    await home().getByText('Return: New chat').waitFor()
    await box().press('Enter')
    await w.getByText(/echo\[.*What is a closure\?/).first().waitFor({ timeout: 15000 })
    await undo()
    await w.waitForFunction(() => (document.getElementById('composer') as HTMLTextAreaElement)?.value === 'What is a closure?')
    await home().waitFor()
  })
  await step('a file search opens Taxila with the words that matter', async () => {
    await newChat()
    await box().fill('Find the budget slides')
    await box().press('Enter')
    await w.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'budget'))
  })
  await step('what needs you is answered here', async () => {
    for (let i = 0; i < 100 && !(await call('projectPlans', site.id)).every((p: any) => p.id === 'coupons' || p.status === 'done'); i++) await w.waitForTimeout(200)
    await newChat(); await box().fill('')
    assert.match(await place(notes.id).innerText(), /Ready to merge/)
    assert(await place(notes.id).evaluate((e) => e.classList.contains('ready')))
    await shot('dark-ready'); await scan('ready')
    await home().getByRole('button', { name: '1 needs you 1 is ready' }).click()
    await home().getByRole('heading', { name: /Start/ }).waitFor()
    await shot('dark-needs'); await scan('needs')
    await home().getByText('1 of 2').waitFor()
    await home().getByRole('button', { name: 'Not now, ask in an hour' }).click()
    await home().getByText('2 of 2').waitFor()
    await home().getByRole('heading', { name: 'Merge “Faster search”?' }).waitFor()
    await shot('dark-merge')
    await home().getByRole('button', { name: 'Not now, ask in an hour' }).click()
    await home().getByText('Nothing is waiting for you.').waitFor()
    await shot('dark-clear')
  })
  await step('light, narrow, large and calm all hold', async () => {
    await call('saveSettings', { theme: 'light' })
    await w.locator('.app.lt').waitFor()
    await w.evaluate(() => localStorage.removeItem('thunder:later')); await w.reload()
    await newChat()
    await home().getByRole('button', { name: '1 needs you 1 is ready' }).waitFor()
    await shot('light'); await scan('light')
    await box().fill('Add a size guide to shop-site')
    await shot('light-bolt'); await scan('light-bolt')
    await w.setViewportSize({ width: 760, height: 700 }); await shot('narrow'); assert(await fits(), 'narrow')
    await w.setViewportSize({ width: 1360, height: 900 })
    await call('saveSettings', { theme: 'dark', zoom: 150 }); await shot('zoom'); assert(await fits(), 'zoom')
    await call('saveSettings', { zoom: 100, motion: 'reduce', contrast: 'more' })
    await w.locator('.app.reduce-motion').waitFor()
    await w.waitForTimeout(700)
    const still = () => home().locator('.home-ink').evaluate((c: HTMLCanvasElement) => c.toDataURL())
    const first = await still(); await w.waitForTimeout(700)
    assert.equal(await still(), first, 'nothing moves')
    await shot('calm')
  })
  await step('after an hour away, Thunder opens on Home', async () => {
    await box().fill('')
    await w.locator('.sb').getByText('Weekend in Lisbon').first().click()
    await w.getByText('Can you help?').waitFor()
    await w.waitForTimeout(400)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(`Storage.prototype.setItem.call(localStorage, 'thunder:seen', String(Date.now() - 2 * 3600e3)); const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k !== 'thunder:seen') real.call(this, k, v) }; 1`))
    await app.close();
    ({ app, w } = await launch())
    await home().waitFor()
  })
  assert.deepEqual(errors, [])
} finally { await app.close().catch(() => {}) }
console.log(failed ? `${failed} failed` : 'All passed', shots)
process.exit(failed ? 1 : 0)
