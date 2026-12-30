// The Projects river: real threads in a real Git folder, with fake Claude and Codex.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'river-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'river-e2e-'))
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
await start('What changed in the login page', 'Login on small windows', 130)
await start('Look at the old search page', 'Old search page', 120)
const coupon = await start('EDIT_FILE money.ts=total=1', 'Coupon rounding fix', 30)
const refund = await start('EDIT_FILE money.ts=refund=2', 'Refund emails', 8)
await start('EDIT_FILE report.md=Apple_Pay MAKE_BRIEF', 'Apple Pay report', 5)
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
  await w.locator('.river-row', { hasText: 'Shop' }).waitFor()
  await shot('1-all')
  await w.evaluate(() => localStorage.setItem('relay.river.seen.' + 'x', '0'))
  await w.evaluate(([id, t]) => localStorage.setItem(`relay.river.seen.${id}`, String(t)), [shop, now - 9 * HOUR] as const)
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await label('Coupon rounding fix').waitFor()
  await w.waitForTimeout(1500)
  await shot('2-project')
  await scan('project')
  ok('river opens with its threads')

  await label('Coupon rounding fix').click()
  await w.locator('.river-side').getByRole('button', { name: 'See changes' }).click()
  await w.getByRole('region', { name: 'Changes', exact: true }).getByText('money.ts').first().waitFor()
  await shot('3-changes')
  await w.locator('.river-side').getByRole('button', { name: 'Merge', exact: true }).click()
  await w.getByRole('button', { name: 'Undo merge' }).waitFor()
  assert.match(readFileSync(join(work, 'money.ts'), 'utf8'), /total=1/)
  await w.getByRole('button', { name: 'Undo merge' }).click()
  await w.locator('.river-side').getByRole('button', { name: 'Merge', exact: true }).waitFor()
  assert.equal(readFileSync(join(work, 'money.ts'), 'utf8'), 'export const total = 0\n')
  ok('see changes, merge and undo on screen')

  await w.getByRole('button', { name: 'Hide changes' }).click()
  await w.locator('.river-cross').click()
  await shot('4-shared-file')
  await w.getByRole('button', { name: 'Refund emails first' }).click()
  await w.locator('.river-cross').waitFor({ state: 'detached' })
  ok('shared file is flagged and ordered')

  for (const [name, file] of [['Brief, files and instructions', '5-source'], ['See full project usage', '6-plan']] as const) {
    if (file === '6-plan') await w.locator('.river-gauge').click()
    const b = w.getByRole('button', { name })
    if (await b.count()) { await b.click(); await shot(file) } else console.log('missing', String(name))
  }
  await label('quiet thread').click()
  await shot('7-quiet')
  ok('brief, plan and quiet views')

  const box = w.locator('#composer')
  await box.fill('Fix the refund emails wording')
  await w.locator('.river-to', { hasText: 'Refund emails' }).waitFor()
  await box.fill('Add EDIT_FILE x.txt=hi SLOW_4000')
  await w.locator('.river-to', { hasText: 'New thread' }).waitFor()
  await shot('8-typing')
  await box.press('Enter')
  await w.locator('.river-side .thread').waitFor()
  await shot('9-new-thread')
  await w.locator('.river-side').getByRole('button', { name: 'Run', exact: true }).click()
  await w.getByRole('button', { name: 'Then…' }).click()
  await w.keyboard.type('write a note about it')
  await w.locator('.river-to', { hasText: 'After' }).waitFor()
  await shot('10-then')
  ok('the text box names its target')
  await box.fill('')

  await w.getByRole('button', { name: 'Race' }).click()
  await box.fill('Make search quicker EDIT_FILE s.txt=q')
  await box.press('Enter')
  await w.getByRole('region', { name: 'Race' }).waitFor()
  await shot('11-race')
  await w.getByRole('button', { name: 'Start both' }).click()
  const duo = w.getByRole('region', { name: 'Race', exact: true })
  await duo.getByRole('button', { name: 'Keep this' }).first().and(w.locator(':enabled')).waitFor()
  await w.waitForFunction(() => [...document.querySelectorAll('.rv2-duo .btn.pr')].every((b) => !(b as HTMLButtonElement).disabled), null, { timeout: 20000 })
  await shot('11-race-done')
  await duo.getByRole('region', { name: 'Claude' }).getByRole('button', { name: 'Keep this' }).click()
  await w.getByRole('button', { name: 'Undo merge' }).waitFor()
  assert.equal(readFileSync(join(work, 's.txt'), 'utf8'), 'q\n')
  ok('race runs, and the kept one is merged')

  const sun = w.getByRole('slider', { name: 'Time in this project' })
  await sun.focus()
  for (let i = 0; i < 8; i++) await w.keyboard.press('ArrowLeft')
  await shot('12-past')
  assert.notEqual(await sun.getAttribute('aria-valuetext'), 'Now')
  await w.keyboard.press('End')
  await w.getByRole('button', { name: 'Since you left' }).click()
  await w.waitForTimeout(1200)
  await shot('13-replay')
  await w.waitForFunction(() => document.querySelector('.river-sun')?.getAttribute('aria-valuetext') === 'Now', null, { timeout: 20000 })
  ok('back in time and replay')

  await w.getByRole('button', { name: 'Shrink the river' }).click()
  await shot('14-tuck')
  await w.getByRole('button', { name: 'Grow the river' }).click()
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await shot('15-light')
  await scan('light')
  await w.setViewportSize({ width: 900, height: 800 })
  await shot('16-narrow')
  await w.getByRole('button', { name: 'All projects' }).click()
  await w.waitForTimeout(1200)
  await shot('17-all-light')
  await scan('all projects')
  const fps = await w.evaluate(`new Promise((r) => { let n = 0; const t = performance.now(); (function f() { n++; performance.now() - t < 1500 ? requestAnimationFrame(f) : r(Math.round(n / 1.5)) })() })`)
  console.log("frames a second", fps)

  await w.setViewportSize({ width: 1360, height: 880 })
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'dark', motion: 'reduce' }))
  await w.locator('.river-row').filter({ hasText: 'Shop' }).first().click()
  await w.locator('.river-sheet').waitFor()
  await w.waitForTimeout(1500)
  const still = async () => { await w.mouse.move(5, 5); const box = (await w.locator('.river-page').boundingBox())!; return w.screenshot({ clip: { x: box.x, y: box.y + 60, width: 600, height: 280 } }) }
  const one = await still(); await w.waitForTimeout(1200)
  assert(one.equals(await still()), 'the river holds still with reduced motion')
  await shot('18-still')
  ok('reduced motion holds the river still')

  const opened = app.waitForEvent('window')
  await w.evaluate((id) => (window as any).relay.call('openThreadWindow', id), refund)
  const t = await opened
  t.on('pageerror', (e) => errors.push(e.message))
  await t.getByText('Refund emails').first().waitFor()
  await t.getByRole('button', { name: /^Merge/ }).first().waitFor()
  await t.waitForTimeout(900); await t.screenshot({ path: join(shots, '19-thread-window.png') })
  ok('a thread in its own window can merge')
  assert.deepEqual(errors, [])
  void existsSync; void coupon; void refund
} catch (e) {
  await w.screenshot({ path: join(shots, 'fail.png') })
  console.log('errors', errors)
  throw e
} finally { await app.close() }
