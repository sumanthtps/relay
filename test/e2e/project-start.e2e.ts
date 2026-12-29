// A project started from a folder, with its first tasks, up to the worked example beside Merge. Fake Claude and Codex, a real Git folder.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'project-start-shots')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'project-start-'))
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const repo = (name: string, files: Record<string, string>) => {
  const at = join(home, 'work', name)
  mkdirSync(join(at, 'src'), { recursive: true })
  git(at, 'init', '-q')
  for (const [k, v] of Object.entries(files)) writeFileSync(join(at, k), v)
  git(at, 'add', '-A'); git(at, 'commit', '-qm', 'first')
  return at
}
const shop = repo('garden-planner', { 'package.json': JSON.stringify({ scripts: { lint: 'true', test: 'true' }, dependencies: { react: '1' } }), 'README.md': '# Garden', 'src/bed.js': '// TODO water\n' })
const back = repo('garden-api', { 'package.json': '{}', 'src/route.js': 'x\n' })

const data = join(home, 'data')
// Without this the app ignores the fake programs and uses the real ones, on the owner's plan.
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ balancePlans: false, autoApprove: false, onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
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
const scan = async (name: string, at: string) => {
  await w.evaluate(axe)
  const bad = await w.evaluate(`axe.run('${at}', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')))`) as string[]
  assert.deepEqual(bad, [], name)
}
const theme = (t: string) => w.evaluate((t) => (window as any).relay.call('saveSettings', { theme: t }), t)
const pick = (...paths: string[]) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as any }, paths)
w.setDefaultTimeout(60000)
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.getByRole('button', { name: 'New project', exact: true }).first().click()
  const dlg = w.getByRole('dialog', { name: 'New project' })
  await shot('1-empty')
  await scan('empty', '.np')
  await pick(shop)
  await dlg.getByRole('button', { name: 'Drop a folder, or choose one' }).click()
  await dlg.getByText('3 files').waitFor()
  assert.equal(await dlg.getByLabel('Name').inputValue(), 'Garden planner')
  assert.equal(await dlg.getByLabel('Instructions').inputValue(), 'React app in JavaScript. Run npm run lint and npm run test before finishing.')
  assert.deepEqual(await dlg.locator('.np-task').allTextContents(), ['Explain how the project is built', 'Run the tests and fix what fails', 'Go through the one TODO note in the code'])
  assert.equal(await dlg.locator('.np-task input:checked').count(), 2)
  await dlg.getByLabel('Name').fill('Garden')
  await pick(back)
  await dlg.getByRole('button', { name: 'Add another repo, folder or file' }).click()
  await dlg.getByText('Another repository').waitFor()
  assert.equal(await dlg.getByLabel('Name').inputValue(), 'Garden')
  await shot('2-folder')
  await scan('folder', '.np')
  await theme('light')
  await shot('3-folder-light')
  await scan('folder, light', '.np')
  await theme('dark')
  ok('a folder fills in the name, the instructions and the first tasks, and typed words stay')

  await dlg.getByRole('button', { name: 'Create and start 2' }).click()
  await dlg.waitFor({ state: 'detached' })
  await w.locator('.river-name', { hasText: 'Explain how the project is built' }).waitFor()
  await w.locator('.river-name', { hasText: 'Run the tests' }).waitFor()
  assert.equal(await w.locator('.river-name', { hasText: 'TODO' }).count(), 0)
  await shot('4-started')
  const made = await w.evaluate(async () => { const r = (window as any).relay; const p = (await r.call('state')).projects[0]; return { name: p.name, id: p.id, repos: (await r.call('projectMeta', p.id)).repos, plans: await r.call('projectPlans', p.id) } })
  assert.equal(made.name, 'Garden')
  assert.deepEqual(made.repos.map((r: any) => r.name), ['garden-api'])
  assert.equal(made.plans.length, 2)
  ok('the picked tasks start by themselves, and the second repository is part of the project')

  await w.evaluate(async (chat) => { await (window as any).relay.call('startTasks', chat, ['MAKE_EXAMPLE EDIT_FILE src/bed.js=water_daily']) }, made.plans[0].sessionId)
  await w.locator('.river-name', { hasText: 'MAKE_EXAMPLE' }).click()
  const side = w.locator('.river-side')
  await side.locator('.merge-eg').waitFor()
  await side.getByRole('button', { name: 'See changes' }).click()
  await side.locator('tr.add', { hasText: 'daily' }).waitFor()
  assert.match(await side.locator('.merge-eg').innerText(), /55\.00\. Before, it gave 54\.00/)
  await shot('5-example')
  await scan('example', '.river-side')
  await theme('light')
  await shot('6-example-light')
  await scan('example, light', '.river-side')
  await side.getByRole('button', { name: 'Merge', exact: true }).click()
  await side.getByRole('button', { name: 'Undo merge' }).waitFor()
  assert.equal(await side.locator('.merge-eg').count(), 0)
  ok('one worked example stands beside Merge, with the changes open or not')

  await w.getByRole('button', { name: 'All projects' }).click()
  await w.getByRole('button', { name: 'New project', exact: true }).first().click()
  await pick(shop)
  await dlg.getByRole('button', { name: 'Drop a folder, or choose one' }).click()
  await dlg.getByText('Already a project').waitFor()
  assert.equal(await dlg.getByLabel('Name').inputValue(), 'Garden')
  assert.equal(await dlg.locator('.np-task').count(), 0)
  ok('a folder that is already a project keeps its own name and instructions')
  assert.deepEqual(errors, [])
  ok('no errors')
} catch (e) { await w.screenshot({ path: join(shots, 'error.png') }); console.log(errors); throw e } finally { await app.close() }
