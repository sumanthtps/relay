/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import { homeMode } from './helpers/home'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-real')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-real-'))
const proj = mkdtempSync(join(tmpdir(), 'relay-real-proj-'))
writeFileSync(join(proj, 'notes.md'), '# Notes\n\nThe secret word is marmalade.\n')
writeFileSync(join(proj, 'calc.js'), 'export function add(a, b) {\n  return a - b\n}\n')
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ onboarded: true, autoApproveDelaySec: 1, defaultModel: 'haiku', defaultEngine: 'claude', defaultEffort: 'low' })
db.addProject(proj, 'real-demo')
db.close()

const log: string[] = []
const note = (m: string) => { log.push(m); console.log(m) }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, env: { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } })
const win: Page = await app.firstWindow()
win.on('pageerror', (e) => note(`PAGEERROR ${e}`))
win.on('console', (m) => { if (m.type() === 'error') note(`CONSOLE ${m.text()}`) })
await win.setViewportSize({ width: 1440, height: 900 })
const shot = async (n: string) => win.screenshot({ path: join(shots, `${n}.png`) })
const step = async (name: string, fn: () => Promise<void>) => {
  const t = Date.now()
  try { await fn(); note(`OK   ${name} (${Math.round((Date.now() - t) / 1000)}s)`) } catch (e) { note(`FAIL ${name}: ${String((e as Error).message).split('\n')[0]}`); await shot(`fail-${name.replace(/\W+/g, '-')}`) }
}

await win.waitForTimeout(4000)
await shot('00-start')
await step('new chat', async () => { await win.getByRole('button', { name: /^New/ }).first().click(); await win.getByRole('textbox', { name: 'Message', exact: true }).waitFor({ timeout: 10000 }) })
const box = () => win.locator('#composer')
await step('claude direct reply', async () => {
  await homeMode(win, 'off')
  await box().fill('Reply with exactly: pong')
  await box().press('Enter')
  await win.locator('.md').filter({ hasText: /pong/i }).first().waitFor({ timeout: 90000 })
  await shot('01-claude-direct')
})
await step('codex direct reply', async () => {
  await win.getByTitle(/Chat model|Planner and chat model/).first().click()
  await win.getByRole('menuitemradio', { name: /Luna/ }).first().click()
  await box().fill('Reply with exactly: ping')
  await box().press('Enter')
  await win.locator('.md').filter({ hasText: /^ping/i }).first().waitFor({ timeout: 120000 })
  await shot('02-codex-direct')
})
await step('open project and start thread', async () => {
  await win.locator('.si').filter({ hasText: 'real-demo' }).first().click()
  await win.getByPlaceholder(/Ask or start a task in real-demo/).waitFor({ timeout: 15000 })
  await box().fill('Fix the bug in calc.js so add returns the sum')
  await box().press('Enter')
  await win.getByText(/Start thread|Fix the bug in calc.js/).first().waitFor({ timeout: 30000 })
  await shot('03-thread-started')
  await win.locator('.si').filter({ hasText: 'Fix the bug in calc.js' }).first().waitFor({ timeout: 30000 })
  await win.waitForFunction(() => (globalThis as any).document.body.innerText.includes('Done ·') || (globalThis as any).document.body.innerText.includes('Problems'), null, { timeout: 240000 })
  await shot('04-thread-done')
})
await step('project question inline', async () => {
  await box().fill('What is the secret word in notes.md?')
  await box().press('Enter')
  await win.locator('.md').filter({ hasText: /marmalade/i }).first().waitFor({ timeout: 120000 })
  await shot('05-project-question')
})
await step('settings modal', async () => {
  await win.keyboard.press('Meta+,')
  await win.getByRole('dialog', { name: 'Settings' }).waitFor()
  await shot('06-settings')
  await win.keyboard.press('Escape')
})
await step('connectors page', async () => { await win.keyboard.press('Meta+,'); await win.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Connectors', exact: true }).click(); await win.waitForTimeout(800); await shot('07-connectors'); await win.keyboard.press('Escape') })
await step('artifacts page', async () => { await win.getByRole('button', { name: 'Taxila' }).click(); await win.getByRole('tab', { name: 'Artifacts' }).click(); await win.waitForTimeout(800); await shot('08-artifacts') })
await step('light theme', async () => { await win.getByRole('button', { name: /Back/ }).click(); await win.getByRole('button', { name: /account and settings/ }).click(); await win.getByRole('menuitem', { name: /^(Light|Dark) mode$/ }).click(); await win.waitForTimeout(500); await shot('09-light'); await win.getByRole('button', { name: /account and settings/ }).click(); await win.getByRole('menuitem', { name: /^(Light|Dark) mode$/ }).click() })
writeFileSync(join(shots, 'log.txt'), log.join('\n'))
await app.close()
