import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, type Page } from 'playwright-core'
import { Relay } from '../../src/core/relay'

const home = mkdtempSync(join(tmpdir(), 'usage-e2e-'))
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
const receipt = await add('Tidy the receipt SLOW_25000', 'Receipt total', 'sonnet')
const cart = await add('Tidy the cart', 'Cart page', 'gpt-6.2-sol')
const old = await add('Rename the button', 'Button name', 'sonnet')
{
  const p = relay.db.listPlans(chat).find((x) => x.id === old)!
  p.status = 'done'; p.rows[0].status = 'done'; p.rows[0].usage = { inputTokens: 500_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWriteTokens: 0 }
  p.rows.push({ ...structuredClone(p.rows[0]), id: 'r2', title: 'Check it', dependsOn: [] } as any)
  relay.db.savePlan(p)
}
const use = (subtaskId: string | null, engine: string, model: string, input: number, cacheRead: number, cacheWrite: number, output: number, projectId: string | null = shop, sessionId = chat) => relay.db.addUsage({ sessionId, projectId, subtaskId, kind: null, engine, model, tier: 'mid', input, output, cacheRead, cacheWrite, heavyEq: 1, role: 'worker' })
use(`${receipt}/r1`, 'claude', 'opus', 1_000_000, 10_000_000, 0, 100_000)
use(`${cart}/r1`, 'codex', 'gpt-6.2-sol', 500_000, 0, 0, 100_000)
use(null, 'codex', 'gpt-9-unknown', 40_000, 0, 0, 100)
use('gone/r1', 'claude', 'haiku', 1000, 0, 0, 100)
const solo = relay.createSession({ projectId: null, mode: 'off', model: 'sonnet' }).id
relay.db.updateSession(solo, { title: 'Plain question' } as any)
use(null, 'claude', 'sonnet', 100_000, 0, 0, 1000, null, solo)
relay.dia.store.put('runs', { id: 'd1', job: 'daily', at: Date.now(), status: 'done', late: false, links: [], text: '', tokens: 300_000, spent: { tokens: { input: 200_000, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, output: 100_000 }, usd: 0.07, unpriced: [] } })
relay.db.addLimitSnapshot('claude', '5-hour', 76, Date.now() + 3 * 3600_000, true)
relay.db.addLimitSnapshot('claude', 'Weekly', 37, Date.now() + 70 * 3600_000, true)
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
const pop = w.getByRole('dialog', { name: 'Usage' })
const inside = async () => { const b = (await pop.boundingBox())!, v = w.viewportSize()!; assert(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width + 1 && b.y + b.height <= v.height + 1, `inside the window: ${JSON.stringify(b)}`) }
try {
  await w.setViewportSize({ width: 1360, height: 880 })
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.locator('.river-sheet').waitFor()
  void w.evaluate((id) => { void (window as any).relay.call('approvePlan', id) }, receipt)
  await w.locator('.river-gauge').click()
  await pop.getByText('Receipt total').waitFor()
  await pop.locator('.up-list i.on').waitFor()
  assert.match(await pop.locator('.up-warn').innerText(), /^Claude 5-hour limit almost reached: 76% used\. Resets /)
  const rows = await pop.locator('.up-list > button').allInnerTexts()
  assert.match(rows[0], /Receipt total\s+\$8\.00 · 80%/)
  assert.match(rows[1], /Cart page\s+\$2\.00 · 20%/)
  assert(rows.some((r) => /No price/.test(r)) && rows.some((r) => /Deleted threads\s+<\$0\.01/.test(r)), rows.join('|'))
  assert.match(await pop.locator('.up-list header').innerText(), /\$10\.00\+ in 7 days/)
  assert.match(await pop.locator('.up-list > button').first().getAttribute('title') ?? '', /11\.1M tokens: 1\.0M new, 10\.0M cached, 100k written/)
  assert.equal(await pop.locator('.up-plan').count(), 2)
  await inside(); await shot('1-river')
  ok('both plans, the warning, and threads in dollars')
  await pop.getByRole('button', { name: 'Cart page' }).click()
  await w.locator('.river-sheet').getByText('Cart page').first().waitFor()
  assert.equal(await pop.count(), 0)
  ok('a thread opens from its row')
  await w.locator('.up-trigger').click(); await pop.waitFor(); await inside(); await shot('2-composer')
  await w.keyboard.press('Escape'); assert.equal(await pop.count(), 0)
  assert.equal(await w.evaluate(() => document.activeElement?.className), 'up-trigger')
  ok('the composer opens the same, Escape closes it')
  await w.locator('.river-gauge').click()
  await pop.getByRole('button', { name: 'See full project usage' }).click()
  await w.getByRole('region', { name: 'Usage' }).getByText('Deleted threads').waitFor(); await shot('3-full')
  ok('full project usage')
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' })); await w.waitForTimeout(400); await w.setViewportSize({ width: 900, height: 760 })
  await w.locator('.river-gauge').click(); await pop.waitFor(); assert.equal(await w.evaluate(() => { const [r, g, b] = getComputedStyle(document.querySelector('.pop.up')!).backgroundColor.match(/[\d.]+/g)!.map(Number); return r + g + b > (r > 1 ? 600 : 2.4) }), true, 'really light')
  await inside(); await shot('4-light-narrow')
  await w.evaluate(readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8'))
  assert.deepEqual(await w.evaluate(`axe.run('.pop.up', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes[0].html))`), [])
  await w.keyboard.press('Escape')
  ok('light and narrow')
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'dark' })); await w.waitForTimeout(400); await w.setViewportSize({ width: 1360, height: 880 })
  await w.locator('nav, aside').getByText('Plain question').first().click()
  await w.locator('.up-trigger').click(); await pop.getByText('This chat').waitFor()
  assert.match(await pop.locator('.up-list > button').innerText(), /\$0\.21 · 100%/)
  await inside(); await shot('5-chat')
  await pop.getByRole('button', { name: 'See all usage' }).click()
  await w.getByText('At public API prices, not a bill').waitFor(); assert.match(await w.locator('.dia-line').innerText(), /\$0\.07 this week · \$0\.07 today/); assert.match(await w.locator('.row', { hasText: 'Opus' }).innerText(), /\$8\.00\s+78%/); await shot('6-page')
  ok('a plain chat, and the Usage page in dollars')
  await w.locator('aside, nav').getByText('Shop', { exact: true }).last().click(); await w.locator('.river-sheet').waitFor()
  await w.locator('aside, nav').getByText('Button name').first().click()
  const step = w.locator('.mono', { hasText: '$1.10' }).first(); await step.waitFor({ timeout: 8000 })
  assert.match(await step.getAttribute('title') ?? '', /^510k tokens: 500k new, 10k written/); await shot('7-step')
  ok('a finished step in dollars, tokens on hover')
  assert.deepEqual(errors, [])
} finally { await app.close() }
