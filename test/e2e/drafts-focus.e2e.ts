/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'drafts-focus')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'drafts-focus-')), repo = join(home, 'shop')
mkdirSync(repo)
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const project = db.addProject(repo)
db.kvSet('event-rules', [{ id: 'old', repo: 'team/shop', on: 'opened', label: '', projectId: project.id, prompt: 'Find the cause', anyone: false, perDay: 2, enabled: false, since: 0, seen: [], lookedAt: null, error: null, started: [] }])
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: '/usr/bin:/bin' } })
const failed: string[] = [], errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(5000)
  await w.setViewportSize({ width: 1280, height: 860 })
  await app.evaluate(({ ipcMain }) => {
    const calls: unknown[][] = ((globalThis as any).calls = [])
    for (const [name, value, wait] of [['crPullQueue', [], 0], ['crStart', null, 600], ['diaLightFrom', null, 0]] as const) {
      ipcMain.removeHandler('relay:' + name)
      ipcMain.handle('relay:' + name, async (_e, ...args) => { calls.push([name, ...args]); await new Promise((r) => setTimeout(r, wait)); return { ok: true, value } })
    }
  })
  const side = w.getByRole('complementary', { name: 'Navigation and chats' })
  const page = (name: string) => side.getByRole('button', { name, exact: true }).first().click()
  const check = async (name: string, run: () => Promise<void>) => {
    try { await run(); console.log('ok', name) } catch (e) { failed.push(name); console.log('FAILED', name, '\n   ', String((e as Error).message).split('\n').slice(0, 4).join(' | ')) }
  }
  const active = () => w.evaluate(() => { const e = document.activeElement; return e?.getAttribute('aria-label') || e?.textContent?.trim() || e?.tagName })
  const say = w.getByRole('textbox', { name: 'Pull request links or instructions' }), ask = w.getByRole('textbox', { name: 'Ask Dia' })
  const link = 'https://github.com/team/shop/pull/12'

  await check('Code review from Home puts the cursor in the link box', async () => {
    await side.getByRole('button', { name: /^New chat/ }).click()
    // New chat puts the cursor in the message box a moment later.
    await w.waitForFunction(() => document.activeElement?.id === 'composer')
    const cloud = w.locator('main').getByRole('button', { name: /^Code review/ })
    await cloud.focus()
    await cloud.press('Enter')
    await say.waitFor()
    await w.keyboard.insertText(link)
    assert.equal(await say.inputValue(), link)
    assert.equal(await w.getByRole('button', { name: 'Start review' }).isEnabled(), true)
    await say.fill('')
  })
  await check('Code review from its shortcut puts the cursor in the link box', async () => {
    await page('Dia')
    await ask.waitFor()
    const at = await side.locator('nav button.row-main').allTextContents().then((t) => t.findIndex((x) => x.startsWith('Code review')) + 1)
    await w.keyboard.press(`Meta+${at}`)
    await say.waitFor()
    assert.equal(await active(), 'Pull request links or instructions')
  })
  await check('Dia keeps an unsent draft', async () => {
    await page('Dia'); await ask.fill('Book a table'); await page('Projects'); await page('Dia')
    assert.equal(await ask.inputValue(), 'Book a table')
    await ask.press('Enter')
    await page('Projects'); await page('Dia')
    assert.equal(await ask.inputValue(), '')
  })
  await check('Code review keeps an unsent draft and what waits for the next review', async () => {
    await page('Code review'); await say.fill('Look at the totals'); await say.press('Enter')
    await say.fill(link); await page('Dia'); await page('Code review')
    assert.equal(await say.inputValue(), link)
    await w.getByRole('button', { name: 'Remove: Look at the totals' }).click()
    await w.screenshot({ path: join(shots, 'review.png') })
    await say.fill('')
  })
  const tab = async () => { await page('Taxila'); await w.getByRole('tab', { name: 'Scheduled' }).click() }
  const task = w.getByRole('textbox', { name: 'Task instructions' }), rule = w.getByRole('textbox', { name: 'What should happen' })
  await check('Both Scheduled editors keep an unsaved draft', async () => {
    await tab()
    await w.getByRole('button', { name: 'New task' }).click(); await task.fill('Sum up the day')
    await w.getByRole('button', { name: 'New GitHub rule' }).click(); await rule.fill('Sort new issues')
    await page('Dia'); await tab()
    assert.equal(await task.inputValue(), 'Sum up the day')
    assert.equal(await rule.inputValue(), 'Sort new issues')
    await w.screenshot({ path: join(shots, 'scheduled.png') })
  })
  await check('Cancelling an editor opened before leaving puts focus on its New button', async () => {
    await w.locator('.card', { has: task }).getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await active(), 'New task')
    await w.locator('.card', { has: rule }).getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await active(), 'New GitHub rule')
  })
  for (const [open, box] of [['New task', task], ['New GitHub rule', rule], ['Edit rule', rule]] as const) await check(`Cancelling returns to “${open}”`, async () => {
    await page('Dia'); await tab()
    const button = w.getByRole('button', { name: open })
    await button.focus(); await button.press('Enter'); await box.waitFor()
    const cancel = w.locator('.card', { has: box }).getByRole('button', { name: 'Cancel' })
    await cancel.focus(); await cancel.press('Enter'); await box.waitFor({ state: 'detached' })
    assert.equal(await active(), open)
  })
  await check('Each page keeps its own draft, through Back and shortcuts', async () => {
    const words = 'ನಮಸ್ಕಾರ 🌿 check the totals'
    await page('Dia'); await ask.fill(words); await w.keyboard.press('Meta+3'); await ask.waitFor({ state: 'detached' })
    await page('Code review'); assert.equal(await say.inputValue(), ''); await say.fill('Only the money parts')
    await page('Taxila'); await say.waitFor({ state: 'detached' })
    await w.keyboard.press('Meta+['); assert.equal(await say.inputValue(), 'Only the money parts')
    await w.keyboard.press('Meta+1'); assert.equal(await ask.inputValue(), words)
    await side.getByRole('button', { name: /^New chat/ }).click(); assert.equal(await w.locator('#composer').inputValue(), '')
    await page('Dia'); await ask.fill(''); await page('Code review'); await say.fill('')
  })
  await check('A GitHub rule needs an owner and a repository', async () => {
    await tab(); await w.getByRole('button', { name: 'New GitHub rule' }).click(); await rule.fill('Sort new issues')
    const save = w.locator('.event-form').getByRole('button', { name: 'Save' }), name = w.getByRole('textbox', { name: 'Repository' })
    for (const bad of ['///', 'shop', 'team/shop/issues']) { await name.fill(bad); assert.equal(await save.isEnabled(), false, bad) }
    await w.screenshot({ path: join(shots, 'rule.png') })
    await name.fill('https://github.com/team/shop'); assert.equal(await save.isEnabled(), true)
    await w.locator('.event-form').getByRole('button', { name: 'Cancel' }).click()
  })
  const daily = () => side.locator('nav button.row-main').nth(1).click(), box = w.getByRole('textbox', { name: 'Add, find or ask' })
  await check('The day page keeps what is typed', async () => {
    await daily(); await box.fill('Call the bank'); await page('Dia'); await daily()
    assert.equal(await box.inputValue(), 'Call the bank')
    await box.fill('')
  })
  await check('The day page keeps a goal that is not added yet', async () => {
    const week = w.getByRole('button', { name: 'Week', exact: true }), goal = w.getByRole('textbox', { name: 'Add to this week' })
    await week.click(); await goal.fill('Ship it'); await page('Dia'); await daily(); await week.click()
    assert.equal(await goal.inputValue(), 'Ship it')
  })
  await check('Notes on a to-do are saved when a shortcut leaves the page', async () => {
    const list = w.getByRole('button', { name: /^\d+ to-dos?$/ }), open = async () => { await list.click(); await w.locator('.day-ask ~ *').getByText('Renew the passport').first().click() }
    await page('Dia'); await daily(); await box.fill('Renew the passport'); await w.getByRole('button', { name: 'Add', exact: true }).click()
    await open()
    const notes = w.getByRole('textbox', { name: 'Notes' })
    await notes.fill('Bring two photos'); await w.keyboard.press('Meta+1'); await ask.waitFor()
    await daily(); await open()
    assert.equal(await notes.inputValue(), 'Bring two photos')
  })
  await check('Connectors keeps a half-written server', async () => {
    const settings = w.getByRole('dialog'), address = w.getByRole('textbox', { name: 'Address or command' })
    const open = async () => { await w.keyboard.press('Meta+,'); await settings.getByRole('button', { name: 'Connectors', exact: true }).click() }
    await open()
    await w.getByRole('button', { name: 'Add MCP server' }).click(); await address.fill('npx notes')
    await w.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' })
    await open()
    assert.equal(await address.inputValue(), 'npx notes')
    await w.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' })
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(failed, [])
  console.log('drafts and focus e2e passed', shots)
} finally { await app.close() }
