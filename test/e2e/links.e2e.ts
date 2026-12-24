/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-link-shots')
mkdirSync(shots, { recursive: true })
const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<h1>Linked page</h1>') }).listen(0)
const port = (srv.address() as any).port
const data = mkdtempSync(join(tmpdir(), 'relay-links-'))
const files = join(data, 'files')
mkdirSync(files)
for (const f of readdirSync('test/fixtures/viewer')) copyFileSync(join('test/fixtures/viewer', f), join(files, f))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
await win.getByRole('button', { name: /^New/ }).first().click()
await homeMode(win, 'off')
const box = win.getByRole('textbox', { name: 'Message', exact: true })
const targets = [`http://127.0.0.1:${port}/page`, join(files, 'sample.md'), `file://${join(files, 'sample.pdf')}`, `~/files/sample.tsv`, `file://${encodeURI(join(files, 'sample.csv'))}#L3`]
await box.fill('LINKS: ' + targets.join(' '))
await box.press('Enter')
const link = (i: number) => win.locator('.md a', { hasText: `link ${i}` }).last()
await link(5).waitFor({ timeout: 30000 })
await win.screenshot({ path: join(shots, 'links.png') })
console.log('hover title:', (await link(1).getAttribute('title'))?.split('\n')[0])
await link(1).click()
await win.waitForTimeout(2500)
const web = await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().includes('/page')))
web ? console.log('ok web link opened in Thunder browser') : fail('web link')
await win.screenshot({ path: join(shots, 'links-web.png') })
const dialog = win.getByRole('dialog')
for (const [i, name] of [[2, 'sample.md'], [3, 'sample.pdf'], [4, 'sample.tsv'], [5, 'sample.csv']] as const) {
  await link(i).click()
  const ok = await dialog.getByText(name, { exact: true }).first().waitFor({ timeout: 15000 }).then(() => true, () => false)
  ok ? console.log('ok', `link ${i} opened`, name) : fail(`link ${i} -> ${name}`)
  if (name === 'sample.md') {
    await dialog.locator('.md a', { hasText: 'the table' }).click()
    const rel = await dialog.getByText('sample.csv', { exact: true }).first().waitFor({ timeout: 15000 }).then(() => true, () => false)
    rel ? console.log('ok relative link inside Markdown opened sample.csv') : fail('relative md link')
    await win.screenshot({ path: join(shots, 'links-relative.png') })
  }
  await win.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' }).catch(() => win.getByRole('button', { name: 'Close' }).click())
}
await app.close()
srv.close()
console.log(process.exitCode ? 'links e2e FAILED' : 'links e2e passed')
