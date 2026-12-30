// A new project from GitHub repositories: one already on this Mac, one copied, one that cannot be. GitHub is a fake program and local folders.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Relay } from '../../src/core/relay'

const shots = process.env.SHOTS ?? join(tmpdir(), 'project-github-shots')
mkdirSync(shots, { recursive: true })
const home = realpathSync(mkdtempSync(join(tmpdir(), 'project-github-')))
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const repo = (at: string, files: Record<string, string>, origin?: string) => {
  mkdirSync(at, { recursive: true })
  git(at, 'init', '-q')
  for (const [k, v] of Object.entries(files)) writeFileSync(join(at, k), v)
  git(at, 'add', '-A'); git(at, 'commit', '-qm', 'first')
  if (origin) git(at, 'remote', 'add', 'origin', origin)
  return at
}
const hub = join(home, 'hub')
repo(join(hub, 'acme', 'garden-api.git'), { 'go.mod': 'module x\n', 'main.go': 'package main\n' })
const planner = repo(join(home, 'Developer', 'planner'), { 'package.json': JSON.stringify({ scripts: { test: 'true' }, dependencies: { react: '1' } }), 'README.md': '# Garden' }, 'https://github.com/acme/garden-planner.git')
// Git asks these folders instead of github.com.
writeFileSync(join(home, '.gitconfig'), `[url "file://${hub}/"]\n\tinsteadOf = https://github.com/\n`)
const bin = join(home, 'bin')
mkdirSync(bin)
const list = [['acme/garden-planner', false, 'Plan beds and watering'], ['acme/garden-api', true, 'Weather and plant data'], ['acme/seed-shop', true, ''], ['acme/handbook', false, 'How we work'], ...[...Array(12)].map((_, i) => [`acme/old-tool-${i + 1}`, false, ''])].map(([name, p, about]) => ({ name, private: p, about }))
writeFileSync(join(home, 'repos.json'), JSON.stringify(list))
writeFileSync(join(bin, 'gh'), `#!/bin/sh
H='${home}'
echo "$*" >> "$H/gh.log"
case "$*" in
  *"auth login"*) echo "First copy your one-time code: AB12-CD34" >&2; sleep 2; touch "$H/signed-in"; exit 0;;
  *"auth git-credential"*) exit 0;;
esac
[ -f "$H/signed-in" ] || { echo "To get started with GitHub CLI, please run: gh auth login" >&2; exit 4; }
case "$*" in
  "api user "*) echo tester;;
  *user/repos*) cat "$H/repos.json";;
  *) echo "[]";;
esac
`, { mode: 0o755 })

const data = join(home, 'data')
// Without this the app ignores the fake programs and uses the real ones, on the owner's plan.
process.env.RELAY_DATA_DIR = data
process.env.HOME = home
const relay = new Relay(data)
relay.saveSettings({ autoApprove: false, onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
await relay.init()
for (const cli of [relay.engines.claudeCli, relay.engines.codexCli]) assert.match(String(cli.path), /test\/fakes\/fake-/, 'only fake programs may run here')
await relay.shutdown()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(home, 'profile') } as any })
await app.evaluate(({ shell }) => { shell.openExternal = (async () => {}) as any })
const w = await app.firstWindow()
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await w.setViewportSize({ width: 1360, height: 880 })
const shot = async (name: string) => { await w.waitForTimeout(500); await w.screenshot({ path: join(shots, `${name}.png`) }) }
const ok = (s: string) => console.log('ok', s)
const axe = readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8')
const scan = async (name: string) => {
  assert.deepEqual(await w.evaluate(() => { const box = document.querySelector('.np')!.getBoundingClientRect(); return [...document.querySelectorAll('.np *')].filter((x) => x.getBoundingClientRect().right > box.right + 1).map((x) => x.className) }), [], `${name} stays inside the window`)
  await w.evaluate(axe)
  const bad = await w.evaluate(`axe.run('.np', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ' ' + v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')))`) as string[]
  assert.deepEqual(bad, [], name)
}
const theme = (t: string) => w.evaluate((t) => (window as any).relay.call('saveSettings', { theme: t }), t)
w.setDefaultTimeout(60000)
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.getByRole('button', { name: 'New project', exact: true }).first().click()
  const dlg = w.getByRole('dialog', { name: 'New project' }), pick = w.getByRole('dialog', { name: 'GitHub repositories' })
  const tops = await dlg.evaluate((d) => [d.querySelector('input.inp')!, d.querySelector('textarea')!, d.querySelector('.np-add')!].map((x) => x.getBoundingClientRect().top))
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b))
  await shot('1-empty'); await scan('empty')
  ok('name, then instructions, then what to add')

  await dlg.getByRole('button', { name: 'GitHub', exact: true }).click()
  await pick.getByRole('button', { name: 'Sign in' }).click()
  await pick.getByText('AB12-CD34').waitFor()
  await shot('2-sign-in'); await scan('sign in')
  await pick.getByRole('checkbox', { name: /garden-planner/ }).waitFor()
  ok('GitHub can be connected from the window')

  const row = (name: string) => pick.locator('.np-repos label', { hasText: name })
  assert.match(await row('garden-planner').innerText(), /On this Mac/)
  assert.match(await row('garden-api').innerText(), /Private/)
  await row('garden-planner').click(); await row('garden-api').click()
  await shot('3-pick'); await scan('pick')
  await theme('light'); await shot('4-pick-light'); await scan('pick, light'); await theme('dark')
  const search = pick.getByRole('textbox')
  await search.fill('hand')
  assert.equal(await pick.locator('.np-repos label').count(), 1)
  await search.fill('https://github.com/else/gone')
  await row('else/gone').click()
  await pick.getByRole('button', { name: 'Add 3' }).click()
  const item = (name: string) => dlg.locator('.np-item', { hasText: name })
  await item('garden-planner').getByText('Developer/planner').waitFor()
  await item('garden-api').getByText('Another repository').waitFor()
  await item('else/gone').getByRole('alert').getByText('Could not copy else/gone').waitFor()
  assert.ok(await dlg.getByRole('button', { name: /^Create/ }).isDisabled())
  await shot('5-added'); await scan('added')
  const copy = join(home, 'Documents/Thunder/Projects/garden-api')
  assert.ok(existsSync(join(copy, 'main.go')))
  assert.equal(await dlg.getByLabel('Name').inputValue(), 'Planner')
  ok('one is found on this Mac, one is copied, and one says why it could not be')

  repo(join(hub, 'else', 'gone.git'), { 'a.txt': 'a' })
  await item('else/gone').getByRole('button', { name: 'Try again' }).click()
  await item('else/gone').getByText('Another repository').waitFor()
  await item('else/gone').getByRole('button', { name: /^Remove/ }).click()
  await dlg.getByRole('button', { name: 'GitHub', exact: true }).click()
  await row('garden-api').getByText('Added').waitFor()
  await w.keyboard.press('Escape')
  await dlg.getByLabel('Name').waitFor()
  await theme('light'); await shot('6-added-light'); await scan('added, light'); await theme('dark')
  ok('a failed one can be tried again, and Escape goes back, not out')

  await dlg.getByRole('button', { name: /^Create and start/ }).click()
  await dlg.waitFor({ state: 'detached' })
  await w.locator('.river-sheet').waitFor()
  const made = await w.evaluate(async () => { const r = (window as any).relay; const p = (await r.call('state')).projects[0]; return { path: p.path, repos: (await r.call('projectMeta', p.id)).repos } })
  assert.equal(made.path, planner)
  assert.deepEqual(made.repos.map((r: any) => r.path), [copy])
  ok('the project holds both repositories')

  await w.getByRole('button', { name: 'All projects' }).click()
  rmSync(join(home, 'signed-in'))
  await w.getByRole('button', { name: 'New project', exact: true }).first().click()
  await dlg.getByRole('button', { name: 'GitHub', exact: true }).click()
  await pick.getByRole('button', { name: 'Sign in' }).waitFor()
  assert.deepEqual(errors, [])
  ok('no errors')
} catch (e) { await w.screenshot({ path: join(shots, 'error.png') }); console.log(errors); throw e } finally { await app.close() }
