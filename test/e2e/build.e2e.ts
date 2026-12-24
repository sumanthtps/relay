import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'relay-waves-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, autoApprove: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.addProject(home, 'wave-project')
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const w = await app.firstWindow()
w.setDefaultTimeout(6500)
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const card = w.locator('.build-card')
const click = (name: string) => card.getByRole('button', { name, exact: true }).click()
try {
  await w.setViewportSize({ width: 1320, height: 870 })
  await w.locator('aside').getByText('wave-project').first().click()
  await w.getByRole('button', { name: 'Open full chat' }).click()
  await w.getByRole('radio', { name: 'On' }).click()
  const box = w.getByPlaceholder('Ask or start a task in wave-project…')
  await box.fill('WAVE_TEST')
  await box.press('Enter')
  await click('Fix the code')
  await click('Edit spec')
  await card.getByLabel('Acceptance criteria').fill('Handles an empty array')
  await click('Save spec')
  await card.getByText('Done when Handles an empty array').waitFor()
  await click('Test first')
  await click('Add evaluator')
  await card.getByText('Wave 4', { exact: true }).waitFor()
  await card.getByText('Review between waves').click()
  await click('Run wave 1')
  await card.getByLabel('Reviewer note').fill('Check the empty case')
  await w.screenshot({ path: join(home, 'review.png') })
  for (const number of [2, 3, 4]) await click('Run wave ' + number)
  await card.getByText('Done', { exact: true }).waitFor()
  assert.equal(await card.locator('code').filter({ hasText: 'npm test' }).count(), 2)
  assert.equal(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
  await w.screenshot({ path: join(home, 'done.png') })
  await w.getByTitle('New chat ⌘N').click()
  await homeMode(w, 'on')
  const chat = w.getByRole('textbox', { name: 'Message', exact: true })
  await chat.fill('WAVE_TEST')
  await chat.press('Enter')
  await click('Fix the code')
  await click('Edit spec')
  await card.getByLabel('Goal', { exact: true }).fill('conflicting requirement')
  await click('Run')
  await w.getByText('Save or discard the open spec before running this plan.').waitFor()
  await click('Save spec')
  await click('Run')
  await card.getByText('Specification needs review').waitFor()
  await click('Review retry')
  await click('Fix the code')
  await click('Edit spec')
  await card.getByLabel('Goal', { exact: true }).fill('Return an array')
  await click('Save spec')
  await click('Run')
  await card.getByText('Done', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Build checks passed', home)
} catch (e) {
  await w.screenshot({ path: join(home, 'failure.png') })
  console.error(errors, home)
  throw e
} finally {
  await app.close()
}
