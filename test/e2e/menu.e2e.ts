/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'relay-menu-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
const menu = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => ({ label: i.label, items: i.submenu?.items.filter((x) => x.type !== 'separator').map((x) => `${x.label}${x.enabled ? '' : ' (off)'}`) })))
const click = (top: string, label: string) => app.evaluate(({ Menu, BrowserWindow }, a) => { const it = Menu.getApplicationMenu()!.items.find((i) => i.label === a[0])!.submenu!.items.find((x) => x.label === a[1])!; it.click(undefined, BrowserWindow.getAllWindows()[0], undefined as any) }, [top, label])
await win.getByRole('button', { name: /^New/ }).first().waitFor({ timeout: 20000 })
const m1 = await menu()
console.log(m1.map((m) => `${m.label}: ${m.items?.join(', ')}`).join('\n'))
check(['Thunder', 'File', 'Edit', 'View', 'Go', 'Window', 'Help'].every((l) => m1.some((x) => x.label === l)), 'menus: Thunder, File, Edit, View, Go, Window, Help')
check(m1.find((x) => x.label === 'File')!.items!.includes('New Side Chat (off)'), 'New Side Chat is off with no session')
await click('File', 'New Session')
await win.getByRole('textbox', { name: 'Message', exact: true }).waitFor({ timeout: 10000 })
check((await menu()).find((x) => x.label === 'File')!.items!.includes('New Side Chat (off)'), 'New Side Chat stays off on Home')
await win.getByRole('textbox', { name: 'Message', exact: true }).fill('hello')
await win.getByRole('textbox', { name: 'Message', exact: true }).press('Enter')
await win.locator('.home').waitFor({ state: 'detached' })
await win.waitForTimeout(600)
check((await menu()).find((x) => x.label === 'File')!.items!.includes('New Side Chat'), 'New Side Chat turns on with a session')
const before = await win.locator('aside').first().isVisible()
await click('View', 'Toggle Sidebar')
await win.waitForTimeout(300)
check(before && (await win.getByRole('complementary', { name: 'Navigation and chats' }).count()) === 0, 'View > Toggle Sidebar hides the sidebar')
await click('View', 'Toggle Sidebar')
check((await win.locator('text=Open folder…').count()) === 0, 'Open folder removed from the sidebar')
await app.close()
console.log(process.exitCode ? 'menu e2e FAILED' : 'menu e2e passed')
