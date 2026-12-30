// Changing a thread's model while it works, to the other tool and back. Fake Claude and Codex, a real Git folder.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'switch-model-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'switch-model-'))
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
await relay.send(chat, 'Fix the coupon rounding SLOW_7000', { newThread: true })
relay.db.savePlan({ ...relay.db.listPlans(chat)[0]!, title: 'Coupon rounding fix' })
const planId = relay.db.listPlans(chat)[0]!.id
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
  await w.evaluate((id) => (window as any).relay.call('approvePlan', id), planId)
  const picker = side.locator('.thread-model button[title="Thread model"]')
  for (const [from, to] of [['Sonnet', 'GPT-6.2 Sol'], ['GPT-6.2 Sol', 'Sonnet 5.5']]) {
    await picker.filter({ hasText: from! }).waitFor()
    await w.waitForTimeout(1200)
    assert.equal(await side.getByRole('button', { name: 'Stop thread' }).count() + await side.locator('.thread-meta', { hasText: 'working' }).count() > 0, true, 'it is still working')
    await picker.click()
    await shot(`open-${to}`)
    await w.getByRole('option', { name: new RegExp(to!) }).or(w.getByRole('menuitemradio', { name: new RegExp(to!) })).first().click()
    await side.locator('.thread-note', { hasText: `Now with ${to}` }).waitFor({ timeout: 6000 })
    await picker.filter({ hasText: to! }).waitFor()
    await shot(`now-${to}`)
    ok(`moved to ${to}`)
  }
  await side.locator('.thread-reply').getByText('Sonnet 5.5').first().waitFor({ timeout: 20000 })
  await side.locator('.thread-meta', { hasText: 'working' }).waitFor({ state: 'detached', timeout: 20000 })
  await scan('moved')
  await shot('done')
  ok('it finishes')
  assert.equal(await w.getByText('Wait for this thread').count(), 0)
  assert.deepEqual(errors, [])
} finally { await app.close() }
