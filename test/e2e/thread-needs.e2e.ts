// What threads wait for, at the end of the project's own chat. Real threads in a real Git folder, with fake Claude and Codex.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'needs-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'needs-e2e-'))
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
await start('MAKE_ASK', 'Card payments', 3)
await start('EDIT_FILE money.ts=total=1', 'Coupon rounding fix', 2)
await start('Fix the receipt layout', 'Dark receipt', 0.4, false)
await start('Check the cart page speed', 'Faster cart page', 1)
await relay.shutdown()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(home, 'profile') } as any })
const w = await app.firstWindow()
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await w.setViewportSize({ width: 1360, height: 880 })
const shot = async (name: string) => { await w.waitForTimeout(900); await w.screenshot({ path: join(shots, `${name}.png`) }) }
const ok = (s: string) => console.log('ok', s)
const axe = readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8')
const scan = async (name: string) => {
  await w.evaluate(axe)
  const bad = await w.evaluate(`axe.run('.river-page', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')))`) as string[]
  assert.deepEqual(bad, [], name)
}
const theme = (t: string) => w.evaluate((t) => (window as any).relay.call('saveSettings', { theme: t }), t)
w.setDefaultTimeout(60000)
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  const box = w.locator('.river-talk').getByRole('region', { name: 'Threads that need you' })
  const one = (title: string) => box.locator('.tn-one', { hasText: title })
  await one('Card payments').getByText('Should a saved card need its code again').waitFor()
  await one('Coupon rounding fix').getByRole('button', { name: 'Merge', exact: true }).waitFor()
  await one('Dark receipt').getByRole('button', { name: 'Start', exact: true }).waitFor()
  assert.equal(await one('Faster cart page').count(), 0)
  await shot('1-needs'); await scan('needs')
  await theme('light'); await shot('2-needs-light'); await scan('needs, light'); await theme('dark')
  ok('a question, a merge and a start wait in the main chat, and finished work does not')

  await one('Card payments').getByRole('textbox').fill('Only on a new device')
  await one('Card payments').getByRole('button', { name: 'Send' }).click()
  await one('Card payments').waitFor({ state: 'detached' })
  const plan = (title: string) => w.evaluate(async ([c, t]) => (await (window as any).relay.call('sessionDetail', c)).plans.find((p: any) => p.title === t), [chat, title])
  for (let i = 0; i < 80 && (await plan('Card payments')).status !== 'done'; i++) await w.waitForTimeout(250)
  assert.equal((await plan('Card payments')).asks, undefined)
  ok('an answer typed there goes to the thread')

  await one('Coupon rounding fix').getByRole('button', { name: 'Merge', exact: true }).click()
  await one('Coupon rounding fix').waitFor({ state: 'detached' })
  assert.match(readFileSync(join(work, 'money.ts'), 'utf8'), /total=1/)
  await one('Dark receipt').getByRole('button', { name: 'Start', exact: true }).click()
  await box.waitFor({ state: 'detached' })
  ok('merging and starting work from there too')

  const go = (text: string) => w.evaluate(([c, t]) => { void (window as any).relay.call('send', c, t, [], undefined, null, [], { newThread: true }) }, [chat, text])
  await go('ASK_INPUT about the banner')
  await box.getByRole('button', { name: 'Start', exact: true }).click()
  await box.getByText('Which color?').waitFor()
  await box.getByText('Blue').click()
  await shot('3-question'); await scan('question')
  await box.getByRole('button', { name: 'Submit answers' }).click()
  await box.waitFor({ state: 'detached' })
  await go('USE_BASH to clear the build')
  await box.getByRole('button', { name: 'Start', exact: true }).click()
  await box.getByText('rm -rf build').first().waitFor()
  await shot('4-approval')
  await box.getByRole('button', { name: 'Allow', exact: true }).click()
  await box.waitFor({ state: 'detached' })
  ok('questions and permissions from a running thread are answered in the main chat')

  await go('MAKE_ASK and FAIL')
  await box.getByRole('button', { name: 'Start', exact: true }).click()
  await box.getByText('Should a saved card').waitFor()
  await box.locator('.thread-link').click()
  await w.locator('.thread>.tn-ask').getByText('Should a saved card').waitFor()
  await shot('5-in-thread')
  await box.getByRole('button', { name: 'Done' }).click()
  await box.waitFor({ state: 'detached' })
  assert.equal(await w.locator('.thread>.tn-ask').count(), 0)
  assert.deepEqual(errors, [])
  ok('Done takes it off the list, and no errors')
} catch (e) { await w.screenshot({ path: join(shots, 'error.png') }); console.log(errors); throw e } finally { await app.close() }
