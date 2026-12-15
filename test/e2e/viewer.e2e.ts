/// <reference lib="dom" />
import { _electron as electron, type Frame } from 'playwright'
import { mkdtempSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-viewer-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-viewer-'))
const files = join(data, 'files')
mkdirSync(files)
for (const f of readdirSync('test/fixtures/viewer')) copyFileSync(join('test/fixtures/viewer', f), join(files, f))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: (process.env.THEME as 'light' | 'dark') ?? 'light' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['.'], env })
const win = await app.firstWindow()
const errors: string[] = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.setViewportSize({ width: 1440, height: 900 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }

const extra = (process.env.EXTRA ?? '').split('|').filter(Boolean).map((src, i) => { const n = `real-${i}${src.slice(src.lastIndexOf('.'))}`; copyFileSync(src, join(files, n)); return n })
const order = ['sample.pdf', 'chart.png', 'sample.svg', 'sample.md', 'sample.csv', 'sample.tsv', 'sample.xlsx', 'sample.docx', 'sample.pptx', 'sample.ts', 'sample.mp4', 'sample.mp3', 'sample.zip', ...extra]
await win.getByRole('button', { name: /^New/ }).first().click()
await win.getByRole('radio', { name: 'Direct' }).click()
const box = win.getByPlaceholder('Ask Relay a question or start a task…')
await box.fill('FILES: ' + order.map((f) => join(files, f)).join(' '))
await box.press('Enter')
await win.locator('.pathchip').nth(order.length - 1).waitFor({ timeout: 30000 })

const dialog = win.getByRole('dialog')
const frameFor = async (): Promise<Frame | null> => {
  const h = await dialog.locator('iframe').elementHandle().catch(() => null)
  return h ? h.contentFrame() : null
}
const checks: Record<string, () => Promise<string>> = {
  'sample.pdf': async () => {
    await win.waitForTimeout(2500)
    const f = await frameFor()
    const ok = await f?.evaluate(() => document.contentType === 'application/pdf').catch(() => false)
    return ok ? 'pdf viewer loaded' : `FAIL pdf viewer not found (${f?.url()})`
  },
  'chart.png': async () => ((await dialog.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)) > 0 ? 'image decoded' : 'FAIL image'),
  'sample.svg': async () => ((await dialog.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)) > 0 ? 'svg decoded' : 'FAIL svg'),
  'sample.md': async () => {
    const h1 = await dialog.locator('h1').count()
    await dialog.getByRole('radio', { name: 'Source' }).click()
    const src = await dialog.locator('pre').textContent()
    await win.screenshot({ path: join(shots, 'sample.md-source.png') })
    await dialog.getByRole('radio', { name: 'Preview' }).click()
    return h1 && src?.includes('# Viewer test') ? 'rendered + source toggle' : 'FAIL markdown'
  },
  'sample.csv': async () => {
    const cells = await dialog.locator('tbody tr').first().locator('td').allTextContents()
    const r3 = await dialog.locator('tbody tr').nth(2).locator('td').allTextContents()
    return cells[4] === 'Leads the "core" team' && r3[4]?.includes('Two') ? `table ${await dialog.locator('tbody tr').count()} rows` : `FAIL csv ${JSON.stringify(cells)}`
  },
  'sample.tsv': async () => ((await dialog.locator('thead th').allTextContents()).includes('speed') ? 'tsv table' : 'FAIL tsv'),
  'sample.xlsx': async () => {
    const f = await frameFor()
    await win.waitForTimeout(1500)
    const sheet = f?.childFrames()[0]
    const t = (await sheet?.locator('body').innerText().catch(() => '')) ?? ''
    await f?.getByText('Team').click()
    await win.waitForTimeout(800)
    const t2 = (await f?.childFrames()[0]?.locator('body').innerText().catch(() => '')) ?? ''
    await win.screenshot({ path: join(shots, 'sample.xlsx-team.png') })
    await f?.getByText('Revenue').click()
    await win.waitForTimeout(600)
    return t.includes('Month') && t.includes('1685') && t2.includes('Designer') ? 'workbook rendered, sheet tabs switch' : `FAIL xlsx ${JSON.stringify([t.slice(0, 60), t2.slice(0, 60)])}`
  },
  'sample.docx': async () => {
    const f = await frameFor()
    await win.waitForTimeout(1000)
    const t = (await f?.locator('body').innerText().catch(() => '')) ?? ''
    return t.includes('Relay design notes') && t.includes('stream-json') ? 'document rendered' : `FAIL docx ${t.slice(0, 80)}`
  },
  'sample.pptx': async () => {
    const f = await frameFor()
    await win.waitForTimeout(1000)
    const t = (await f?.locator('body').innerText().catch(() => '')) ?? ''
    const slides = (await f?.locator('div.slide').count().catch(() => 0)) ?? 0
    return t.includes('How it works') ? `slides rendered (${slides})` : `FAIL pptx ${t.slice(0, 80)}`
  },
  'sample.ts': async () => ((await dialog.locator('pre .hljs-keyword').count()) > 0 ? 'code highlighted' : 'FAIL code'),
  'sample.mp4': async () => {
    const v = dialog.locator('video')
    await v.evaluate((el: HTMLVideoElement) => new Promise((r) => (el.readyState >= 1 ? r(0) : el.addEventListener('loadedmetadata', r, { once: true }))))
    const d = await v.evaluate((el: HTMLVideoElement) => { el.currentTime = 2; return el.duration })
    await win.waitForTimeout(800)
    return d > 3 ? `video ${d.toFixed(1)}s, seek ok` : 'FAIL video'
  },
  'sample.mp3': async () => {
    const a = dialog.locator('audio')
    const d = await a.evaluate((el: HTMLAudioElement) => new Promise<number>((r) => (el.readyState >= 1 ? r(el.duration) : el.addEventListener('loadedmetadata', () => r(el.duration), { once: true }))))
    return d > 4 ? `audio ${d.toFixed(1)}s` : 'FAIL audio'
  },
  'sample.zip': async () => ((await dialog.getByRole('button', { name: 'Open in default app' }).count()) > 1 ? 'fallback shown' : 'FAIL fallback')
}

for (const [i, f] of order.entries()) {
  await win.locator('.pathchip').nth(i).click()
  await dialog.waitFor()
  await dialog.getByText(/Loading|Rendering/).waitFor({ state: 'detached', timeout: 60000 })
  await win.waitForTimeout(900)
  const r = await Promise.race([(checks[f] ?? (async () => { await win.waitForTimeout(2500); return 'opened' }))(), new Promise<string>((res) => setTimeout(() => res('FAIL timeout'), 20000))])
  await win.screenshot({ path: join(shots, `${f}.png`) })
  if (r.startsWith('FAIL')) fail(`${f}: ${r}`)
  else console.log('ok', f, '-', r)
  await win.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
}
const real = errors.filter((e) => !/Autofill|DevTools/.test(e))
if (real.length) fail('console errors: ' + real.join(' | '))
await app.close()
console.log(process.exitCode ? 'viewer e2e FAILED' : 'viewer e2e passed', '· shots in', shots)
