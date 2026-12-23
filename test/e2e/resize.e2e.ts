/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-resize-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-resize-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const launch = () => electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
let app = await launch()
let win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
await win.getByRole('button', { name: /^New/ }).first().click()
await win.getByPlaceholder('Ask Thunder a question or start a task…').fill('hello')
await win.getByPlaceholder('Ask Thunder a question or start a task…').press('Enter')
await win.locator('.pane').waitFor({ timeout: 20000 })
const widthOf = (sel: string) => win.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().width))
const drag = async (label: string, dx: number) => {
  const b = (await win.getByRole('separator', { name: label }).boundingBox())!
  await win.mouse.move(b.x + 4, b.y + 300)
  await win.mouse.down()
  await win.mouse.move(b.x + 4 + dx, b.y + 300, { steps: 8 })
  await win.mouse.up()
}
const sb0 = await widthOf('aside')
await drag('Resize sidebar', 90)
const sb1 = await widthOf('aside')
check(sb1 - sb0 > 80, `sidebar drag ${sb0} -> ${sb1}`)
await drag('Resize sidebar', 900)
check((await widthOf('aside')) <= 520, `sidebar max holds (${await widthOf('aside')})`)
await drag('Resize sidebar', -900)
check((await widthOf('aside')) === 260, `sidebar min holds (${await widthOf('aside')})`)
await drag('Resize sidebar', 100)
const p0 = await widthOf('.pane')
await drag('Resize right panel', -150)
const p1 = await widthOf('.pane')
check(p1 - p0 > 140, `right panel drag ${p0} -> ${p1}`)
await win.screenshot({ path: join(shots, 'resized.png') })
const hover = (await win.getByRole('separator', { name: 'Resize right panel' }).boundingBox())!
await win.mouse.move(hover.x + 4, hover.y + 200)
await win.waitForTimeout(300)
await win.screenshot({ path: join(shots, 'resize-hover.png') })
const sbKept = await widthOf('aside')
await app.close()
app = await launch()
win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
await win.locator('.pane').waitFor({ timeout: 20000 })
check((await widthOf('aside')) === sbKept && (await widthOf('.pane')) === p1, `widths remembered after relaunch (${await widthOf('aside')}, ${await widthOf('.pane')})`)
await win.getByRole('separator', { name: 'Resize right panel' }).dblclick()
check((await widthOf('.pane')) === 380, `double-click resets right panel (${await widthOf('.pane')})`)
await win.getByRole('separator', { name: 'Resize sidebar' }).dblclick()
check((await widthOf('aside')) === 280, `double-click resets sidebar (${await widthOf('aside')})`)
await win.setViewportSize({ width: 900, height: 800 })
await win.waitForTimeout(500)
const overflow = await win.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
check(!overflow, 'no horizontal overflow at 900 px')
await win.screenshot({ path: join(shots, 'narrow.png') })
await app.close()
console.log(process.exitCode ? 'resize e2e FAILED' : 'resize e2e passed')
