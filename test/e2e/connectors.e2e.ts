/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'thunder-connectors-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({
  onboarded: true,
  defaultModel: 'sonnet',
  defaultEngine: 'claude',
  claudePathOverride: resolve('test/fakes/fake-claude.mjs'),
  codexPathOverride: resolve('test/fakes/fake-codex.mjs')
})
db.close()
const app = await electron.launch({
  args: ['.'],
  env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'profile'), FAKE_CONNECTORS: '1' }
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(10000)
  await win.setViewportSize({ width: 1440, height: 900 })
  const settings = win.getByRole('dialog', { name: 'Settings', exact: true })
  const plugins = async () => {
    await win.getByRole('button', { name: 'Settings', exact: true }).click()
    await settings.getByRole('button', { name: 'Plugins', exact: true }).click()
  }
  await plugins()
  const slack = settings.getByRole('article', { name: 'Slack', exact: true })
  await slack.getByRole('img', { name: 'Codex · Connected', exact: true }).waitFor()
  await slack.getByRole('img', { name: 'Claude Code · Connected', exact: true }).waitFor()
  assert.equal(await slack.getByText('Connected', { exact: true }).count(), 0)
  assert.equal(await slack.locator('.plugin-provider-chip img').count(), 1)
  assert.equal(await slack.locator('.plugin-provider-chip svg').count(), 1)
  assert.equal(await settings.getByRole('article', { name: 'Directory app' }).count(), 0)
  assert.equal(await settings.getByRole('button', { name: /^(Add MCP server|Connect|Reconnect|Add to Codex|Remove Slack)$/ }).count(), 0)
  const linear = settings.getByRole('article', { name: 'Linear', exact: true })
  await linear.waitFor()
  await linear.getByRole('img', { name: 'Codex · Not connected', exact: true }).waitFor()
  assert.equal(await linear.getByRole('button', { name: /connector settings/i }).count(), 0)
  await slack.getByRole('button', { name: /Slack connector settings.*Automatic/ }).click()
  const routing = win.getByRole('dialog', { name: 'Slack connector settings', exact: true })
  await routing.getByRole('radio', { name: 'Automatic', exact: true }).focus()
  await win.keyboard.press('ArrowRight')
  assert(await routing.getByRole('radio', { name: 'Claude Code', exact: true }).isChecked())
  await routing.getByRole('radio', { name: 'Codex', exact: true }).check()
  await routing.getByLabel('Model', { exact: true }).selectOption('gpt-6.2-sol')
  await win.screenshot({ path: join(data, 'connector-settings.png'), animations: 'disabled' })
  await routing.getByRole('button', { name: 'Save settings', exact: true }).click()
  await routing.waitFor({ state: 'hidden' })
  await settings.getByRole('button', { name: 'Refresh connectors', exact: true }).click()
  await slack.getByRole('button', { name: /Slack connector settings.*Sol/i }).waitFor()
  await win.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })
  await win.getByRole('button', { name: /^New/ }).first().click()
  await win.getByRole('radio', { name: 'Direct', exact: true }).click()
  const composer = win.locator('#composer')
  await composer.fill('Search in Slack for the launch notes')
  await composer.press('Enter')
  await win.getByText(/codex\[gpt-6\.2-sol\/.*Slack app selected/).waitFor()
  await plugins()
  await slack.getByRole('button', { name: /Slack connector settings.*Sol/i }).click()
  assert(await routing.getByRole('radio', { name: 'Codex', exact: true }).isChecked())
  assert.equal(await routing.getByLabel('Model', { exact: true }).inputValue(), 'gpt-6.2-sol')
  await routing.getByRole('radio', { name: 'Automatic', exact: true }).check()
  await routing.getByRole('button', { name: 'Save settings', exact: true }).click()
  await slack.getByRole('button', { name: /Slack connector settings.*Automatic/ }).waitFor()
  console.log('Connector discovery, provider logos, saved routing, and native Codex app selection passed', data)
} finally {
  await app.close()
}
