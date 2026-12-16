/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-logs-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-logs-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: (process.env.THEME as 'light' | 'dark') ?? 'light' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
await win.getByRole('button', { name: /^New/ }).first().click()
await win.getByRole('radio', { name: 'Direct' }).click()
const box = win.getByPlaceholder('Ask Thunder a question or start a task…')
await box.fill('ACTIVITY_TEST check the dashboard')
await box.press('Enter')
await win.getByText('The dashboard builds successfully.').waitFor({ timeout: 30000 })
await win.getByTitle('Permission mode').or(win.getByRole('button', { name: /Auto-run/ })).first().click().catch(() => {})
await win.getByRole('menuitemradio', { name: /^Ask/ }).click().catch(() => {})
await box.fill('USE_BASH clean the build')
await box.press('Enter')
await win.getByRole('button', { name: /^Deny/ }).first().click({ timeout: 30000 })
await win.getByText(/approval=deny/).waitFor({ timeout: 30000 })
await win.getByRole('tab', { name: 'Logs' }).click()
await win.locator('.log-group').nth(1).waitFor({ timeout: 10000 })
for(const width of [300,380,546,720]){
  const pane=win.locator('.pane')
  await pane.evaluate((el,w)=>el.style.width=w+'px',width)
  check(await pane.locator('.pane-tabs').evaluate(el=>el.scrollWidth<=el.clientWidth+1), 'Chat tabs fit at '+width)
  if(width===546)await pane.screenshot({path:join(shots,'chat-tabs.png')})
}
const titles = await win.locator('.log-gtitle').allTextContents()
check(titles[0]?.startsWith('USE_BASH') === true && titles[1]?.startsWith('ACTIVITY_TEST') === true, `one group per task, newest first (${titles.join(' | ')})`)
const rows = await win.locator('.log-group').first().locator('.log-row').allInnerTexts()
check(rows.some((r) => r.includes('Asked for your approval')) && rows.some((r) => r.includes('rm -rf build') && r.includes('blocked')), `approval and command logged (${rows.map((r) => r.replace(/\s+/g, ' ')).join(' / ')})`)
await win.locator('.log-head').nth(1).click()
const second = (await win.locator('.log-group').nth(1).locator('.log-row').allInnerTexts()).filter((r) => r.includes('Ran a command'))
check(second.length === 7 && second.some((r) => r.includes('failed')), `7 commands with 1 failure in the first task (${second.length})`)
await win.locator('.log-group').nth(1).locator('.log-row', { hasText: 'npm test' }).first().click()
const more = await win.locator('.log-more').first().innerText()
check(more.includes('Expected an empty chart'), `clicking an entry shows its result and approval (${more.replace(/\s+/g, ' ').slice(0, 160)})`)
await win.screenshot({ path: join(shots, 'logs.png') })
await win.getByRole('radio', { name: 'Problems' }).click()
check((await win.locator('.log-row').count()) === 3, `Problems filter keeps the failure, the blocked command and the denial (${await win.locator('.log-row').count()})`)
await win.screenshot({ path: join(shots, 'logs-problems.png') })
await app.close()
console.log(process.exitCode ? 'logs e2e FAILED' : 'logs e2e passed')
