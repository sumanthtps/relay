/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-conn-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-conn-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: (process.env.THEME as 'light' | 'dark') ?? 'dark' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
await win.getByRole('button', { name: /^New/ }).first().click()
await win.locator('.erow', { hasText: 'Connectors' }).click()
await win.locator('.conn-row').first().waitFor({ timeout: 90000 })
await win.locator('.conn-checking').waitFor({ state: 'detached', timeout: 90000 }).catch(() => {})
const rows = await win.locator('.conn-row').allInnerTexts()
console.log(rows.map((r) => r.replace(/\s+/g, ' ')).join('\n'))
check(rows.some((r) => r.includes('Google Drive') && r.includes('Connected')), 'Google Drive shows connected through the Claude account')
await win.screenshot({ path: join(shots, 'connectors-before.png') })
if (process.env.CONNECT_CHROME) {
  const chrome = win.locator('.conn-row', { hasText: 'Chrome' })
  if ((await chrome.getByRole('button', { name: 'Connect' }).count()) > 0) {
    await chrome.getByRole('button', { name: 'Connect' }).click()
    await chrome.getByText('Connected').waitFor({ timeout: 180000 }).then(() => check(true, 'Chrome connects end to end'), () => fail('Chrome connect'))
  } else check((await chrome.innerText()).includes('Connected'), 'Chrome already connected')
  console.log('chrome row:', (await chrome.innerText()).replace(/\s+/g, ' '))
  await win.screenshot({ path: join(shots, 'connectors-after.png') })
}
await app.close()
console.log(process.exitCode ? 'connectors e2e FAILED' : 'connectors e2e passed')
