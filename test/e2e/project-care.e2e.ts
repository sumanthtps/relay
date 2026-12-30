// Changes nobody asked for, a rule from a repeated correction, and who wrote a line. Fake Claude and Codex.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'care-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'care-e2e-'))
const work = join(home, 'work', 'shop')
mkdirSync(work, { recursive: true })
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work, encoding: 'utf8' })
git('init', '-q')
writeFileSync(join(work, 'CLAUDE.md'), 'Use tabs.\n')
writeFileSync(join(work, 'total.ts'), 'export const tax = 0.2\n')
git('add', '-A'); git('commit', '-qm', 'first')
const data = join(home, 'data')
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ balancePlans: false, autoApprove: false, onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
const shop = relay.db.addProject(work, 'Shop').id
const chat = relay.createSession({ projectId: shop, mode: 'auto', model: 'sonnet' }).id
const ask = async (text: string) => {
  await relay.send(chat, text, { newThread: true })
  const plan = relay.db.listPlans(chat).at(-1)!
  if (plan.status === 'draft') await relay.approvePlan(plan.id)
  return plan.id
}
const first = await ask('Work out the total with tax. Use pence, not pounds.\nEDIT_FILE total.ts=export{total}from"./sum-with-tax"')
await relay.mergeThread(first)
await relay.shutdown()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(home, 'profile') } as any })
const w = await app.firstWindow()
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await w.setViewportSize({ width: 1360, height: 880 })
w.setDefaultTimeout(60000)
const shot = async (name: string) => { await w.waitForTimeout(700); await w.screenshot({ path: join(shots, `${name}.png`) }) }
const ok = (s: string) => console.log('ok', s)
const axe = readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8')
const scan = async (name: string, at: string) => {
  await w.evaluate(axe)
  const bad = await w.evaluate(`axe.run('${at}', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')))`) as string[]
  assert.deepEqual(bad, [], name)
}
const theme = (t: string) => w.evaluate((t) => (window as any).relay.call('saveSettings', { theme: t }), t)
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.waitForTimeout(3000)
  await w.evaluate(([c]) => { void (window as any).relay.call('send', c, 'Show the total on the receipt. No, use pence, not pounds. EDIT_FILE receipt.ts=1 EDIT_FILE extra-theme.ts=dark EDIT_FILE extra-logo.ts=new', [], undefined, null, [], { newThread: true }) }, [chat])
  const box = w.locator('.river-talk').getByRole('region', { name: 'Threads that need you' })
  await box.getByRole('button', { name: 'Start', exact: true }).click()
  const extras = w.getByRole('group', { name: 'Changes you didn’t ask for' }).first()
  await extras.waitFor()
  assert.equal(await extras.locator('li').count(), 2)
  await extras.locator('.ex-what').first().click()
  await shot('1-extras'); await scan('extras', '.extras')
  await theme('light'); await shot('2-extras-light'); await scan('extras, light', '.extras'); await theme('dark')
  await extras.getByRole('button', { name: 'Undo' }).first().click()
  await w.waitForFunction(() => document.querySelector('.extras')?.querySelectorAll('li').length === 1)
  await extras.getByRole('button', { name: 'Keep' }).click()
  await extras.waitFor({ state: 'detached' })
  const files = await w.evaluate(([c]) => (window as any).relay.call('sessionDetail', c).then((x: any) => x.plans.at(-1).diff.files.map((f: any) => f.path)), [chat])
  assert.deepEqual(files, ['extra-theme.ts', 'receipt.ts'])
  ok('a change nobody asked for is undone or kept by itself')

  const rule = w.locator('.river-talk').getByRole('form', { name: 'Suggested rule' })
  await rule.waitFor()
  await rule.scrollIntoViewIfNeeded()
  await shot('3-rule'); await scan('rule', '.rules')
  await rule.getByRole('textbox', { name: 'Rule' }).fill('Use pence, not pounds, everywhere.')
  await rule.getByRole('button', { name: 'Add rule' }).click()
  await rule.waitFor({ state: 'detached' })
  assert.equal(await w.evaluate(([p]) => (window as any).relay.call('instructions', p), [shop]), '- Use pence, not pounds, everywhere.')
  ok('a correction given twice becomes a rule')

  await app.evaluate(({ BrowserWindow }, path) => { BrowserWindow.getAllWindows()[0]!.webContents.send('relay:event', { type: 'open-file', data: path }) }, join(work, 'total.ts'))
  const lines = w.getByRole('group', { name: /^Lines of total.ts/ })
  await lines.getByRole('button', { name: /^Line \d+,/ }).first().waitFor()
  await lines.locator('.wl-row.by').first().click()
  const why = lines.locator('.wl-why')
  await why.getByText('Work out the total with tax').first().waitFor()
  await shot('4-line'); await scan('line', '.wl')
  await theme('light'); await shot('5-line-light'); await scan('line, light', '.wl'); await theme('dark')
  await why.getByRole('button', { name: 'Open chat' }).click()
  await w.waitForTimeout(800); await shot('6-opened')
  assert.deepEqual(errors, [])
  ok('a line says which chat wrote it, and opens it')
} catch (e) { await w.screenshot({ path: join(shots, 'error.png') }); console.log(errors); throw e } finally { await app.close() }
