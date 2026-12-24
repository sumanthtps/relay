/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-skills-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-skills-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
await win.getByRole('button', { name: /^New/ }).first().click()
const box = win.getByRole('textbox', { name: 'Message', exact: true })
await box.click()
const t0 = Date.now()
await box.fill('/')
await win.locator('.slash-pop button').first().waitFor({ timeout: 90000 })
const items = await win.locator('.slash-pop button').allInnerTexts()
console.log(`menu after ${Date.now() - t0} ms: ${items.length} items, e.g. ${items.slice(0, 5).map((x) => x.split('\n')[0]).join(', ')}`)
await box.fill('/commit')
await win.waitForTimeout(300)
console.log('filter /commit:', (await win.locator('.slash-pop .slash-name').allInnerTexts()).slice(0, 5).join(', '))
await box.fill('$')
await win.waitForTimeout(300)
const codex = await win.locator('.slash-pop .slash-name').allInnerTexts()
check(codex.some((x) => x.startsWith('$')), `Codex skills listed with $ (${codex.slice(0, 4).join(', ')})`)
await box.fill('/')
await win.waitForTimeout(200)
await win.screenshot({ path: join(shots, 'slash-menu.png') })
await box.press('Escape')
await box.fill('')
if (process.env.ROUTE) {
  await win.getByTitle('Chat model').or(win.getByTitle('Planner and chat model')).first().click()
  await win.getByRole('menuitemradio', { name: /Luna/ }).first().click()
  await homeMode(win, 'off')
  await box.fill('/context')
  await box.press('Escape')
  await box.press('Enter')
  const note = win.getByText(/is a Claude Code (command|skill)\. Running it on/)
  await note.waitFor({ timeout: 30000 }).then(() => check(true, 'a Claude command from a Codex chat switches engine for that run'), () => fail('no engine switch note'))
  await win.locator('.assistant-reply').last().locator('.md').waitFor({ timeout: 120000 })
  const reply = await win.locator('.assistant-reply').last().innerText()
  console.log('reply:', reply.replace(/\s+/g, ' ').slice(0, 200))
  await win.screenshot({ path: join(shots, 'route.png') })
}
await win.keyboard.press('Meta+,')
await win.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Connectors', exact: true }).click()
await win.getByRole('tab', { name: 'Skills', exact: true }).click()
await win.locator('.cn-h').first().waitFor({ timeout: 60000 })
const groups = await win.locator('.cn-h').allInnerTexts()
check(groups.some((g) => g.startsWith('Skills')) && await win.locator('.cn-built').count() === 1, `Connectors page groups (${groups.join(' | ')})`)
await win.screenshot({ path: join(shots, 'connectors-page.png') })
await app.close()
console.log(process.exitCode ? 'skills e2e FAILED' : 'skills e2e passed')
