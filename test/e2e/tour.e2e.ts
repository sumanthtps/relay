/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-tour')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-tour-'))
const home = mkdtempSync(join(tmpdir(), 'relay-tour-home-'))
mkdirSync(join(home, '.claude')); mkdirSync(join(home, '.codex'))
const proj = mkdtempSync(join(tmpdir(), 'relay-tour-proj-'))
writeFileSync(join(proj, 'CLAUDE.md'), '# Rules\n\n- Small PRs.\n- Tests must pass.\n')
writeFileSync(join(proj, 'auth.ts'), 'export function login(user: string) {\n  return user.length > 0\n}\n')
mkdirSync(join(proj, 'src'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, autoApproveDelaySec: 1 })
db.addProject(proj, 'acme-web')
db.close()
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, env: { ...process.env, HOME: home, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1440, height: 900 })
const errs: string[] = []
win.on('pageerror', (e) => errs.push(String(e)))
let n = 0
const shot = async (name: string) => { await win.waitForTimeout(350); await win.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) }) }
const step = async (name: string, fn: () => Promise<void>) => { try { await fn() } catch (e) { console.log('FAIL', name, String((e as Error).message).split('\n')[0]); await shot(`FAIL-${name}`) } }
const box = () => win.locator('#composer')
const send = async (t: string) => { await box().fill(t); await box().press('Enter') }
await win.waitForTimeout(2000)
await shot('empty')
await step('chat', async () => {
  await win.getByRole('button', { name: /^New/ }).first().click()
  await shot('new-chat')
  await homeMode(win, 'off')
  await send('hello there'); await win.getByText('echo[').first().waitFor()
  await send('TABLE please'); await win.locator('table').first().waitFor()
  await shot('chat-table')
})
await step('menus', async () => {
  await win.getByTitle(/Chat model|Planner and chat model/).first().click(); await shot('menu-model'); await win.keyboard.press('Escape')
  await win.getByLabel(/^Effort:/).click(); await shot('menu-effort'); await win.keyboard.press('Escape')
  await win.getByLabel(/^Permissions:/).click(); await shot('menu-perm'); await win.keyboard.press('Escape')
  await win.getByRole('button', { name: 'Add images' }).click(); await shot('menu-plus'); await win.keyboard.press('Escape')
})
await step('approval', async () => {
  await win.getByLabel(/^Permissions:/).click(); await win.getByRole('menuitemradio', { name: 'Ask' }).click()
  await send('USE_BASH now'); await win.getByRole('group', { name: 'Permission request' }).waitFor(); await shot('approval')
  await win.getByRole('button', { name: 'Deny', exact: true }).click(); await win.getByText(/approval=deny/).first().waitFor()
})
await step('plan', async () => {
  await win.getByRole('button', { name: /^Steps:/ }).click(); await win.getByRole('menuitemradio', { name: 'Plan', exact: true }).click()
  await send('Fix REL-1 and then post in #eng'); await win.getByText(/Run the plan|Starting in/).first().waitFor(); await shot('plan-card')
  await win.getByText(/^Done$/).first().waitFor({ timeout: 60000 }); await shot('plan-done')
})
await step('selection', async () => {
  const para = win.locator('.md p').filter({ hasText: 'approval=deny' }).first(); const bb = (await para.boundingBox())!
  await win.mouse.move(bb.x + 2, bb.y + bb.height / 2); await win.mouse.down(); await win.mouse.move(bb.x + 150, bb.y + bb.height / 2, { steps: 6 }); await win.mouse.up()
  await shot('selection-popover')
  await win.getByRole('toolbar', { name: 'Selection actions' }).getByRole('button', { name: 'Ask in side chat' }).click()
  await win.getByPlaceholder('Ask in this side chat…').fill('explain'); await win.getByPlaceholder('Ask in this side chat…').press('Enter')
  await win.locator('aside').last().locator('.md').first().waitFor(); await shot('side-chat')
  await win.getByRole('button', { name: 'Back to the panel' }).click(); await shot('chat-overview-panel')
})
await step('sidebar menu', async () => { await win.locator('.si').filter({ hasText: 'hello there' }).first().click({ button: 'right' }); await shot('session-menu'); await win.keyboard.press('Escape') })
await step('project', async () => {
  await win.locator('.si').filter({ hasText: 'acme-web' }).first().click()
  await win.locator('.river-sheet').waitFor(); await shot('project-river')
  await win.getByRole('button', { name: 'Open full chat' }).click()
  await win.getByPlaceholder(/Ask or start a task in acme-web/).waitFor(); await shot('project-empty')
  await send('Fix the login bug in auth.ts'); await win.locator('.si').filter({ hasText: 'Fix the login bug' }).first().waitFor({ timeout: 30000 }); await win.waitForTimeout(2500)
  await shot('project-thread')
  await win.getByRole('tab', { name: /Context/ }).click(); await shot('project-context')
})
await step('settings', async () => {
  await win.keyboard.press('Meta+,')
  console.log('font before settings', await win.evaluate(() => getComputedStyle(document.querySelector('.app') as HTMLElement).fontFamily))
  for (const t of ['Permissions', 'Dia', 'Models', 'Plans', 'Connectors', 'You', 'Appearance', 'This Mac']) { await win.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: t, exact: true }).click(); await shot(`settings-${t.toLowerCase().replace(' ', '-')}`) }
  await win.keyboard.press('Escape')
})
await step('pages', async () => {
  for (const p of ['Projects', 'Taxila', 'Artifacts', 'Code', 'Scheduled']) { await win.getByRole(['Artifacts', 'Code', 'Scheduled'].includes(p) ? 'tab' : 'button', { name: p, exact: true }).first().click(); await shot(`page-${p.toLowerCase()}`) }
  await win.getByRole('button', { name: 'New task' }).click(); await shot('scheduled-new')
  await win.getByRole('button', { name: /account and settings/ }).click(); await win.getByRole('menuitem', { name: 'Usage' }).click(); await shot('page-usage')
})
await step('palette', async () => { await win.keyboard.press('Meta+k'); await shot('palette'); await win.keyboard.press('Escape') })
await step('light', async () => { await win.locator('.si').filter({ hasText: 'hello there' }).first().click(); await win.getByRole('button', { name: /account and settings/ }).click(); await win.getByRole('menuitem', { name: 'Light mode' }).click(); await shot('light-chat'); await win.getByRole('button', { name: /account and settings/ }).click(); await win.getByRole('menuitem', { name: 'Dark mode' }).click() })
await step('narrow', async () => { await win.setViewportSize({ width: 1024, height: 720 }); await shot('narrow') })
console.log('font', await win.evaluate(() => getComputedStyle(document.querySelector('.app') as HTMLElement).fontFamily))
console.log('shots', n, 'errors', errs.length, errs.slice(0, 5).join(' | '))
await app.close()
