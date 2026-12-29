// The list of threads beside a project's chat: real threads in a real Git folder, with fake Claude and Codex.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'list-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'list-e2e-'))
const work = join(home, 'work', 'shop')
mkdirSync(work, { recursive: true })
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work, encoding: 'utf8' })
git('init', '-q')
writeFileSync(join(work, 'money.ts'), 'export const total = 0\n')
git('add', '-A'); git('commit', '-qm', 'first')

const HOUR = 3600e3
const now = Date.now()
const data = join(home, 'data')
// Without this the app ignores the fake programs and uses the real ones, on the owner's plan.
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ balancePlans: false, autoApprove: false, onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
const shop = relay.db.addProject(work, 'Shop').id
const blog = join(home, 'work', 'blog'); mkdirSync(blog)
relay.db.addProject(blog, 'Garden blog')
const chat = relay.createSession({ projectId: shop, mode: 'auto', model: 'sonnet' }).id
const start = async (text: string, title: string, begun: number, run = true, opts = {}) => {
  const had = new Set(relay.db.listPlans(chat).map((p) => p.id))
  await relay.send(chat, text, { newThread: true, ...opts })
  const id = relay.db.listPlans(chat).find((p) => !had.has(p.id))!.id
  if (run) await relay.approvePlan(id)
  const p = relay.db.getPlan(id)!
  Object.assign(p, { title, createdAt: now - begun * HOUR, startedAt: now - begun * HOUR, ...(run ? { finishedAt: now - begun * HOUR * 0.6 } : {}) })
  if (run) p.rows.forEach((r) => { r.finishedAt = p.finishedAt! })
  relay.db.savePlan(p)
  return id
}
writeFileSync(join(work, 'chart.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#dfeef2"/><path d="M20 150 90 90 160 110 230 50 300 30" fill="none" stroke="#2f7f9e" stroke-width="8"/></svg>\n')
git('add', '-A'); git('commit', '-qm', 'chart')
await start('What changed in the login page', 'Login on small windows', 130)
await start('EDIT_FILE money.ts=total=1', 'Coupon rounding fix', 30)
const page = await start('EDIT_FILE page.html=<body_style="font:40px_sans-serif;background:#f7e9d7"><h1>Winter_sale</h1></body>', 'Winter sale page', 9)
const report = await start('EDIT_FILE report.md=Apple_Pay EDIT_FILE notes.md=More', 'Apple Pay report', 5)
await start('EDIT_FILE prices.csv=Item,Price', 'Price list', 4)
await start('Check the cart page speed', 'Faster cart page', 3)
await start('Fix the receipt layout', 'Dark receipt', 0.4, false)
await relay.shutdown()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(home, 'profile') } as any })
const w = await app.firstWindow()
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await w.setViewportSize({ width: 1360, height: 880 })
const shot = async (name: string) => { await w.waitForTimeout(900); await w.screenshot({ path: join(shots, `${name}.png`) }) }
const label = (name: string) => w.locator('.river-name', { hasText: name })
const ok = (s: string) => console.log('ok', s)
const axe = readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8')
const scan = async (name: string) => {
  await w.evaluate(axe)
  const bad = await w.evaluate(`axe.run('.river-page', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')))`) as string[]
  assert.deepEqual(bad, [], name)
}
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  const list = w.locator('.rt-list')
  const group = (name: string) => list.getByRole('region', { name, exact: true })
  const row = (name: string) => list.getByRole('group', { name, exact: true })
  const fold = (name: string) => group(name).getByRole('heading').getByRole('button').first()
  await group('Needs you').waitFor()
  assert.match(await fold('Needs you').innerText(), /5/)
  await group('Idle').getByText('Faster cart page').waitFor()
  await w.evaluate((id) => (window as any).relay.call('updateThread', id, { resolved: true }), (await w.evaluate((c) => (window as any).relay.call('sessionDetail', c), chat)).plans.find((p: any) => p.title === 'Login on small windows').id)
  await group('Done').waitFor()
  assert.equal(await fold('Done').getAttribute('aria-expanded'), 'false')
  await shot('1-list')
  await scan('list')
  ok('threads stand in groups with counts')

  await fold('Done').click()
  await row('Login on small windows').waitFor()
  await fold('Idle').click()
  await row('Faster cart page').waitFor({ state: 'detached' })
  await w.reload()
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  if (await w.locator('.river-row', { hasText: 'Shop' }).isVisible()) await w.locator('.river-row', { hasText: 'Shop' }).click()
  await group('Done').waitFor()
  assert.equal(await fold('Idle').getAttribute('aria-expanded'), 'false')
  assert.equal(await fold('Done').getAttribute('aria-expanded'), 'true')
  await fold('Idle').click()
  ok('a folded group stays folded')

  await w.waitForFunction(() => document.querySelector('.rt-pic iframe, .rt-pic img'))
  assert.equal(await list.locator('iframe').first().getAttribute('sandbox'), '')
  await group('Made here').getByRole('button', { name: /report.md/ }).click()
  await w.getByText('Apple Pay').first().waitFor()
  await shot('2-file')
  await w.keyboard.press('Escape')
  await w.getByRole('button', { name: 'More files' }).click()
  await w.getByRole('button', { name: 'Back to the first file' }).click()
  await w.getByRole('button', { name: 'More files' }).waitFor()
  ok('files show a picture and open')

  const box = w.getByRole('textbox', { name: 'Search threads' })
  await box.fill('cart speed')
  await row('Faster cart page').waitFor()
  assert.equal(await list.locator('.rt').count(), 1)
  await shot('3-search')
  await box.fill('nothing like this')
  await list.getByText('No thread matches.').waitFor()
  await box.fill('')
  await w.getByRole('button', { name: 'Filter threads' }).click()
  await w.getByRole('menuitemradio', { name: 'Made a file' }).click()
  await row('Faster cart page').waitFor({ state: 'detached' })
  assert.equal(await list.locator('.rt').count(), 3)
  await w.getByRole('button', { name: /^Filter threads/ }).click()
  await w.getByRole('menuitemradio', { name: 'Everything' }).click()
  ok('search and filter')

  await w.locator('#composer').fill('Add EDIT_FILE x.txt=hi SLOW_3000')
  await w.locator('.river-to', { hasText: 'New thread' }).waitFor()
  await w.locator('#composer').press('Enter')
  await w.locator('.river-side .thread').waitFor()
  await w.locator('.river-side').getByRole('button', { name: 'Run', exact: true }).click()
  await w.getByRole('button', { name: 'Back to overview' }).click()
  await group('Working').waitFor()
  await shot('4-working')
  await group('Working').waitFor({ state: 'detached', timeout: 60000 })
  const fresh = list.locator('.rt', { has: w.getByRole('img', { name: 'Unread' }) })
  await fresh.waitFor()
  await shot('5-unread')
  await fresh.locator('.rt-open').click()
  await w.locator('.river-side .thread').waitFor()
  await w.getByRole('button', { name: 'Back to overview' }).click()
  await list.waitFor()
  assert.equal(await list.getByRole('img', { name: 'Unread' }).count(), 0)
  ok('new work is unread until it is opened')

  await row('Faster cart page').hover()
  await row('Faster cart page').getByRole('button', { name: 'Thread menu' }).click()
  await w.getByRole('menuitem', { name: 'Rename' }).click()
  await w.getByRole('textbox', { name: 'Thread name' }).fill('Quicker cart page')
  await w.keyboard.press('Enter')
  await row('Quicker cart page').waitFor()
  ok('the menu works from the row')

  const width = async () => (await w.locator('.river-side').boundingBox())!.width
  const before = await width()
  await w.getByRole('separator', { name: 'Resize threads' }).focus()
  await w.keyboard.press('Shift+ArrowLeft')
  assert.ok(Math.abs(await width() - before - 40) < 3, 'the panel grows')
  await w.getByRole('button', { name: 'Threads', exact: true }).click()
  await list.waitFor({ state: 'detached' })
  await shot('6-hidden')
  await w.locator('.river-name', { hasText: 'Coupon rounding fix' }).click()
  await w.locator('.river-side .thread').waitFor()
  await w.getByRole('button', { name: 'Back to overview' }).click()
  await w.locator('.river-side').waitFor({ state: 'detached' })
  await w.getByRole('button', { name: 'Threads', exact: true }).click()
  await list.waitFor()
  ok('the panel grows, hides and comes back')

  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await list.evaluate((el) => { el.scrollTop = 0 }); await shot('7-light')
  await scan('light')
  await w.getByRole('button', { name: 'Shrink the river' }).click()
  await list.evaluate((el) => { el.scrollTop = 420 }); await shot('8-light-scrolled')
  await w.setViewportSize({ width: 900, height: 800 }); await shot('9-narrow')
  assert.deepEqual(errors, [])
  void page; void report
} catch (e) {
  await w.screenshot({ path: join(shots, 'fail.png') })
  console.log('errors', errors)
  throw e
} finally { await app.close() }
