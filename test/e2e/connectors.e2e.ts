/// <reference lib="dom" />
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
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
  args: ['-r', './test/e2e/helpers/quiet.cjs', '.'],
  env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'profile'), FAKE_CONNECTORS: '1', FAKE_MCP_LOG: join(data, 'mcp.log') }
})
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(10000)
  await win.setViewportSize({ width: 1440, height: 900 })
  const settings = win.getByRole('dialog', { name: 'Settings', exact: true })
  const plugins = async () => {
    await win.getByRole('complementary', { name: 'Navigation and chats' }).waitFor()
    await win.keyboard.press('Meta+,')
    await settings.getByRole('button', { name: 'Connectors', exact: true }).click()
  }
  await plugins()
  const slack = settings.getByRole('article', { name: 'Slack', exact: true })
  await slack.getByRole('img', { name: 'Connected through Codex', exact: true }).waitFor()
  await slack.getByRole('img', { name: 'Connected through Claude Code', exact: true }).waitFor()
  await slack.getByText('Through Claude Code and Codex', { exact: true }).waitFor()
  assert.equal(await slack.locator('.conn-through img').count(), 1)
  assert.equal(await slack.locator('.conn-through svg').count(), 1)
  assert.equal(await settings.getByRole('article', { name: 'Directory app' }).count(), 0)
  const log = () => existsSync(join(data, 'mcp.log')) ? readFileSync(join(data, 'mcp.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
  const logged = async (count: number) => {
    for (let i = 0; i < 100 && log().length < count; i++) await win.waitForTimeout(50)
    assert.equal(log().length, count)
    await settings.getByText('Checking…', { exact: true }).waitFor({ state: 'hidden' })
  }
  assert.equal(await slack.getByRole('button', { name: /^(Connect|Remove)/ }).count(), 0)
  assert.equal(await settings.getByRole('button', { name: 'Connect · Google Drive', exact: true }).count(), 1)
  await settings.getByRole('button', { name: 'Connect · GitHub', exact: true }).click()
  await logged(2)
  assert.deepEqual(log().map((call) => call[0]).sort(), ['claude', 'codex'])
  assert(log().every((call) => call.includes('github')))
  const docs = settings.getByRole('article', { name: 'docs-server', exact: true })
  await docs.getByRole('button', { name: 'Sign in to Claude Code · docs-server', exact: true }).click()
  await logged(3)
  assert.deepEqual(log().at(-1), ['claude', 'mcp', 'login', 'docs-server'])
  win.once('dialog', (dialog) => void dialog.accept())
  await docs.getByRole('button', { name: 'Remove docs-server', exact: true }).click()
  await logged(4)
  assert.deepEqual(log().at(-1), ['claude', 'mcp', 'remove', '--scope', 'user', 'docs-server'])
  await settings.getByRole('button', { name: 'Add MCP server', exact: true }).click()
  await settings.getByLabel('Server name', { exact: true }).fill('team-wiki')
  await settings.getByLabel('MCP URL', { exact: true }).fill('https://wiki.example.org/mcp')
  await settings.getByRole('button', { name: 'Add', exact: true }).click()
  await settings.getByText('Claude Code · added · Codex · added', { exact: true }).waitFor()
  assert(log().some((call) => call[0] === 'codex' && call.join(' ').endsWith('mcp add team-wiki --url https://wiki.example.org/mcp')))
  await win.screenshot({ path: join(data, 'connectors.png'), animations: 'disabled' })
  await settings.getByRole('button', { name: 'Add MCP server', exact: true }).click()
  const linear = settings.getByRole('article', { name: 'Linear', exact: true })
  await linear.waitFor()
  await linear.getByText('Through Claude Code', { exact: true }).waitFor()
  assert.equal(await linear.getByRole('img', { name: 'Connected through Codex' }).count(), 0)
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
} catch (error) {
  await (await app.firstWindow()).screenshot({ path: join(data, 'failed.png') }).catch(() => undefined)
  console.log('Failed', data)
  throw error
} finally {
  await app.close()
}
