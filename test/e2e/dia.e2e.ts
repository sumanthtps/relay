import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import { RelayDb } from '../../src/core/db'
import { defaults } from '../../src/shared/dia'

const home = mkdtempSync(join(tmpdir(), 'dia-smoke-'))
const shots = process.env.SHOTS || home
mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({
  onboarded: true,
  theme: 'dark',
  claudePathOverride: resolve('test/fakes/fake-claude.mjs'),
  codexPathOverride: resolve('test/fakes/fake-codex.mjs')
})
db.kvSet('dia:settings', { ...defaults, model: 'haiku', sources: ['google-calendar', 'gmail', 'slack'] })
db.close()
const app = await electron.launch({
  ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['.'] }),
  env: { ...process.env, FAKE_DIA: '1', HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') }
})
const w = await app.firstWindow()
w.setDefaultTimeout(10000)
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const click = (name: string) => w.getByRole('button', { name, exact: true }).first().click()
const shot = (name: string) => w.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' })
try {
  await click('Dia')
  await click('Run morning brief')
  await w.locator('.dia-goal').first().waitFor()
  await click('Refresh work')
  await w.getByRole('button', { name: 'Mark done', exact: true }).waitFor()
  await w.getByText('Needs you today').waitFor()
  await w.locator('.dia-goal-tag').first().waitFor()
  await shot('dia')
  const firstId = await w.evaluate(async () => (await (window as any).relay.call('diaState')).items[0].id)
  await click('Mark done')
  await click('Meetings')
  await w.getByText('Engineering sync', { exact: true }).first().waitFor()
  await click('Prepare')
  await w.getByText('Who owns the migration?').waitFor()
  await click('Recap')
  await w.getByText('Launch moves to Thursday').waitFor()
  await w.getByText('Update the release notes', { exact: false }).first().waitFor()
  await shot('meetings')
  await click('Plans')
  const week = w.getByLabel('Week plan', { exact: true })
  await week.fill('Ship Dia')
  await w.locator('.dia section').filter({ has: week }).getByText('Accept plan').click()
  await w.getByText('Accepted', { exact: true }).waitFor()
  await click('Desktop')
  await w.getByText('Desktop assistance').waitFor()
  await shot('desktop')
  await click('Dia AI')
  await w.getByPlaceholder('Add a topic').fill('Local inference')
  await w.locator('.dia form').getByText('Add', { exact: true }).click()
  await w.getByText('Local inference', { exact: false }).first().waitFor()
  await shot('digest')
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await w.locator('.app.lt').waitFor()
  await shot('digest-light')
  await click('Dia settings')
  await w.getByLabel('Stories per day').fill('12')
  await w.getByLabel('Stories per day').blur()
  await w.waitForFunction(async () => (await (window as any).relay.call('diaState')).settings.count === 12)
  await w.keyboard.press('Escape')
  await click('Dia')
  await w.locator('.dia-goal').first().waitFor()
  await w.locator('.dia-summary').first().click()
  await shot('dia-light')
  await w.getByPlaceholder('Add a task').fill('Send the notes')
  await w.getByPlaceholder('Add a task').press('Enter')
  await w.getByText('Send the notes', { exact: false }).first().waitFor()
  await click('Plans')
  assert.equal(await week.inputValue(), 'Ship Dia')
  const state = await w.evaluate(() => (window as any).relay.call('diaState'))
  assert.equal(state.items.find((x: any) => x.id === firstId).status, 'done')
  assert.equal(
    state.items.some((x: any) => x.status === 'open'),
    true
  )
  assert.equal(
    state.runs.every((r: any) => r.status === 'done'),
    true
  )
  assert.deepEqual(errors, [])
  console.log('Dia smoke test passed', shots)
} catch (e) {
  await shot('failure')
  console.error(errors, await w.locator('body').innerText())
  throw e
} finally {
  await app.close()
}
