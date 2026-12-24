/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { mkdtempSync, mkdirSync, copyFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-attach-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-attach-'))
if (!process.env.RELAY_REAL_CLIPBOARD) {
  console.error('This test replaces what is on the clipboard. Run it with RELAY_REAL_CLIPBOARD=1 when nobody is using this Mac.')
  process.exit(2)
}
const files = join(data, 'files')
mkdirSync(files)
for (const f of ['chart.png', 'sample.pdf', 'sample.csv']) copyFileSync(join('test/fixtures/viewer', f), join(files, f))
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
const box = win.getByRole('textbox', { name: 'Message', exact: true })
await box.click()
execFileSync('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); const pb = $.NSPasteboard.generalPasteboard; pb.clearContents; pb.writeObjects($([$.NSImage.alloc.initWithContentsOfFile(${JSON.stringify(join(files, 'chart.png'))})]));`])
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.paste())
await win.locator('.attach.img img').first().waitFor({ timeout: 10000 })
check(true, 'pasted screenshot shows a thumbnail')
const jxa = `ObjC.import('AppKit'); const pb = $.NSPasteboard.generalPasteboard; pb.clearContents; pb.writeObjects($(${JSON.stringify([join(realpathSync(files), 'sample.pdf'), join(realpathSync(files), 'sample.csv'), realpathSync(files)])}.map((p) => $.NSURL.fileURLWithPath(p))));`
for (let i = 0; i < 5; i++) {
  execFileSync('osascript', ['-l', 'JavaScript', '-e', jxa])
  if ((await win.evaluate(() => window.relay.call('clipboardFiles'))).length === 3) break
}
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.paste())
for (let i = 0; i < 3 && (await win.locator('.attach.file').count()) < 3; i++) {
  await win.waitForTimeout(1500)
  if ((await win.locator('.attach.file').count()) < 3) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.paste())
}
await win.locator('.attach.file').nth(2).waitFor({ timeout: 10000 })
check((await win.locator('.attachments .attach').count()) === 4, `Finder copy of 2 files and a folder adds chips (${await win.locator('.attachments .attach').count()} attachments)`)
await win.screenshot({ path: join(shots, 'attach-chips.png') })
await win.locator('.attach').nth(2).hover()
await win.getByRole('button', { name: 'Remove sample.csv' }).click()
check((await win.locator('.attachments .attach').count()) === 3, 'x removes an attachment')
await box.fill('CHECK_CONTEXT what is in these?')
await box.press('Enter')
await win.locator('.sent-img').first().waitFor({ timeout: 20000 })
const reply = await win.locator('.md').last().innerText({ timeout: 20000 })
check(/"images":1/.test(reply) && reply.includes('sample.pdf') && reply.includes('Attached files'), `model got 1 image and the file paths (${reply.replace(/\n/g, ' ').slice(-200)})`)
await win.screenshot({ path: join(shots, 'attach-sent.png') })
await app.close()
console.log(process.exitCode ? 'attach e2e FAILED' : 'attach e2e passed')
