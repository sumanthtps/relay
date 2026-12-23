import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'dia-controls')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-diac-'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true } as any)
db.close()
const env = { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud'), HOME: dataDir }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['.'], env })
const w = await app.firstWindow()
await app.evaluate(({ clipboard, ipcMain }) => {
  let copied = ''
  clipboard.writeText = async (text) => { copied = text }
  clipboard.readText = async () => copied
  ipcMain.removeHandler('relay:diaSetup')
  ipcMain.handle('relay:diaSetup', () => ({
    ok: true,
    value: { screen: 'granted', microphone: 'granted', accessibility: true, codex: 'ready', claude: 'ready' }
  }))
})
await w.setViewportSize({ width: 1440, height: 900 })
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const ok = (m: string) => console.log('ok', m)
try {
  await w.evaluate(() => localStorage.setItem('dia:wake','off'))
  await w.getByRole('button', { name: 'Dia', exact: true }).first().click()
  await w.getByRole('textbox', { name: 'Ask Dia' }).waitFor()
  await w.screenshot({path:join(shots,'dia.png'), animations:'disabled'})
  assert.equal(await w.getByRole('radiogroup',{name:'What to share'}).count(),0)
  ok('No screen source picker is shown until needed')
  await w.getByRole('button', { name: 'Options' }).first().click()
  assert.equal(await w.getByLabel('Share',{exact:true}).inputValue(),'window')
  await w.getByLabel('Vision model').selectOption('haiku')
  assert.equal(await w.getByLabel('Vision model').inputValue(), 'haiku')
  await w.getByRole('button', { name: 'Options' }).first().click()
  ok('Options open and the vision model changes')
  await w.getByRole('button', { name: /^Dia mode:/ }).click()
  await w.getByRole('button', { name: 'Ask', exact: true }).click()
  const prompt = w.getByRole('textbox', { name: 'Ask Dia' })
  await prompt.fill('Show the project comparison TABLE')
  await prompt.press('Enter')
  const conversation = w.getByRole('region', { name: 'Dia conversation' })
  await conversation.getByRole('table').waitFor()
  assert.equal(await w.getByRole('radiogroup', { name: 'What to share' }).count(), 0)
  await conversation.getByRole('button', { name: 'Copy answer', exact: true }).click()
  assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /Design is ready/)
  await w.screenshot({ path: join(shots, 'answer.png'), animations: 'disabled' })
  ok('Ask renders a Markdown answer in Dia without sharing')
  const opening = app.waitForEvent('window', { timeout: 15000 })
  await w.evaluate(() => (window as any).relay.call('diaPanel'))
  const bar = await opening
  await bar.waitForLoadState()
  const barInput = bar.getByRole('textbox', { name: 'Ask Dia' })
  await barInput.waitFor()
  assert(await barInput.evaluate(el => el === document.activeElement))
  const bg = await bar.locator('.dl-shell').evaluate((el) => getComputedStyle(el).backgroundColor)
  assert.match(bg, /rgb\(30, 30, 33\)/, 'floating bar has a solid background: ' + bg)
  ok('floating bar opens with a solid background')
  await bar.screenshot({ path: join(shots, 'floating-compact.png') })
  await bar.waitForFunction(() => innerHeight < 90, null, { timeout: 5000 })
  ok('floating bar is a single compact line')
  await bar.screenshot({ path: join(shots, 'floating.png') })
  const closed = bar.waitForEvent('close', { timeout: 10000 })
  await bar.getByRole('button', { name: 'Close Dia' }).click()
  await closed
  ok('floating bar closes')
  await w.getByRole('button', { name: 'Dia Daily', exact: true }).first().click()
  await w.getByRole('button', { name: 'Dia', exact: true }).first().click()
  await w.getByRole('region', { name: 'Dia conversation' }).getByRole('table').waitFor()
  await w.getByRole('button', { name: /^Dia mode:/ }).click()
  await w.getByRole('button', { name: 'Task', exact: true }).click()
  await w.getByRole('textbox', { name: 'Ask Dia' }).fill('Summarise my unread email from today')
  await w.getByRole('textbox', { name: 'Ask Dia' }).press('Enter')
  await w.getByText('Started in Tasks.', { exact: true }).waitFor()
  await w.getByRole('button', { name: 'Tasks', exact: true }).click()
  await w.locator('.dia-assistant-tasks .dl-task').first().waitFor({ timeout: 20000 })
  await w.locator('.dia-assistant-tasks .dl-task.ok').first().waitFor({ timeout: 60000 })
  ok('a background task started from the chat appears in Tasks and finishes')
  await w.screenshot({ path: join(shots, 'tasks.png') })
  assert.deepEqual(errors, [])
  console.log('dia controls passed', shots)
} catch (e) {
  await w.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  console.error('FAIL', (e as Error).message.split('\n')[0], errors)
  process.exitCode = 1
} finally {
  await app.close()
}
