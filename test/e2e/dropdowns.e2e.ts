/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-dd')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-dd-'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
db.addProject(dataDir, 'Ollama project')
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: dataDir, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } })
const win = await app.firstWindow()
win.setDefaultTimeout(10000)
await win.setViewportSize({ width: 1440, height: 900 })
await app.evaluate(() => {
  const request = globalThis.fetch
  globalThis.fetch = async (input, options) => {
    if (input === 'http://127.0.0.1:11434/api/tags') return Response.json({ models: [{ name: 'test-model:3b', size: 100 }] })
    if (input === 'http://127.0.0.1:11434/api/chat') {
      const { messages } = JSON.parse(String(options?.body))
      return new Response(JSON.stringify({ message: { content: `Ollama reply to ${messages.at(-1).content}` }, done: true }))
    }
    return request(input, options)
  }
})
const crop = async (name: string) => {
  const pop = win.locator('.pop:popover-open')
  await pop.waitFor()
  const bb = (await pop.boundingBox())!
  assert.ok(bb.x >= 0 && bb.x + bb.width <= 1440, `${name} stays inside the window`)
  await pop.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' })
  console.log(name, Math.round(bb.width), 'x', Math.round(bb.height))
  await win.keyboard.press('Escape')
}
try {
  const sidebar = win.getByRole('complementary', { name: 'Navigation and chats' })
  const box = win.getByRole('textbox', { name: 'Message', exact: true })
  assert.equal(await sidebar.getByRole('button', { name: 'Local models', exact: true }).count(), 0)
  await sidebar.getByRole('button', { name: /^New chat/ }).click()
  const modelPicker = win.getByTitle(/Chat model|Planner and chat model/).first()
  await modelPicker.click(); await crop('model')
  await win.keyboard.press('Escape')
  await win.getByRole('button', { name: 'Add images' }).click(); await win.getByRole('menuitem', { name: /^Permissions:/ }).click(); await crop('permissions')
  await win.keyboard.press('Escape')
  await homeMode(win, 'auto')
  await box.fill('What is a closure?')
  await box.press('Enter')
  await win.getByText(/echo\[.*What is a closure\?/).first().waitFor()
  assert.equal(await win.getByText(/Ollama reply to What is a closure/).count(), 0, 'Auto mode keeps the picked model')

  await sidebar.getByRole('button', { name: 'Ollama project', exact: true }).click()
  await win.getByTitle('Coordinator model').click()
  await win.getByRole('menuitemradio', { name: /test-model:3b/ }).click()
  await box.fill('Explain recursion')
  await box.press('Enter')
  await win.getByText('Ollama reply to Explain recursion', { exact: true }).waitFor()

  await win.keyboard.press('Meta+,')
  const dlg = win.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('button', { name: 'You', exact: true }).click()
  await dlg.getByRole('button', { name: /My work/ }).click()
  const work = win.getByRole('listbox', { name: 'My work' })
  const option = work.getByRole('option', { name: 'Design' })
  await option.waitFor()
  const row = (await option.boundingBox())!
  const list = (await work.boundingBox())!
  assert.ok(row.width >= list.width - 1, 'The highlight fills the dropdown row')
  assert.ok(row.height <= 27, 'The dropdown rows stay compact')
  await crop('work')
  await dlg.getByRole('button', { name: 'Models', exact: true }).click()
  await dlg.getByRole('button', { name: /Starts with/ }).click()
  await win.getByRole('option', { name: /test-model:3b/ }).waitFor()
  await crop('default-model')
  await dlg.getByRole('button', { name: 'Local models', exact: true }).click()
  await dlg.getByText('test-model:3b').first().waitFor()
  assert.equal(await dlg.locator('textarea').count(), 0, 'Local Models lists models and has no chat of its own')
  await dlg.getByRole('button', { name: 'Close settings', exact: true }).click()
  await sidebar.getByRole('button', { name: 'Taxila', exact: true }).click()
  await win.getByRole('tab', { name: 'Artifacts', exact: true }).click()
  await win.getByRole('button', { name: /^Spaces:/ }).click(); await crop('spaces')
  await win.getByRole('button', { name: /^Sort:/ }).click(); await crop('sort')
} finally {
  await app.close()
}
