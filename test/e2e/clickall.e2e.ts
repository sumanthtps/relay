/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const dataDir = mkdtempSync(join(tmpdir(), 'relay-click-'))
const proj = mkdtempSync(join(tmpdir(), 'relay-click-proj-'))
writeFileSync(join(proj, 'README.md'), '# hi')
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, autoApproveDelaySec: 1 })
db.addProject(proj, 'click-demo')
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: dataDir, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } })
const win = await app.firstWindow()
const errors: string[] = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.setViewportSize({ width: 1440, height: 900 })
await win.waitForTimeout(2500)
await win.getByRole('button', { name: /^New/ }).first().click()
await win.locator('#composer').fill('hello')
await win.locator('#composer').press('Enter')
await win.waitForTimeout(1500)
const SKIP = /record skill|new skill|new command|delete|remove|sign out|sign in|^claude$|^chatgpt$|^photo$|^get, |connect|post to|^run$|deny|allow|always|this chat|enable|open terminal|export|choose|open folder|open project|import|from claude|paste|close pane|stop|send|archive|full access|open in|show in finder|open$|toggle sidebar|^back$|^forward$|toggle dark|toggle workspace|record a chat|use this one/i
let clicked = 0
const dead: string[] = []
async function sweep(where: string, inside = 'body') {
  const buttons = win.locator(inside).locator('button:visible')
  const n = Math.min(await buttons.count(), 80)
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i)
    let name = ''
    try {
      name = ((await b.getAttribute('aria-label', { timeout: 500 })) || (await b.innerText({ timeout: 500 })) || (await b.getAttribute('title', { timeout: 500 })) || '').trim().slice(0, 40)
    } catch {
      continue
    }
    if (!name || SKIP.test(name) || (await b.isDisabled({ timeout: 500 }).catch(() => true))) continue
    const before = await win.content()
    await b.click({ timeout: 1500 }).catch(() => {})
    await win.waitForTimeout(120)
    const after = await win.content()
    clicked++
    if (before === after) dead.push(`${where}: ${name}`)
    // Escape would close Settings itself, so there it only closes what a press opened on top.
    if (inside === 'body' || (await win.locator('dialog[open]').count()) > 1 || (await win.locator('.pop:popover-open').count())) await win.keyboard.press('Escape').catch(() => {})
    await win.waitForTimeout(60)
  }
}
// ONLY=chat, settings or pages runs one part.
const part = (name: string) => !process.env.ONLY || process.env.ONLY === name
if (part('chat')) await sweep('chat')
await win.keyboard.press('Meta+,')
if (part('settings')) for (const t of ['Permissions', 'Dia', 'Models', 'Plans', 'Local models', 'Connectors', 'You', 'Appearance', 'This Mac']) {
  await win.getByRole('dialog', { name: 'Settings' }).locator('.settings-nav').getByRole('button', { name: t, exact: true }).click()
  await sweep(`settings/${t}`, '.settings-body')
  if (!(await win.getByRole('dialog', { name: 'Settings' }).count())) await win.keyboard.press('Meta+,')
}
await win.keyboard.press('Escape')
if (part('pages')) for (const p of ['Projects', 'Taxila', 'Artifacts', 'Code', 'Scheduled']) {
  if (['Artifacts', 'Code', 'Scheduled'].includes(p)) await win.getByRole('button', { name: 'Taxila' }).click()
  await win.getByRole(['Artifacts', 'Code', 'Scheduled'].includes(p) ? 'tab' : 'button', { name: p, exact: true }).first().click()
  await win.waitForTimeout(300)
  await sweep(p)
}
console.log('clicked', clicked)
console.log('NO VISIBLE CHANGE:\n' + dead.join('\n'))
console.log('ERRORS:\n' + errors.join('\n'))
await app.close()
