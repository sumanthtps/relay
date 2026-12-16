/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-settings')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'relay-home-'))
mkdirSync(join(home, '.claude')); mkdirSync(join(home, '.codex'))
const data = mkdtempSync(join(tmpdir(), 'relay-sdata-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
db.close()
const app = await electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['.'] }), env: { ...process.env, HOME: home, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') } })
const win = await app.firstWindow()
const errs: string[] = []
win.on('pageerror', (e) => errs.push('PAGEERROR ' + String(e)))
await win.setViewportSize({ width: 1440, height: 900 })
await win.waitForTimeout(2500)
let fails = 0
const r = async (label: string, fn: () => Promise<void>) => { try { await fn(); console.log('OK  ', label) } catch (e) { fails++; console.log('FAIL', label, (e as Error).message.split('\n')[0]); await win.screenshot({ path: join(shots, `fail-${label.replace(/\W+/g, '-')}.png`) }) } }
const val = (v: string) => win.evaluate((v) => getComputedStyle(document.querySelector('.app')!).getPropertyValue(v), v)
const setting = async (k: string) => { const d = new RelayDb(join(data, 'relay.db')); const v = (d.getSettings() as any)[k]; d.close(); return v }
const shot = async (n: string) => { await win.waitForTimeout(300); await win.screenshot({ path: join(shots, `${n}.png`) }) }
await win.getByRole('button', { name: 'Settings', exact: true }).click()
const dlg = win.getByRole('dialog', { name: 'Settings' })
const nav = (n: string) => dlg.locator('.settings-nav').getByRole('button', { name: n, exact: true }).click()
await dlg.waitFor()
await shot('s-your-relay')
await r('instructions save to both tools', async () => {
  await dlg.getByLabel('Instructions', { exact: true }).fill('Be brief.')
  await dlg.locator('.settings-title').click()
  await win.waitForTimeout(600)
  for (const f of [join(home, '.claude', 'CLAUDE.md'), join(home, '.codex', 'AGENTS.md')]) if (!existsSync(f) || !readFileSync(f, 'utf8').includes('Be brief.')) throw new Error('not written ' + f)
})
for (const [label, key] of [['Search and reference chats', 'memorySearch'], ['Generate memory from chats', 'memoryGenerate'], ['Include sensitive topics in memory', 'memorySensitive']] as const) {
  await r(`toggle ${label}`, async () => { const before = await setting(key); await dlg.getByLabel(label).click({ force: true }); await win.waitForTimeout(400); if ((await setting(key)) === before) throw new Error('not saved') })
}
await r('memory open add edit delete', async () => {
  await dlg.getByRole('button', { name: 'Open', exact: true }).click()
  const m = win.getByRole('dialog', { name: "Thunder's memory" })
  await m.getByPlaceholder('Add something to remember').fill('Prefers TypeScript')
  await m.getByRole('button', { name: 'Add', exact: true }).click()
  await m.getByText('Prefers TypeScript').waitFor({ timeout: 3000 })
  await shot('s-memory-dialog')
  await m.getByRole('button', { name: 'Edit memory' }).first().click()
  await m.locator('input.inp').nth(1).fill('Prefers TypeScript and Vitest')
  await m.locator('input.inp').nth(1).press('Enter')
  await m.getByText('Prefers TypeScript and Vitest').waitFor({ timeout: 3000 })
  await m.getByRole('button', { name: 'Delete memory' }).first().click()
  await m.getByText('Nothing remembered yet.').waitFor({ timeout: 3000 })
  await m.getByRole('button', { name: 'Close memory' }).click()
})
await r('import paste', async () => {
  await dlg.getByRole('button', { name: 'Import', exact: true }).click()
  const d = win.getByRole('dialog', { name: 'Import memory' })
  await shot('s-import-dialog')
  await d.getByPlaceholder('Paste here').fill('- Likes terse replies\n- Uses a MacBook Air')
  await d.getByRole('button', { name: 'Import', exact: true }).click()
  await win.waitForTimeout(500)
  if (!(await dlg.getByText(/2 saved/).count())) throw new Error('count not updated')
})
await r('appearance theme and font', async () => {
  await nav('Appearance'); await shot('s-appearance')
  await dlg.getByRole('button', { name: 'Light', exact: true }).click(); if (!(await win.locator('.app.lt').count())) throw new Error('theme')
  await dlg.getByRole('button', { name: /Interface font/ }).click(); await win.getByRole('option', { name: 'Serif' }).click()
  if (!(await val('--font')).includes('serif')) throw new Error('font')
  await dlg.getByRole('button', { name: 'Dark', exact: true }).click()
  await dlg.getByRole('button', { name: /Interface font/ }).click(); await win.getByRole('option', { name: 'System' }).click()
})
await r('appearance width zoom', async () => {
  await dlg.getByRole('button', { name: 'Wide', exact: true }).click(); if ((await val('--tw')).trim() !== '980px') throw new Error('width')
  await dlg.getByRole('button', { name: /Zoom/ }).click(); await win.getByRole('option', { name: '110%' }).click()
  if ((await win.evaluate(() => (document.body.style as any).zoom)) !== '1.1') throw new Error('zoom')
  await dlg.getByRole('button', { name: /Zoom/ }).click(); await win.getByRole('option', { name: '100%' }).click()
})
await r('permissions start automatically and wait', async () => {
  await nav('Permissions'); await shot('s-permissions')
  const before = await setting('autoApprove'); await dlg.getByLabel('Start plans automatically').click({ force: true }); await win.waitForTimeout(300)
  if ((await setting('autoApprove')) === before) throw new Error('toggle'); await dlg.getByLabel('Start plans automatically').click({ force: true })
  await dlg.getByLabel('Wait before starting').fill('12'); await win.waitForTimeout(300); if ((await setting('autoApproveDelaySec')) !== 12) throw new Error('delay ' + (await setting('autoApproveDelaySec')))
})
await r('orchestrator default model', async () => {
  await nav('Orchestrator'); await shot('s-orchestrator')
  await dlg.getByRole('button', { name: /Default model/ }).click(); await win.getByRole('option', { name: /Opus/ }).first().click(); await win.waitForTimeout(300)
  if ((await setting('defaultModel')) !== 'opus') throw new Error('model')
})
await r('notifications toggles', async () => {
  await nav('Notifications'); await shot('s-notifications')
  const b = await setting('notifyDone'); await dlg.getByLabel('When a task finishes').click({ force: true }); await win.waitForTimeout(300); if ((await setting('notifyDone')) === b) throw new Error('notify')
})
await r('account name', async () => {
  await nav('Account'); await shot('s-account')
  await dlg.getByLabel('Full name').fill('Sumanth T'); await dlg.locator('.settings-title').click(); await win.waitForTimeout(400)
  await win.getByText('Sumanth T').first().waitFor({ timeout: 3000 })
})
await r('other pages render', async () => {
  for (const n of ['Claude Code and Codex', 'Usage', 'Connectors', 'Code', 'Shortcuts']) { await nav(n); await shot(`s-${n.split(' ')[0].toLowerCase()}`) }
})
await r('search', async () => {
  await dlg.getByLabel('Search settings').fill('memory'); await shot('s-search')
  await dlg.getByText('Generate memory from chats').waitFor({ timeout: 2000 })
  await dlg.getByLabel('Search settings').fill('')
})
await r('close and reopen keeps values', async () => {
  await dlg.getByRole('button', { name: 'Close settings' }).click()
  await win.getByRole('button', { name: 'Settings', exact: true }).click(); await nav('Orchestrator')
  await dlg.getByRole('button', { name: /Default model: Opus/ }).waitFor({ timeout: 2000 })
})
console.log('fails', fails, errs.join('\n'))
await app.close()
