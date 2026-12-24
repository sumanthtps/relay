/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-output-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-output-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'light' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
await win.getByRole('button', { name: /^New/ }).first().click()
await homeMode(win, 'off')
const dir = join(data, 'outputs', 'Chats')
const box = win.getByRole('textbox', { name: 'Message', exact: true })
await box.fill('CHECK_CONTEXT where do files go')
await box.press('Enter')
const reply = await win.locator('.md').last().innerText({ timeout: 20000 })
check(reply.includes(`Output folder: ${dir}`), 'Claude Code is told the output folder')
const row = win.locator('.out-row')
await row.waitFor({ timeout: 10000 })
check((await row.innerText()).includes('outputs/Chats'), `default output folder shown (${(await row.innerText()).replace(/\s+/g, ' ')})`)
check(existsSync(dir), 'default folder exists')
writeFileSync(join(dir, 'report.md'), '# Report')
writeFileSync(join(dir, 'another-chat.md'), '# Not from this chat')
await box.fill('FILES: report.md')
await box.press('Enter')
await win.locator('.assistant-reply').nth(1).getByText('Here are the files').waitFor({ timeout: 15000 })
await win.locator('.pane').getByRole('button', { name: 'Logs', exact: true }).click()
await win.getByRole('button', { name: 'Back to the panel' }).click()
await win.locator('.calm-body').getByText('report.md').first().waitFor({ timeout: 10000 }).then(() => check(true, 'new file in output folder shows under Outputs'), () => fail('Outputs list'))
check(await win.getByText('another-chat.md').count() === 0, 'a file from another chat stays out')
await win.screenshot({ path: join(shots, 'output.png') })
await app.close()
console.log(process.exitCode ? 'output e2e FAILED' : 'output e2e passed')
