/// <reference lib="dom" />
// What is typed in a chat's side panel or a plan step, and not sent, waits there. Each box keeps only its own.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'chat-drafts')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'chat-drafts-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', autoApprove: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const now = Date.now()
const chat = (title: string, projectId: string | null = null) => {
  const s = db.createSession({ title, projectId, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as any)
  db.addMessage({ sessionId: s.id, role: 'user', content: 'Can you help?', meta: {} })
  db.addMessage({ sessionId: s.id, role: 'assistant', content: 'Yes.', meta: {} })
  return s
}
const row = (id: string, title: string, status = 'pending', dependsOn: string[] = []) => ({ id, title, goal: `${title} goal`, acceptance: '', kind: 'read', status, dependsOn, attempts: 0, resultSummary: null, assignment: { engine: 'claude', model: 'sonnet', effort: 'medium', reason: 'fits' }, estimate: { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 1, confidence: 'high' } } })
const plan = (id: string, sessionId: string, title: string, status: string, rows: object[], more = {}) => db.savePlan({ id, sessionId, version: 1, title, status, planningUsage: null, withinBudget: true, autoApprove: false, createdAt: now, rows, ...more } as any)
const one = chat('Chat one'); chat('Chat two')
plan('ready', one.id, 'Two readings', 'draft', [row('a', 'First reading'), row('b', 'Second reading')])
plan('wave', one.id, 'Checked by you', 'paused', [row('a', 'Gather', 'done'), row('b', 'Compare', 'pending', ['a'])], { reviewWaves: true })
plan('done1', one.id, 'Finished one', 'done', [row('a', 'Look', 'done')])
plan('done2', one.id, 'Finished two', 'done', [row('a', 'Look again', 'done')])
for (const name of ['shop', 'trips']) { mkdirSync(join(home, name)); chat(`Work in ${name}`, db.addProject(join(home, name), name).id) }
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: '/usr/bin:/bin' } })
const failed: string[] = [], errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(8000)
  await w.setViewportSize({ width: 1440, height: 900 })
  // Nothing is really sent or run.
  await app.evaluate(({ ipcMain }) => {
    const calls: unknown[][] = ((globalThis as any).calls = [])
    for (const name of ['send', 'steerThread', 'approvePlan']) { ipcMain.removeHandler('relay:' + name); ipcMain.handle('relay:' + name, (_e, ...args) => { calls.push([name, ...args]); return { ok: true, value: null } }) }
  })
  const calls = (name: string) => app.evaluate((_, n) => (globalThis as any).calls.filter((c: unknown[]) => c[0] === n).length, name)
  const side = w.getByRole('complementary', { name: 'Navigation and chats' }), panel = w.locator('aside.pane')
  const check = async (name: string, run: () => Promise<void>) => {
    try { await run(); console.log('ok', name) } catch (e) { failed.push(name); await w.screenshot({ path: join(shots, `drafts-failed-${failed.length}.png`) }); console.log('FAILED', name, '\n   ', String((e as Error).message).split('\n').slice(0, 5).join(' | ')) }
  }
  const away = async () => { await side.getByRole('button', { name: 'Taxila', exact: true }).click(); await w.getByRole('tab', { name: 'Scheduled' }).waitFor() }
  const open = async (name: string) => {
    await side.getByText(name, { exact: true }).last().click(); await w.locator('.assistant-reply').first().waitFor()
    if (!await panel.count()) await w.getByRole('button', { name: 'Toggle workspace panel' }).click()
    await panel.waitFor()
    const back = panel.getByRole('button', { name: 'Back to the panel' })
    if (await back.count()) await back.click()
  }
  const task = async (name: string) => { await away(); await open('Chat one')
    const row = panel.locator('.trow', { hasText: name })
    if (!await row.count()) await panel.getByRole('button', { name: /^Finished/ }).click()
    await row.click()
  }

  await check('a follow-up waits in its own thread', async () => {
    const box = panel.getByRole('textbox', { name: 'Steer this thread' })
    await task('Finished one'); await box.fill('Add the dates')
    await task('Finished two'); assert.equal(await box.inputValue(), ''); await box.fill('Shorter')
    await task('Finished one'); assert.equal(await box.inputValue(), 'Add the dates')
    await box.press('Enter'); assert.equal(await box.inputValue(), '')
    assert.equal(await calls('steerThread'), 1)
    await task('Finished two'); assert.equal(await box.inputValue(), 'Shorter')
  })
  const goal = panel.getByRole('textbox', { name: 'Goal' }), step = (name: string) => panel.locator('.step').getByRole('button', { name, exact: true }).click()
  await check('an unsaved step comes back open, and only that step', async () => {
    await task('Two readings'); await step('First reading'); await panel.getByRole('button', { name: 'Edit spec' }).click()
    await goal.fill('Read only the totals'); await panel.getByRole('textbox', { name: 'Acceptance criteria' }).fill('Totals match')
    await task('Two readings')
    await goal.waitFor(); assert.equal(await goal.count(), 1)
    assert.equal(await goal.inputValue(), 'Read only the totals')
    assert.equal(await panel.getByRole('textbox', { name: 'Acceptance criteria' }).inputValue(), 'Totals match')
    await w.screenshot({ path: join(shots, 'drafts-step.png') })
    await step('Second reading'); await panel.getByText('Second reading goal').waitFor()
  })
  await check('a plan does not start without the unsaved step, even from another page', async () => {
    await panel.getByRole('button', { name: 'Run', exact: true }).click()
    await w.getByText('Save or discard the open spec').waitFor()
    await away(); await w.getByText('Save or discard the open spec').waitFor({ state: 'detached', timeout: 12000 })
    await side.getByText('Start “Two readings”?').click(); await w.getByRole('button', { name: 'Start', exact: true }).click()
    await w.getByText('Save or discard the open spec').waitFor(); await w.keyboard.press('Escape')
    assert.equal(await calls('approvePlan'), 0)
  })
  await check('saving a step uses the words and forgets the draft', async () => {
    await task('Two readings'); await panel.getByRole('button', { name: 'Save spec' }).click()
    await goal.waitFor({ state: 'detached' }); await panel.getByText('Read only the totals').waitFor()
    await task('Two readings'); await panel.locator('.step').first().waitFor(); assert.equal(await goal.count(), 0)
    await step('Second reading'); await panel.getByRole('button', { name: 'Edit spec' }).click(); await goal.fill('Never mind')
    await panel.getByRole('button', { name: 'Discard' }).click()
    await task('Two readings'); await panel.locator('.step').first().waitFor(); assert.equal(await goal.count(), 0)
    await panel.getByRole('button', { name: 'Run', exact: true }).click(); await w.waitForTimeout(200)
    assert.equal(await calls('approvePlan'), 1)
  })
  await check('a note for the next wave waits', async () => {
    const note = panel.getByRole('textbox', { name: 'Reviewer note' })
    await task('Checked by you'); await note.fill('Mind the empty case'); await task('Checked by you')
    assert.equal(await note.inputValue(), 'Mind the empty case')
  })
  const words = w.getByRole('dialog', { name: 'Instructions' }), said = words.getByRole('textbox'), instructions = () => panel.getByRole('button', { name: /^Instructions/ }).click()
  await check('instructions wait after closing, for that chat only', async () => {
    await open('Chat one'); await instructions(); await said.fill('Answer in short lines'); await w.keyboard.press('Escape')
    await away(); await open('Chat two'); await instructions(); assert.equal(await said.inputValue(), ''); await w.keyboard.press('Escape')
    await open('Chat one'); await instructions(); assert.equal(await said.inputValue(), 'Answer in short lines')
    await words.getByRole('button', { name: 'Save' }).click(); await words.waitFor({ state: 'hidden' })
    await panel.getByRole('button', { name: /Answer in short/ }).waitFor()
    await instructions(); await said.fill('Something else'); await words.getByRole('button', { name: 'Cancel' }).click()
    await instructions(); assert.equal(await said.inputValue(), 'Answer in short lines')
    await said.fill(''); await words.getByRole('button', { name: 'Save' }).click(); await words.waitFor({ state: 'hidden' })
    await away(); await open('Chat one'); await instructions(); assert.equal(await said.inputValue(), ''); await w.keyboard.press('Escape')
  })
  await check('a new thread waits in its own project', async () => {
    const box = w.getByRole('textbox', { name: 'Start a new thread' })
    const project = async (name: string) => { await away(); await side.getByText(name, { exact: true }).first().click(); await w.getByRole('button', { name: 'Open full chat' }).click(); await panel.getByRole('tab', { name: 'Threads' }).click() }
    await project('shop'); await box.fill('Sort the orders')
    await project('trips'); assert.equal(await box.inputValue(), ''); await box.fill('Book a train')
    await project('shop'); assert.equal(await box.inputValue(), 'Sort the orders')
    await box.press('Enter'); assert.equal(await box.inputValue(), ''); assert.equal(await calls('send'), 1)
    await project('trips'); assert.equal(await box.inputValue(), 'Book a train')
  })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const main = w.locator('main'), chips = () => main.locator('.composer-card').locator('xpath=..').locator('.attach-card').evaluateAll((l) => l.map((x) => x.getAttribute('aria-label')))
  const attach = async (...names: string[]) => {
    const paths = names.map((n) => join(home, n))
    names.forEach((n, i) => writeFileSync(paths[i]!, n.endsWith('.png') ? png : 'a,b'))
    await app.evaluate(({ ipcMain }, p) => { ipcMain.removeHandler('relay:pickImages'); ipcMain.handle('relay:pickImages', () => ({ ok: true, value: p })) }, paths)
    await main.getByRole('button', { name: 'Add images' }).last().click(); await w.getByRole('menuitem', { name: 'Images', exact: true }).click()
    await main.getByRole('button', { name: `Open ${names.at(-1)}` }).waitFor()
  }
  const composer = w.locator('#composer'), shown = async (want: string[]) => { for (let i = 0; i < 40 && JSON.stringify(await chips()) !== JSON.stringify(want); i++) await w.waitForTimeout(100); assert.deepEqual(await chips(), want) }
  await check('attachments wait with their own message', async () => {
    await away(); await open('Chat one'); await attach('photo.png', 'bills.csv')
    await away(); await open('Chat two'); await composer.waitFor(); await shown([]); await attach('trip.csv')
    await away(); await side.getByRole('button', { name: /^New chat/ }).click(); await w.locator('.home-box').waitFor(); await shown([])
    await away(); await open('Chat one'); await shown(['Open photo.png', 'Open bills.csv'])
    await away(); await open('Chat two'); await shown(['Open trip.csv'])
  })
  await check('a file that has gone is named, and the rest stay', async () => {
    await away(); rmSync(join(home, 'bills.csv')); await open('Chat one')
    await main.getByText('bills.csv was moved or deleted, so it is no longer attached.').waitFor(); await shown(['Open photo.png'])
    await w.screenshot({ path: join(shots, 'drafts-gone.png') })
  })
  await check('a file that goes just before sending stops the message, and says so', async () => {
    const before = await calls('send')
    rmSync(join(home, 'photo.png')); await composer.fill('What is this?'); await composer.press('Enter')
    await main.getByText('bills.csv, photo.png were moved or deleted').waitFor()
    assert.equal(await calls('send'), before); assert.equal(await composer.inputValue(), 'What is this?')
    await composer.press('Enter'); await main.getByText('were moved or deleted').waitFor({ state: 'detached' })
    assert.equal(await calls('send'), before + 1)
  })
  await check('sending takes its attachments, and only its own', async () => {
    await away(); await open('Chat two'); await shown(['Open trip.csv'])
    await composer.fill('Read it'); await composer.press('Enter'); await shown([])
    const sent = await app.evaluate(() => (globalThis as any).calls.filter((c: unknown[]) => c[0] === 'send').at(-1))
    assert.deepEqual(sent[6], [join(home, 'trip.csv')])
    await away(); await open('Chat two'); await shown([])
  })
  await check('files on Home wait there too', async () => {
    const files = home, start = async () => { await side.getByRole('button', { name: /^New chat/ }).click(); await w.locator('.home-box').waitFor() }
    await away(); await start(); await w.waitForTimeout(500); await composer.fill('Plan this trip')
    writeFileSync(join(files, 'map.png'), png)
    await app.evaluate(({ ipcMain }, p) => { ipcMain.removeHandler('relay:pickImages'); ipcMain.handle('relay:pickImages', () => ({ ok: true, value: [p] })) }, join(files, 'map.png'))
    await main.locator('.home-box').getByRole('button', { name: /^(Add|Add images|More)/ }).first().click()
    await w.getByRole('menuitem', { name: 'Images', exact: true }).click()
    await main.getByRole('button', { name: 'Open map.png' }).waitFor()
    await away(); await start(); await shown(['Open map.png']); assert.equal(await composer.inputValue(), 'Plan this trip')
    await w.screenshot({ path: join(shots, 'drafts-home.png') })
  })
  assert.deepEqual(errors, []); assert.deepEqual(failed, [])
  console.log('chat drafts e2e passed')
} finally { await app.close() }
