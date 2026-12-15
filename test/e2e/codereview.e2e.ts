/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-cr-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-cr-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1500, height: 920 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
await win.getByRole('button', { name: /Code review/ }).first().click()
await win.getByLabel('Pull request link').waitFor()
await win.locator('.cr-item').first().waitFor({ timeout: 30000 }).catch(() => {})
check(await win.locator('.cr-side .crs-h', { hasText: 'Reviewers' }).isVisible(), 'right panel shows reviewers')
await win.screenshot({ path: join(shots, 'cr-empty.png') })
if (process.env.NO_RUN) { await app.close(); process.exit(process.exitCode ?? 0) }
const pr = process.env.PR ?? 'https://github.com/sumanthtps/playwright-studio/pull/22'
await win.getByLabel('Pull request link').fill(pr)
await win.getByRole('button', { name: 'Review', exact: true }).click()
await win.locator('.cr-run').first().waitFor({ timeout: 30000 })
await win.screenshot({ path: join(shots, 'cr-running.png') })
const t0 = Date.now()
await win.locator('.cr-publish').waitFor({ timeout: 600000 }).then(() => check(true, `review finished in ${Math.round((Date.now() - t0) / 1000)} s`), async () => fail(`review did not finish: ${await win.locator('.cr-main').innerText()}`))
const runs = await win.locator('.cr-run').allInnerTexts()
console.log('reviewers:', runs.map((r) => r.replace(/\s+/g, ' ')).join(' | '))
const n = await win.locator('.cr-comment').count()
console.log('comments:', n, (await win.locator('.cr-counts').innerText().catch(() => '')).replace(/\s+/g, ' '))
if (n) console.log('first:', (await win.locator('.cr-comment').first().innerText()).replace(/\s+/g, ' ').slice(0, 240))
await win.screenshot({ path: join(shots, 'cr-done.png') })
await app.close()
console.log(process.exitCode ? 'codereview e2e FAILED' : 'codereview e2e passed')
