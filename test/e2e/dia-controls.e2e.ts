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
await w.setViewportSize({ width: 1440, height: 900 })
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const ok = (m: string) => console.log('ok', m)
try {
  await w.evaluate(() => localStorage.setItem('dia:wake','off'))
  await w.getByRole('button', { name: 'Dia', exact: true }).first().click()
  await w.getByText('How can I help?').waitFor()
  await w.screenshot({path:join(shots,'dia.png'), animations:'disabled'})
  assert.equal(await w.getByRole('radiogroup',{name:'What to share'}).count(),0)
  ok('Entire screen is the default share')
  await w.getByRole('button', { name: 'Options' }).first().click()
  assert.equal(await w.getByLabel('Share',{exact:true}).inputValue(),'screen')
  await w.getByLabel('Vision model').selectOption('haiku')
  assert.equal(await w.getByLabel('Vision model').inputValue(), 'haiku')
  await w.getByRole('button', { name: 'Options' }).first().click()
  ok('Options open and the vision model changes')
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
  await w.getByRole('textbox', { name: 'Ask Dia' }).fill('Summarise my unread email from today')
  await w.getByRole('textbox', { name: 'Ask Dia' }).press('Enter')
  await w.getByRole('button', { name: 'Tasks', exact: true }).click()
  await w.locator('.dia-rail .dl-task').first().waitFor({ timeout: 20000 })
  await w.locator('.dia-rail .dl-task.ok').first().waitFor({ timeout: 60000 })
  ok('a background task started from the chat shows in the right panel and finishes')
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
