import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, type Page } from 'playwright-core'
import { Relay } from '../../src/core/relay'

const home = mkdtempSync(join(tmpdir(), 'steps-e2e-'))
const work = join(home, 'work'); mkdirSync(work)
const shots = process.env.SHOTS ?? join(home, 'shots'); mkdirSync(shots, { recursive: true })
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work })
git('init', '-q'); writeFileSync(join(work, 'a.txt'), 'one\n'); git('add', '-A'); git('commit', '-qm', 'first')
const data = join(home, 'data')
// Without this the app ignores the fake programs and uses the real ones, on the owner's plan.
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ autoApprove: false, onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
const shop = relay.db.addProject(work, 'Shop').id
const chat = relay.createSession({ projectId: shop, mode: 'auto', model: 'sonnet' }).id
const add = async (text: string, title: string, model: string) => {
  const had = new Set(relay.db.listPlans(chat).map((p) => p.id))
  relay.db.updateSession?.(chat, { model } as any)
  await relay.send(chat, text, { newThread: true })
  const p = relay.db.listPlans(chat).find((x) => !had.has(x.id))!
  p.title = title
  if (model !== 'sonnet') Object.assign(p.rows[0].assignment, { model, engine: 'codex' })
  relay.db.savePlan(p)
  return p.id
}
const receipt = await add('Tidy the receipt MAKE_STEPS SLOW_9000', 'Receipt total', 'sonnet')
const cart = await add('Tidy the cart MAKE_STEPS SLOW_16000', 'Cart page', 'gpt-6.2-sol')
const small = await add('Fix one word SLOW_16000', 'Small typo', 'sonnet')
await relay.shutdown()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(home, 'ud') } as any })
const w: Page = await app.firstWindow()
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
const ok = (s: string) => console.log('ok', s)
// Playwright's own screenshot sends the pointer away, which closes the card.
const shot = async (n: string) => {
  await w.waitForTimeout(500)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(join(shots, `${n}.png`), Buffer.from(png, 'base64'))
}
const card = w.getByRole('tooltip')
const lines = () => card.locator('li').evaluateAll((l) => l.map((x) => x.className + ' ' + x.lastElementChild!.textContent))
try {
  await w.setViewportSize({ width: 1360, height: 880 })
  // Off the screen, or the real pointer passing over this Mac's screen closes the card.
  await app.evaluate(({ BrowserWindow }) => { for (const x of BrowserWindow.getAllWindows()) { x.setPosition(-6000, 60); x.webContents.setBackgroundThrottling(false) } })
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.locator('.river-sheet').waitFor()
  // A real mouse on this Mac still tells the page it left. Playwright's own moves always say where they went.
  await w.evaluate(`addEventListener('pointerout', (e) => { if (!e.relatedTarget) e.stopImmediatePropagation() }, true)`)
  // One by one, so the first never waits for a free slot.
  for (const id of [receipt, cart, small]) { await w.evaluate((x) => { void (window as any).relay.call('approvePlan', x) }, id); await w.waitForTimeout(400) }
  const label = (t: string) => w.locator('.river-label').filter({ hasText: t })
  await label('Receipt total').locator('.work-dots').waitFor()
  // A redraw while a name is still hidden drops its class but not inert.
  await w.evaluate(() => { for (const l of document.querySelectorAll<HTMLElement>('.river-label')) { l.classList.remove('river-off'); l.inert = true } })
  await w.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.river-label:not(.river-off)')].every((l) => !l.inert), null, { timeout: 5000 })
  ok('every name that shows can be pointed at')
  await label('Receipt total').locator('.river-name').hover()
  await card.waitFor()
  await card.locator('li').nth(2).waitFor({ timeout: 15000 })
  assert.deepEqual(await lines(), ['done Read the receipt page and the code that adds up the total', 'running Fix the rounding', 'pending Run the checks'])
  await shot('1-claude')
  ok('Claude’s steps on the river')
  await w.waitForFunction(() => document.querySelectorAll('.step-card li.done').length === 2, null, { timeout: 12000 })
  assert.deepEqual((await lines()).map((l) => l.split(' ')[0]), ['done', 'done', 'running'])
  ok('they change while the card is open')

  await label('Cart page').locator('.river-name').hover()
  await w.waitForFunction(() => document.querySelector('.step-card')?.textContent?.includes('Fix the total'))
  assert.deepEqual(await lines(), ['done Read the page', 'running Fix the total'])
  await shot('2-codex')
  ok('Codex’s steps on the river')

  await label('Small typo').locator('.river-name').hover()
  await w.getByText('No steps listed for this one').waitFor()
  await shot('3-none')
  ok('a thread with no list says so')

  await w.mouse.move(700, 860)
  await card.waitFor({ state: 'detached' })
  const box = (await label('Cart page').boundingBox())!
  await w.mouse.move(box.x - 40, box.y + box.height / 2)
  await card.waitFor()
  assert.match((await card.textContent())!, /Fix the total/)
  await shot('4-stream')
  ok('pointing at the stream itself works')

  const row = w.locator('.thread-link').filter({ hasText: 'Cart page' }).last()
  await row.scrollIntoViewIfNeeded()
  await row.hover()
  await w.waitForFunction(() => document.querySelector('.step-card')?.textContent?.includes('Fix the total'))
  await shot('5-chat')
  ok('and its row in the chat')

  await w.mouse.move(700, 860)
  await card.waitFor({ state: 'detached' })
  await row.focus()
  await w.keyboard.press('Shift+Tab'); await w.keyboard.press('Tab')
  await card.waitFor()
  assert.equal(await row.getAttribute('aria-describedby'), await card.getAttribute('id'))
  await w.keyboard.press('Escape')
  await card.waitFor({ state: 'detached' })
  ok('keyboard focus opens it, Escape closes it')

  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await w.setViewportSize({ width: 900, height: 760 })
  await w.waitForTimeout(900)
  await label('Cart page').locator('.river-name').hover()
  await card.waitFor()
  const c = (await card.boundingBox())!
  assert(c.x >= 0 && c.x + c.width <= 900 && c.y >= 0 && c.y + c.height <= 760, 'the card stays inside the window')
  await w.evaluate(readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8'))
  assert.deepEqual(await w.evaluate(`axe.run('.step-card', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id))`), [])
  await shot('6-light-narrow')
  const tops = (await w.locator('.river-label').evaluateAll((l) => l.map((x) => x.getBoundingClientRect()).filter((r) => r.height).map((r) => r.top))).sort((a, b) => a - b)
  assert(tops.every((y, i) => !i || y - tops[i - 1] >= 30), `names do not overlap: ${tops}`)

  await w.waitForFunction(() => !document.querySelector('.work-dots'), null, { timeout: 45000 })
  await card.waitFor({ state: 'detached' })
  ok('the card and dots go away when the work ends')
  assert.deepEqual(errors, [])
} catch (e) {
  await w.screenshot({ path: join(shots, 'fail.png') })
  console.log('errors', errors, await lines().catch(() => null))
  throw e
} finally { await app.close() }
