/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-dd')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-dd-'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
db.close()
const app = await electron.launch({ args: ['.'], env: { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
await win.waitForTimeout(2000)
await win.getByRole('button', { name: /^New/ }).first().click()
const crop = async (name: string) => {
  await win.waitForTimeout(350)
  const pop = win.locator('.pop').last()
  const bb = await pop.boundingBox()
  if (!bb) { console.log('no pop', name); return }
  await win.screenshot({ path: join(shots, `${name}.png`), clip: { x: Math.max(0, bb.x - 40), y: Math.max(0, bb.y - 40), width: Math.min(1400, bb.width + 80), height: Math.min(860, bb.height + 80) } })
  console.log(name, Math.round(bb.width), 'x', Math.round(bb.height))
  await win.keyboard.press('Escape')
}
await win.getByTitle(/Chat model|Planner and chat model/).first().click(); await crop('model')
await win.getByTitle('Reasoning effort').click(); await crop('effort')
await win.getByTitle(/^Permissions/).click(); await crop('perm')
await win.getByRole('button', { name: 'Settings', exact: true }).click()
const dlg = win.getByRole('dialog', { name: 'Settings' })
await dlg.getByRole('button', { name: /Response font/ }).click(); await crop('response-font')
await dlg.getByRole('button', { name: /Zoom/ }).click(); await crop('zoom')
await dlg.getByRole('button', { name: 'Orchestrator', exact: true }).click()
await dlg.getByRole('button', { name: /Default model/ }).click(); await crop('default-model')
await app.close()
