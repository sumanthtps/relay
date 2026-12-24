import { _electron as electron } from 'playwright'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'dia-home-'))
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
const now = Date.now()
const run = (id: string, at: number, over: object) => ({ id, at, ms: 8200, ok: true, engine: 'codex', task: 'Task ' + id, say: 'Finished.', steps: [], ...over })
db.kvSet('dia:runs', [
  run('1', now - 60_000, { task: 'Tell Leah yes and ask which weekend', say: 'Sent. I asked Leah which weekend suits her.', steps: [{ app: 'Mail', say: 'Writing your reply' }, { app: 'Mail', say: 'Sending it', held: true }] }),
  run('2', now - 120_000, { task: 'What needs me today?', say: 'Three things. They are in the note.', steps: [{ app: 'Mail', say: 'Reading your inbox' }], notes: [{ title: 'Needs you', text: '- Leah\n- Ravi' }] }),
  run('3', now - 86_400_000, { task: 'Rename the screenshots on my desktop', say: 'Stopped.', ok: false }),
  ...['4', '5', '6', '7'].map((id) => run(id, now - 3 * 86_400_000, {}))
])
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(6000)
  await w.setViewportSize({ width: 1240, height: 860 })
  const snap = async (name: string) => { if (shots) { await w.waitForTimeout(400); await w.screenshot({ path: join(shots, name + '.png') }) } }
  await app.evaluate(({ ipcMain, systemPreferences }) => {
    systemPreferences.getMediaAccessStatus = () => 'granted'
    systemPreferences.isTrustedAccessibilityClient = () => true
    const calls: unknown[][] = ((globalThis as any).calls = [])
    for (const name of ['diaLightFrom', 'diaLightTalk']) {
      ipcMain.removeHandler('relay:' + name)
      ipcMain.handle('relay:' + name, (_e, ...args) => { calls.push([name, ...args.filter((a) => a !== undefined)]); return { ok: true } })
    }
  })
  const last = () => app.evaluate(() => (globalThis as any).calls.at(-1))
  await w.getByRole('button', { name: 'Dia', exact: true }).first().click()
  await w.getByText('Tell Leah yes and ask which weekend').waitFor()
  assert.deepEqual(await w.locator('.dia-home h2').allTextContents().then((t) => t.slice(0, 2)), ['Today', 'Yesterday'])
  await snap('home')
  await w.getByRole('button', { name: 'Talk to Dia' }).click()
  assert.deepEqual(await last(), ['diaLightTalk'])
  const box = w.getByRole('textbox', { name: 'Ask Dia' })
  await box.fill('Open my calendar')
  await box.press('Enter')
  assert.deepEqual(await last(), ['diaLightFrom', 'Open my calendar'])
  assert.equal(await box.inputValue(), '')
  const second = w.locator('.dia-home ol > li').nth(1)
  await second.getByRole('button', { name: 'Do again' }).click()
  assert.deepEqual(await last(), ['diaLightFrom', 'What needs me today?'])
  await second.getByRole('button', { name: 'Follow up' }).click()
  await box.fill('Answer the first one')
  await box.press('Enter')
  assert.deepEqual(await last(), ['diaLightFrom', 'Answer the first one', '2'])
  await second.getByRole('button', { name: 'Details' }).click()
  await second.getByText('- Ravi', { exact: false }).waitFor()
  await snap('home-open')
  await second.getByRole('button', { name: 'Delete' }).click()
  await w.getByText('What needs me today?').waitFor({ state: 'detached' })
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await w.locator('.app.lt').waitFor()
  await snap('home-light')
  await w.getByRole('button', { name: 'Dia settings' }).click()
  const wake = w.getByRole('checkbox', { name: 'Wake with “Hey Dia”' })
  assert.equal(await wake.isChecked(), false, 'she does not listen until asked to')
  await w.getByRole('group', { name: 'Her model', exact: true }).last().getByRole('button', { name: /Haiku/ }).click()
  await w.waitForFunction(async () => (await (window as any).relay.call('diaState')).settings.model === 'haiku')
  await snap('settings')
  // Apps she never touches: found by name, kept with her settings, and removed again.
  const off = w.locator('.st-off')
  await off.scrollIntoViewIfNeeded()
  await snap('off-limits-empty-light')
  await off.getByRole('button', { name: 'Add an app' }).click()
  await off.getByRole('textbox', { name: 'Find an app' }).fill('calc')
  await off.getByRole('button', { name: 'Calculator' }).click({ timeout: 30_000 })
  const blocked = () => w.evaluate(async () => (await (window as any).relay.call('diaPrefs')).blocked)
  await off.getByRole('listitem').filter({ hasText: 'Calculator' }).waitFor()
  assert.deepEqual(await blocked(), [{ id: 'com.apple.calculator', name: 'Calculator' }])
  await off.getByRole('textbox').fill('chess')
  await off.getByRole('button', { name: 'Chess' }).click()
  await off.getByRole('textbox').fill('')
  await off.scrollIntoViewIfNeeded()
  await snap('off-limits-adding-light')
  await w.keyboard.press('Escape')
  await off.getByRole('button', { name: 'Add an app' }).waitFor()
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'dark' }))
  await w.locator('.app:not(.lt)').waitFor()
  await snap('off-limits-dark')
  await off.getByRole('button', { name: 'Let her use Calculator again' }).click()
  await off.getByRole('listitem').filter({ hasText: 'Calculator' }).waitFor({ state: 'detached' })
  assert.deepEqual((await blocked()).map((a: { name: string }) => a.name), ['Chess'])
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await w.getByRole('button', { name: 'Clear', exact: true }).click()
  await w.getByRole('button', { name: 'Clear all' }).click()
  await w.getByText('0 tasks on this Mac').waitFor()
  await w.keyboard.press('Escape')
  await w.getByText('Tidy the files on my desktop into folders').waitFor()
  await w.setViewportSize({ width: 720, height: 700 })
  assert(await w.evaluate(() => document.querySelector('.dia-home')!.scrollWidth <= document.querySelector('.dia-home')!.clientWidth), 'nothing spills sideways')
  await snap('empty')
  assert.deepEqual(errors, [])
  console.log('Dia page: asking, following up, doing again, details, settings and clearing work')
} finally {
  await app.close()
}
