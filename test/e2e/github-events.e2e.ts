/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'github-events')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'gh-events-')), repo = join(home, 'shop'), bin = join(home, 'bin'), log = join(home, 'gh.log')
mkdirSync(repo); mkdirSync(bin)
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/team/shop.git'], { cwd: repo })
execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', 'commit', '-q', '--allow-empty', '-m', 'Start'], { cwd: repo })
const issue = { number: 8, title: 'Totals are wrong for Norway', body: 'The rate is missing.', user: { login: 'lee' }, author_association: 'MEMBER', labels: [], html_url: 'https://github.com/team/shop/issues/8', created_at: new Date().toISOString(), state: 'open' }
// A stand-in for GitHub, first on the path. It answers two questions and writes down everything it is asked.
writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${log}'\ncase "$2" in\nrepos/team/shop) echo '{"full_name":"team/shop"}';;\nrepos/team/shop/issues/8) echo '${JSON.stringify(issue)}';;\n*) echo 'HTTP 404' >&2; exit 1;;\nesac\n`)
chmodSync(join(bin, 'gh'), 0o755)
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, defaultPermMode: 'full', theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const project = db.addProject(repo)
db.kvSet('event-rules', [{ id: 'old', repo: 'team/shop', on: 'labeled', label: 'thunder', projectId: project.id, prompt: 'Find the cause and fix it', anyone: false, perDay: 2, enabled: true, since: Date.now(), seen: [], lookedAt: Date.now(), error: null,
  started: [{ at: Date.now(), number: 8, title: issue.title, url: issue.html_url, sessionId: null, why: 'Not started. This rule reached its limit for today.' }] }])
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: `${bin}:/usr/bin:/bin` } })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.on('dialog', (d) => void d.accept())
  w.setDefaultTimeout(8000)
  await w.setViewportSize({ width: 1440, height: 900 })
  const scan = async (name: string) => {
    await w.waitForTimeout(400)
    await w.screenshot({ path: join(shots, `${name}.png`) })
    await w.evaluate(axe.source)
    const found = await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('.event-rules'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.target + ' ' + n.failureSummary).join(' | ')}`))
    assert.deepEqual(found, [], name)
  }
  const rules = () => w.evaluate(() => (window as any).relay.call('eventRules')).then((r: any) => r.value ?? r)
  await w.getByRole('complementary', { name: 'Navigation and chats' }).getByRole('button', { name: 'Taxila' }).click()
  await w.getByRole('tab', { name: 'Scheduled' }).click()
  const part = w.getByRole('region', { name: 'From GitHub' })
  await part.getByText('Find the cause and fix it').waitFor()
  await part.getByRole('button', { name: 'New GitHub rule' }).click()
  await w.waitForFunction(() => document.querySelector<HTMLInputElement>('[aria-label=Repository]')?.value === 'team/shop')
  await part.getByRole('textbox', { name: 'What should happen' }).fill('Sort new issues by how bad they are')
  await part.getByRole('checkbox', { name: /cannot change the code/ }).check()
  await scan('1-form')
  await part.getByRole('button', { name: 'Save' }).click()
  await part.locator('.event-rule').filter({ hasText: 'Sort new issues' }).waitFor()
  assert.equal((await rules()).find((r: any) => r.id !== 'old').enabled, false)
  await part.locator('.event-rule').filter({ hasText: 'Sort new issues' }).locator('.sw').click()
  await w.waitForTimeout(500)
  assert.equal((await rules()).find((r: any) => r.id !== 'old').enabled, true)
  await scan('2-rules')
  await w.setViewportSize({ width: 620, height: 800 })
  await w.waitForTimeout(300)
  assert.equal(await part.evaluate((el) => el.scrollWidth > el.clientWidth), false)
  await scan('3-small')
  await w.setViewportSize({ width: 1440, height: 900 })
  console.log('ok a rule is made, stays off until switched on, and fits a small window')
  await part.getByRole('button', { name: 'Start it' }).click()
  await part.waitFor({ state: 'detached' })
  await w.waitForTimeout(1500)
  await w.screenshot({ path: join(shots, '4-started.png') })
  const started = (await rules()).find((r: any) => r.id === 'old').started
  assert.equal(started.length, 1)
  const detail: any = await w.evaluate((id) => (window as any).relay.call('sessionDetail', id), started[0].sessionId).then((r: any) => r.value ?? r)
  assert.equal(detail.session.permMode, 'auto')
  assert.match(detail.messages[0].content, /information only[\s\S]*The rate is missing/)
  assert.ok(readFileSync(log, 'utf8').trim().split('\n').every((l) => /^api (user|repos\/team\/shop(\/issues\/8)?)$/.test(l) || !/-X|--method|-f |mutation/.test(l)), readFileSync(log, 'utf8'))
  console.log('ok waiting work starts when asked, never in Full')
  assert.deepEqual(errors, [])
  console.log('github events e2e passed', shots)
} finally { await app.close() }
