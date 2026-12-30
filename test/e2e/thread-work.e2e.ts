// Checks after edits, comments on a thread's changes, and the walk through them. Fake Claude and Codex, a real Git folder.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'thread-work-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'thread-work-'))
const work = join(home, 'work', 'shop')
mkdirSync(join(work, 'src'), { recursive: true })
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work, encoding: 'utf8' })
git('init', '-q')
writeFileSync(join(work, 'src/money.ts'), 'export const cents = (n: number) => Math.round(n * 100)\nexport const label = "total"\nexport const tax = 0.2\n')
writeFileSync(join(work, 'src/receipt.ts'), 'export const title = "Receipt"\n')
writeFileSync(join(work, 'package.json'), JSON.stringify({ scripts: { lint: 'node check.js lint', test: 'node check.js test' } }))
writeFileSync(join(work, 'check.js'), `const t = require('fs').readFileSync('src/money.ts', 'utf8')
if (process.argv[2] === 'test' && t.includes('broken')) { console.log('money.test.ts\\n  expected 1999 cents, got 1998\\n  at src/money.ts:1'); process.exit(1) }
console.log('fine')\n`)
git('add', '-A'); git('commit', '-qm', 'first')

const data = join(home, 'data')
// Without this the app ignores the fake programs and uses the real ones, on the owner's plan.
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ balancePlans: false, autoApprove: false, onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
const shop = relay.db.addProject(work, 'Shop').id
const chat = relay.createSession({ projectId: shop, mode: 'auto', model: 'sonnet' }).id
const start = async (text: string, title: string) => {
  const had = new Set(relay.db.listPlans(chat).map((p) => p.id))
  await relay.send(chat, text, { newThread: true })
  const id = relay.db.listPlans(chat).find((p) => !had.has(p.id))!.id
  await relay.approvePlan(id)
  relay.db.savePlan({ ...relay.db.getPlan(id)!, title })
}
await start('EDIT_FILE src/money.ts=cents_label_broken EDIT_FILE src/receipt.ts=title_footer EDIT_FILE src/notes.ts=one_two', 'Coupon rounding fix')
await relay.shutdown()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(home, 'profile') } as any })
const w = await app.firstWindow()
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await w.setViewportSize({ width: 1360, height: 880 })
const shot = async (name: string) => { await w.waitForTimeout(500); await w.screenshot({ path: join(shots, `${name}.png`) }) }
const ok = (s: string) => console.log('ok', s)
const axe = readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8')
const scan = async (name: string) => {
  await w.evaluate(axe)
  const bad = await w.evaluate(`axe.run('.river-side', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')))`) as string[]
  assert.deepEqual(bad, [], name)
}
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.locator('.river-name', { hasText: 'Coupon rounding fix' }).click()
  const side = w.locator('.river-side')
  await side.getByText('Check edits with lint and tests?').waitFor()
  await shot('1-offer')
  await side.getByRole('button', { name: 'Turn on' }).click()
  // It fails, goes back twice, changes nothing, and then waits for the person.
  await side.getByRole('button', { name: 'Fix it' }).waitFor({ timeout: 20000 })
  await side.getByRole('button', { name: /^Tests/ }).click()
  await side.getByText('expected 1999 cents, got 1998').first().waitFor()
  await shot('2-failed')
  await scan('failed checks')
  ok('checks run after one press and show only what failed')

  await side.getByRole('button', { name: 'See changes' }).click()
  await side.getByRole('button', { name: 'Walk me through' }).click()
  await side.getByText('Stop 1: this is the part').waitFor()
  await w.waitForTimeout(700)
  await shot('3-walk')
  await scan('walk')
  await side.getByRole('button', { name: 'Next' }).click()
  await side.getByText('Stop 2: this is the part').waitFor()
  await side.locator('.dv-selected-line').first().waitFor()
  await w.keyboard.press('ArrowLeft')
  await side.getByText('Stop 1: this is the part').waitFor()
  await w.keyboard.press('Escape')
  await side.getByRole('button', { name: 'Walk me through' }).waitFor()
  ok('the walk moves from place to place')

  const line = side.locator('[data-path="src/money.ts"] tr.add', { hasText: 'broken' })
  await line.locator('.cd').click()
  await side.getByRole('textbox', { name: 'Comment' }).fill('EDIT_FILE src/money.ts=cents_label_fixed')
  await shot('4-writing')
  await w.keyboard.press('Enter')
  await side.locator('[data-path="src/receipt.ts"] tr.add').first().locator('.cd').click()
  await side.getByRole('textbox', { name: 'Comment' }).fill('Keep the old title too.')
  await w.keyboard.press('Enter')
  await side.getByRole('button', { name: 'Send 2 comments' }).waitFor()
  await shot('5-comments')
  await scan('comments')
  await w.reload()
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.locator('.river-name', { hasText: 'Coupon rounding fix' }).click()
  await side.getByRole('button', { name: 'See changes' }).click()
  await side.getByText('Keep the old title too.').waitFor()
  await side.getByRole('button', { name: 'Send 2 comments' }).click()
  await side.locator('.thread-bubble', { hasText: '2 comments on your changes' }).waitFor()
  await side.locator('.check-one.ok', { hasText: 'Tests' }).waitFor({ timeout: 20000 })
  await side.getByRole('button', { name: 'Merge', exact: true }).waitFor()
  await shot('6-settled')
  await side.getByRole('button', { name: 'See changes' }).click()
  await side.locator('tr.add', { hasText: 'fixed' }).waitFor()
  assert.equal(await side.locator('.note').count(), 0)
  ok('comments survive a restart, go back together, and the checks pass after the fix')

  await shot('7-changes')
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await shot('8-light')
  await side.getByRole('button', { name: 'Walk me through' }).click()
  await side.getByText('Stop 1: this is the part').waitFor()
  await shot('9-light-walk')
  await scan('light')
  await w.keyboard.press('Escape')
  await side.getByRole('button', { name: 'Hide changes' }).click()
  await w.getByRole('button', { name: 'Project settings' }).click()
  await w.getByRole('button', { name: 'Checks', exact: true }).click()
  await w.getByRole('textbox', { name: 'Tests command' }).waitFor()
  assert.equal(await w.getByRole('textbox', { name: 'Tests command' }).inputValue(), 'npm run test')
  await shot('10-settings')
  ok('the commands can be changed in the project settings')
  assert.deepEqual(errors, [])
  ok('no errors')
} catch (e) { await w.screenshot({ path: join(shots, 'error.png') }); console.log(errors); throw e } finally { await app.close() }
