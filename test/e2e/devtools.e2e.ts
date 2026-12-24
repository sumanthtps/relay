/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<h1 id="t">Hello inspector</h1>') }).listen(0)
const port = (srv.address() as any).port
const data = mkdtempSync(join(tmpdir(), 'relay-dt-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
db.close()
const app = await electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'] }), env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') } })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
await win.waitForTimeout(2000)
await win.getByRole('button', { name: /^New/ }).first().click()
// The first message turns Home into a chat, with its side pane.
await win.locator('#composer').fill('hello')
await win.locator('#composer').press('Enter')
await win.locator('.home').waitFor({ state: 'detached' })
await win.getByRole('button', { name: /browser/i }).first().click()
await win.getByLabel('Web address').fill(`http://127.0.0.1:${port}/`)
await win.getByLabel('Web address').press('Enter')
await win.waitForTimeout(1500)
const opened = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().startsWith('http://127.0.0.1') && w.isDevToolsOpened()))
await win.getByRole('button', { name: 'More browser actions' }).click()
await win.getByRole('button', { name: 'Developer tools' }).click()
await win.waitForTimeout(1500)
console.log('devtools via button:', await opened())
await win.getByRole('button', { name: 'More browser actions' }).click()
await win.getByRole('button', { name: 'Developer tools' }).click()
await win.waitForTimeout(800)
console.log('closed again:', !(await opened()))
const inspected = await app.evaluate(({ webContents }) => { const w = webContents.getAllWebContents().find((x) => x.getURL().startsWith('http://127.0.0.1'))!; w.inspectElement(20, 20); return true })
await win.waitForTimeout(1500)
console.log('inspect element opens devtools:', inspected && (await opened()))
await app.close()
srv.close()
