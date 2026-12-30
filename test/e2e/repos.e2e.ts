// One task that changes an app and its backend together. Fake Claude and Codex, a real Git folder.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'repos-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'repos-'))
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const repo = (name: string, files: Record<string, string>) => {
  const at = join(home, 'work', name)
  mkdirSync(at, { recursive: true })
  git(at, 'init', '-q')
  for (const [k, v] of Object.entries(files)) writeFileSync(join(at, k), v)
  git(at, 'add', '-A'); git(at, 'commit', '-qm', 'first')
  return at
}
const test = JSON.stringify({ scripts: { test: 'node -e "console.log(1)"' } })
const shop = repo('shop-app', { 'package.json': test, 'cart.ts': 'export const total = 1\n' })
const back = repo('shop-api', { 'package.json': test, 'orders.ts': 'export const route = "/orders"\n' })
mkdirSync(join(home, 'work', 'plain'))

const data = join(home, 'data')
// Without this the app ignores the fake programs and uses the real ones, on the owner's plan.
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ balancePlans: false, autoApprove: false, onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
const project = relay.db.addProject(shop, 'Shop').id
const chat = relay.createSession({ projectId: project, mode: 'auto', model: 'sonnet' }).id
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
const pick = (path: string) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as any }, path)
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.getByRole('button', { name: 'Project settings' }).click()
  await w.getByRole('button', { name: 'Folders and output' }).click()
  await pick(join(home, 'work', 'plain'))
  await w.locator('.proj-dlg').getByRole('button', { name: 'Add…' }).first().click()
  await w.getByText('plain is not a Git folder').waitFor()
  assert(await w.evaluate(() => { const r = document.querySelector('.toast')!; return r.matches(':popover-open') }), 'the message must be above the window')
  await shot('0-refused')
  await pick(back)
  await w.locator('.proj-dlg').getByRole('button', { name: 'Add…' }).first().click()
  await w.getByRole('button', { name: 'Remove repository shop-api' }).waitFor()
  await shot('1-folders')
  await w.getByRole('button', { name: 'Checks', exact: true }).click()
  await w.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label="shop-api Tests command"]')?.value === 'npm run test')
  await w.getByRole('group', { name: 'Check after every edit' }).locator('label.sw').click()
  await shot('2-checks')
  await w.keyboard.press('Escape')
  ok('a second repository is added in the project settings, and a plain folder is refused')

  await w.evaluate(async ([chat]) => { await (window as any).relay.call('send', chat, 'EDIT_FILE cart.ts=total_coupon EDIT_FILE @shop-api/orders.ts=route_coupon', [], undefined, null, [], { newThread: true }) }, [chat])
  const side = w.locator('.river-side')
  await w.locator('.river-name').first().click()
  const go = side.getByRole('button', { name: /^(Start|Run|Approve)/ })
  if (await go.count()) await go.first().click()
  await side.locator('.check-one.ok', { hasText: 'shop-api: Tests' }).waitFor({ timeout: 20000 })
  await side.getByRole('button', { name: 'See changes' }).click()
  await side.locator('.changes-repo', { hasText: 'shop-api' }).waitFor()
  assert.deepEqual(await side.locator('.changes-repo').allTextContents(), ['shop-app', 'shop-api'])
  await shot('3-changes')
  await scan('changes')
  assert.equal(git(back, 'status', '--porcelain') + git(shop, 'status', '--porcelain'), '')
  ok('one thread changes both, each in its own copy, and both are checked')

  writeFileSync(join(back, 'orders.ts'), 'mine\n')
  await side.getByRole('button', { name: 'Merge', exact: true }).click()
  await side.getByText('The project changed too: shop-api/orders.ts').waitFor()
  assert.equal(git(shop, 'status', '--porcelain'), '')
  await shot('4-conflict')
  git(back, 'checkout', '-q', 'orders.ts')
  ok('a conflict in one of them leaves both alone')

  await w.reload()
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.locator('.river-row', { hasText: 'Shop' }).click()
  await w.locator('.river-name').first().click()
  await side.getByRole('button', { name: 'Merge', exact: true }).click()
  await side.getByRole('button', { name: 'Undo merge' }).waitFor()
  assert.match(readFileSync(join(back, 'orders.ts'), 'utf8') + readFileSync(join(shop, 'cart.ts'), 'utf8'), /route\ncoupon[^]*total\ncoupon/)
  await shot('5-merged')
  await side.getByRole('button', { name: 'Undo merge' }).click()
  await side.getByRole('button', { name: 'Merge', exact: true }).waitFor()
  assert.equal(git(back, 'status', '--porcelain') + git(shop, 'status', '--porcelain'), '')
  ok('merging and undoing cover both')
  assert.deepEqual(errors, [])
  ok('no errors')
} catch (e) { await w.screenshot({ path: join(shots, 'error.png') }); console.log(errors); throw e } finally { await app.close() }
