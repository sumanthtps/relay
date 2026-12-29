/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

// A finish line and a used-up plan in a project's threads.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-keepgoing-shots')
mkdirSync(shots, { recursive: true })
const data = realpathSync(mkdtempSync(join(tmpdir(), 'relay-keep-')))
const work = join(data, 'shop')
mkdirSync(work)
execFileSync('git', ['init', '-q', work])
writeFileSync(join(work, 'total.ts'), 'export const total = 1\n')
writeFileSync(join(work, 'notes.md'), 'Keep me\n')
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'light', defaultModel: 'sonnet', failover: false })
const project = db.addProject(work)
const main = db.createSession({ title: 'Shop', projectId: project.id, engine: 'claude', model: 'sonnet', mode: 'off', effort: 'medium' } as never)
db.updateSession(main.id, { permMode: 'full' })
db.close()
const board = `thunder-keep-${process.pid}`
const start = () => electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '-r', './test/e2e/helpers/no-ollama.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), RELAY_PASTEBOARD: board, FAKE_ROUND_MS: '1500', HOME: data } })
const app = await start()
const win: Page = await app.firstWindow()
const errors: string[] = []
const ready = async () => {
  win.setDefaultTimeout(9000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.setViewportSize({ width: 1440, height: 880 })
  await win.getByText('Max + Plus').first().waitFor()
}
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const shot = (n: string) => win.screenshot({ path: join(shots, `${n}.png`) })
const idle = async () => { await win.waitForTimeout(250); await win.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached' }) }
const say = async (text: string) => { await win.locator('#composer').fill(text); await win.keyboard.press('Enter') }
try {
  await ready()
  await win.getByRole('button', { name: /^shop/i }).first().click()
  await win.locator('#composer').waitFor()
  await win.getByRole('button', { name: 'Work until it’s done' }).first().click()
  await win.getByLabel('Done when').fill('All tests pass')
  await win.getByLabel('Check with a command').fill('sleep 1; test -f passed')
  await win.waitForTimeout(300)
  await shot('p-goal-set')
  await win.getByRole('button', { name: 'Set', exact: true }).click()
  await say('SLOW_500 Fix the failing tests EDIT_FILE total.ts=two')
  const thread = win.locator('.thread')
  await win.waitForTimeout(500)
  if (!await thread.count()) await win.getByText('Fix the failing tests').first().click()
  await thread.getByRole('button', { name: 'Run', exact: true }).click()
  await thread.locator('.keep.goal').getByText(/^Round 2/).waitFor()
  await shot('p-goal')
  check(!(await win.locator('body').innerText()).includes('<goal>'), 'a thread works toward its finish line')
  await thread.locator('.keep.goal').getByRole('button', { name: 'Pause' }).click()
  await thread.locator('.keep.goal').getByText('Paused').waitFor()
  await thread.locator('.keep.goal').getByRole('button', { name: 'Remove the finish line' }).click()
  await thread.locator('.keep.goal').waitFor({ state: 'detached' })
  check(true, 'and lets go of it')
  await win.locator('#composer').fill('LIMIT Compare the plans')
  await win.keyboard.press('Enter')
  await win.getByText(/Carries on at/).first().waitFor()
  await win.waitForTimeout(400)
  await shot('p-wait')
  check(await win.getByText('Needs you').count() === 0, 'and does not ask for attention meanwhile')
  await win.getByRole('button', { name: 'Cancel', exact: true }).first().click()
  await win.getByText(/Carries on at/).waitFor({ state: 'detached' })
  check(true, 'a thread waits for the reset, and the wait can be cancelled')
  await win.evaluate(() => window.relay.call('saveSettings', { theme: 'dark' }))
  await win.setViewportSize({ width: 900, height: 700 })
  await win.waitForTimeout(400)
  await shot('p-narrow')
  check(!errors.length, `no page errors ${errors.join(' ')}`)
} catch (e) {
  await shot('failed').catch(() => undefined)
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
}
