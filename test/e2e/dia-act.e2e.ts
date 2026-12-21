import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

if (process.env.DIA_ACT_TEST !== '1') throw new Error('Set DIA_ACT_TEST=1: this test clicks on your screen and uses provider usage.')
const dataDir = mkdtempSync(join(tmpdir(), 'relay-act-'))
const env = { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['.'], env })
const w = await app.firstWindow()
await w.setViewportSize({ width: 1300, height: 860 })
const title = 'Dia click target ' + Date.now()
await app.evaluate(async ({ BrowserWindow }, title) => {
  const t = new BrowserWindow({ width: 520, height: 360, x: 120, y: 160, title, show: true, webPreferences: { sandbox: true } })
  await t.loadURL('data:text/html,' + encodeURIComponent(`<title>${title}</title><body style="font:20px system-ui;display:grid;place-items:center;height:90vh;background:#fff"><div><button id="b" style="font-size:28px;padding:18px 34px" onclick="this.dataset.n=(+this.dataset.n||0)+1;document.getElementById('c').textContent=this.dataset.n">Press me</button><p>Clicks: <span id="c">0</span></p><input id="i" placeholder="Type here" style="font-size:20px"></div></body>`))
}, title)
const clicks = () => app.evaluate(async ({ BrowserWindow }, title) => {
  const t = BrowserWindow.getAllWindows().find((x) => x.getTitle() === title)
  return t ? Number(await t.webContents.executeJavaScript("document.getElementById('c').textContent")) : -1
}, title)
const access = await w.evaluate(async () => ({ screen: await (window as any).relay.call('diaScreenAccess'), ax: await (window as any).relay.call('diaAccessibility') }))
console.log('permissions', access)
assert.equal(access.screen, 'granted', 'Screen Recording is off for Thunder')
assert.equal(access.ax, true, 'Accessibility is off for Thunder')
await w.getByRole('button', { name: 'Dia', exact: true }).first().click()
await w.getByRole('button', { name: 'Review actions', exact: true }).click()
await w.getByRole('button', { name: 'Options' }).first().click()
await w.getByLabel('Vision model').selectOption(process.env.DIA_MODEL ?? 'sonnet')
await w.getByRole('button', { name: 'Options' }).first().click()
await w.getByRole('button', { name: 'Options' }).first().click()
  await w.getByLabel('Share', {exact:true}).selectOption('window')
await w.getByRole('radio', { name: title }).click()
await w.getByRole('textbox', { name: 'Ask Dia' }).fill('Click the Press me button once, then stop.')
await w.getByRole('button', { name: /Share/ }).last().click()
const review = w.getByRole('button', { name:'Apply this action', exact:true })
await review.waitFor({timeout:120_000})
assert.equal(await clicks(), 0, 'Dia clicked before approval')
await review.click()
const t0 = Date.now()
while (Date.now() - t0 < 120000 && (await clicks()) < 1) await w.waitForTimeout(1000)
const n = await clicks()
await w.screenshot({ path: join(process.env.SHOTS ?? tmpdir(), 'dia-act.png') })
console.log('clicks on target', n)
assert.equal(n, 1, 'Dia must apply the approved click exactly once')
console.log('dia act passed')
await app.close()
