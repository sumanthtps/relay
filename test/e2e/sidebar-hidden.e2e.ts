// With the sidebar hidden, nothing on any page lies under the window's own buttons, and Thunder's keep clear of the Mac's.
import { _electron as electron } from 'playwright'
import { join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { RelayDb } from '../../src/core/db'
const data = mkdtempSync(join(tmpdir(), 'hidden-')), shots = process.env.SHOTS ?? join(data, 'shots'); mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const work = join(data, 'work'); mkdirSync(work); const project = db.addProject(work, 'Shop')
for (const projectId of [project.id, null]) { const s = db.createSession({ title: 'A chat', projectId, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as any); db.addMessage({ sessionId: s.id, role: 'user', content: 'Hello', meta: {} }) }
db.close()
const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, PATH: '/usr/bin:/bin', FAKE_DIA: '1', HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'profile') } })
const w = await app.firstWindow(); w.setDefaultTimeout(12000)
await app.evaluate(({ BrowserWindow }) => { for (const x of BrowserWindow.getAllWindows()) x.setPosition(-6000, 60) })
await w.locator('.sb').waitFor()
let bad = 0
// Anything a person can press or read must not lie under the window's own buttons.
const clash = () => w.evaluate(() => { const a = document.querySelector('.titlenav')!.getBoundingClientRect(); return [...document.querySelectorAll('main :is(button,input,h1,h2,h3,p,span,a)')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.height && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top && (e.matches('button,input,a') || (e as HTMLElement).innerText?.trim()) && getComputedStyle(e).visibility !== 'hidden' }).map((e) => (e as HTMLElement).innerText.slice(0, 40) || e.getAttribute('aria-label')) })
for (const theme of ['light', 'dark']) {
  await w.evaluate((t) => (window as any).relay.call('saveSettings', { theme: t }), theme)
  for (const width of [1360, 940]) {
    await w.setViewportSize({ width, height: 860 })
    const see = async (n: string) => { await w.waitForTimeout(700); const c = await clash(); const x = (await w.locator('.titlenav').boundingBox())!.x; if (x < 84) c.push(`starts at ${x}`); if (c.length) bad++; console.log(c.length ? 'CLASH' : 'ok', theme, width, n, c.join(' | ')); await w.screenshot({ path: join(shots, `${theme}-${width}-${n}.png`) }) }
    await w.getByRole('button', { name: /^New chat/ }).first().click(); await w.waitForTimeout(500); await w.keyboard.press('Meta+b'); await see('home')
    for (const [k, n] of [['1', 'dia'], ['2', 'day'], ['3', 'projects'], ['4', 'review'], ['5', 'taxila']]) { await w.keyboard.press('Meta+' + k); await see(n) }
    await w.keyboard.press('Meta+3'); const r = w.locator('.river-row').first(); await r.click(); await see('project')
    await w.keyboard.press('Meta+b'); await w.locator('.sb').getByText('A chat', { exact: true }).last().click(); await w.locator('#composer').waitFor(); await w.keyboard.press('Meta+b'); await see('chat')
    await w.keyboard.press('Meta+b'); await w.locator('.sb').waitFor()
  }
}
await app.close(); process.exit(bad ? 1 : 0)
