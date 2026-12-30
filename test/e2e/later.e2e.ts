/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'

// Jobs for later and upkeep tasks, on stand-in accounts.
const shots = process.env.SHOTS ?? join(tmpdir(), 'later'), home = mkdtempSync(join(tmpdir(), 'later-')), repo = join(home, 'shop')
mkdirSync(shots, { recursive: true }); mkdirSync(repo)
writeFileSync(join(repo, 'package.json'), '{"name":"shop"}\n')
for (const a of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=T', '-c', 'user.email=t@localhost', 'commit', '-qm', 'Start']]) execFileSync('git', a, { cwd: repo })
const db = new RelayDb(join(home, 'relay.db')), MIN = 60_000
db.saveSettings({ onboarded: true, theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const project = db.addProject(repo)
db.addLimitSnapshot('claude', '5-hour', 38, Date.now() + 160 * MIN, true)
db.addLimitSnapshot('claude', 'Weekly', 41, Date.now() + 3 * 1440 * MIN, true)
db.kvSet('later-prefs', { on: false })
const task = { projectId: project.id, model: 'sonnet', effort: 'medium', mode: 'auto', enabled: true, sessionId: null }
db.kvSet('schedules', [{ ...task, id: 'p', title: 'Package updates', prompt: 'Update', every: 'weekly', day: 1, time: '10:00', upkeep: 'packages', lastRun: Date.now() - 3600e3, nextRun: Date.now() + 5 * 1440 * MIN, lastOutcome: 'done', result: 'Ready to merge · 2 files · checks passed' }])
const job = { projectId: project.id, model: null, at: 1, sessionId: null }
db.kvSet('later', [{ ...job, id: 'a', title: 'Add tests for the date parser', prompt: 'x', state: 'done', ranAt: 1, says: 'Ready to merge · 1 file · checks passed' }, { ...job, id: 'b', title: 'Rename the old price fields', prompt: 'x', state: 'failed', ranAt: 1, says: '2 files changed · a check fails' }])
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } as any })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(8000)
  await w.setViewportSize({ width: 1264, height: 980 })
  const call = (name: string, ...a: unknown[]) => w.evaluate(([n, x]) => (window as any).relay.call(n, ...(x as unknown[])), [name, a] as const).then((r: any) => r?.value ?? r)
  const scan = async (name: string) => {
    await w.waitForTimeout(400)
    await w.screenshot({ path: join(shots, `${name}.png`) })
    await w.evaluate(axe.source)
    assert.deepEqual(await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('.shelf-scroll'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.html).join(' ')}`)), [], name)
  }
  await w.getByRole('complementary', { name: 'Navigation and chats' }).getByRole('button', { name: 'Shelf' }).click()
  await w.getByRole('tab', { name: 'Scheduled' }).click()
  const part = w.getByRole('region', { name: 'Do later' })
  await part.getByText('62% left').waitFor()
  await w.getByText('Ready to merge · 2 files · checks passed').waitFor()
  await part.getByRole('textbox', { name: 'A job for later' }).fill('Say what the shop sells')
  await w.keyboard.press('Enter')
  await part.getByRole('listitem').filter({ hasText: 'Say what the shop sells' }).waitFor()
  assert.equal((await call('later')).jobs.find((j: any) => j.title.startsWith('Say')).state, 'waiting')
  await scan('1-off')
  await part.locator('.sw').click()
  await part.getByText(/may run from/).first().waitFor()
  await scan('2-on')
  console.log('ok a job is parked and waits for the end of a limit')
  await part.getByRole('button', { name: 'Run Say what the shop sells now' }).click()
  await part.locator('.later-done').filter({ hasText: 'Say what the shop sells' }).waitFor()
  await part.getByRole('button', { name: 'Remove Rename the old price fields' }).click()
  await part.getByText('Rename the old price fields').waitFor({ state: 'detached' })
  console.log('ok a job runs when asked, and leaves the list')
  await w.getByRole('button', { name: /Broken checks/ }).click()
  await w.getByText('Nothing in your project changes until you merge.').waitFor()
  await scan('3-upkeep')
  await w.getByRole('button', { name: 'Save', exact: true }).click()
  await w.locator('.task').filter({ hasText: 'Broken checks' }).waitFor()
  const made = (await call('schedules')).find((t: any) => t.title === 'Broken checks')
  assert.deepEqual([made.upkeep, made.projectId], ['changes', project.id])
  console.log('ok an upkeep task is made from an idea')
  await w.setViewportSize({ width: 620, height: 900 })
  await w.waitForTimeout(300)
  assert.equal(await part.evaluate((el) => el.scrollWidth > el.clientWidth), false)
  await scan('4-small')
  assert.deepEqual(errors, [])
  console.log('later e2e passed', shots)
} finally { await app.close() }
