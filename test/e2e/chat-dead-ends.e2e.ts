/// <reference lib="dom" />
// Every place in a chat that used to stop with nothing to press.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'chat-dead-ends')
mkdirSync(shots, { recursive: true })
const failed: string[] = []
async function run(signedOut: boolean, seed: (db: RelayDb, home: string) => void, body: (o: { w: import('playwright').Page; app: import('playwright').ElectronApplication; emit: (type: string, data: unknown) => Promise<void>; check: (name: string, go: () => Promise<void>) => Promise<void>; calls: (name: string) => Promise<unknown[][]> }) => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), 'chat-dead-ends-'))
  const db = new RelayDb(join(home, 'relay.db'))
  db.saveSettings({ onboarded: true, theme: 'dark', autoApprove: false, defaultMode: 'off', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as never)
  seed(db, home); db.close()
  const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: `/usr/bin:/bin:${process.execPath.replace(/\/node$/, '')}`, ...(signedOut ? { FAKE_SIGNED_OUT: '1' } : {}) } as never })
  const errors: string[] = []
  try {
    const w = await app.firstWindow()
    w.on('pageerror', (e) => errors.push(e.message))
    w.setDefaultTimeout(8000)
    await w.setViewportSize({ width: 1440, height: 900 })
    await app.evaluate(({ ipcMain }) => {
      const list: unknown[][] = ((globalThis as any).calls = [])
      for (const name of ['editMessage', 'steerThread', 'secondOpinion', 'answerQuestions']) { ipcMain.removeHandler('relay:' + name); ipcMain.handle('relay:' + name, (_e, ...args) => { list.push([name, ...args]); return { ok: true, value: true } }) }
    })
    await body({
      w, app,
      emit: (type, data) => app.evaluate(({ BrowserWindow }, d) => BrowserWindow.getAllWindows()[0]!.webContents.send('relay:event', d), { type, data }),
      calls: (name) => app.evaluate((_, n) => (globalThis as any).calls.filter((c: unknown[]) => c[0] === n), name),
      check: async (name, go) => { try { await go(); console.log('ok', name) } catch (e) { failed.push(name); await w.screenshot({ path: join(shots, `cde-failed-${failed.length}.png`) }); console.log('FAILED', name, '\n   ', String((e as Error).message).split('\n').slice(0, 5).join(' | ')) } }
    })
    assert.deepEqual(errors, [])
  } finally { await app.close() }
}

await run(true, () => {}, async ({ w, emit, check, calls }) => {
  const settings = w.locator('.settings-dlg'), closeSettings = async () => { await w.keyboard.press('Escape'); await settings.waitFor({ state: 'detached' }) }
  const hint = w.locator('.lm-hint')
  await check('signed out, Home offers a sign-in and a model on this Mac', async () => {
    await hint.getByText('is signed out').waitFor()
    await w.screenshot({ path: join(shots, 'cde-home.png') })
    await hint.getByRole('button', { name: 'Sign in' }).click()
    await settings.getByRole('button', { name: /^Sign in/ }).first().waitFor(); await closeSettings()
    await hint.getByRole('button', { name: 'use a model on this Mac' }).click(); await settings.waitFor(); await closeSettings()
  })
  await check('the model menu offers a sign-in too', async () => {
    await w.getByTitle(/chat model/i).click()
    await w.getByRole('menu', { name: /chat model/i }).getByRole('button', { name: 'Sign in' }).first().click()
    await settings.waitFor(); await closeSettings()
  })
  await check('a message sent signed out can be sent again after signing in', async () => {
    await w.locator('#composer').fill('Hello there'); await w.locator('#composer').press('Enter')
    const line = w.getByRole('region', { name: 'Chat messages' })
    await line.getByText(/is signed out\./).waitFor()
    await line.getByRole('button', { name: 'Sign in' }).waitFor()
    await w.screenshot({ path: join(shots, 'cde-signed-out.png') })
    const engines = await w.evaluate(() => (window as any).relay.call('state').then((s: any) => s.engines))
    await emit('status', engines.map((e: object) => ({ ...e, signedIn: true, state: 'available' })))
    await line.getByRole('button', { name: 'Try again' }).click()
    assert.equal((await calls('editMessage'))[0]?.[3], 'Hello there')
    await hint.waitFor({ state: 'detached' })
  })
})

const row = (id: string, status: string) => ({ id, title: `Step ${id}`, goal: 'Do it', acceptance: '', kind: 'read', status, dependsOn: [], attempts: 0, resultSummary: null, assignment: { engine: 'claude', model: 'sonnet', effort: 'medium', reason: 'fits' }, estimate: { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 1, confidence: 'high' } } })
let id = ''
const plan = (key: string, title: string, status: string, rows: object[], more = {}) => ({ id: key, sessionId: id, version: 1, title, status, planningUsage: null, withinBudget: true, autoApprove: false, createdAt: Date.now(), rows, ...more })
await run(false, (db, home) => {
  const s = db.createSession({ title: 'Stopped work', projectId: null, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'off' } as never); id = s.id
  db.addMessage({ sessionId: id, role: 'user', content: 'How long is it?', meta: {} })
  db.addMessage({ sessionId: id, role: 'assistant', content: 'Two metres.', meta: { path: 'direct', engine: 'claude', model: 'sonnet', second: { engine: 'codex', model: 'gpt-5.5', state: 'working' } } })
  db.addMessage({ sessionId: id, role: 'user', content: 'Review https://github.com/team/shop/pull/12', meta: {} })
  db.addMessage({ sessionId: id, role: 'assistant', content: '', meta: { kind: 'review', pr: 'https://github.com/team/shop/pull/12', stage: 'first', streaming: true } })
  for (const p of [plan('one', 'One step', 'done', [row('a', 'done')]), plan('two', 'Two steps', 'done', [row('a', 'done'), row('b', 'done')])]) db.savePlan(p as never)
  mkdirSync(join(home, 'shop')); db.addProject(join(home, 'shop'), 'shop')
}, async ({ w, app, emit, check, calls }) => {
  const side = w.getByRole('complementary', { name: 'Navigation and chats' }), panel = w.locator('aside.pane')
  const chat = w.getByRole('region', { name: 'Chat messages' })
  const open = async () => { await side.getByText('Stopped work', { exact: true }).last().click(); await chat.waitFor(); if (!await panel.count()) await w.getByRole('button', { name: 'Toggle workspace panel' }).click(); await panel.waitFor() }
  await check('a second opinion cut short by closing Thunder can be asked for again', async () => {
    await open()
    const box = chat.getByRole('complementary', { name: /^Second opinion/ })
    await box.getByText('Thunder closed before it finished.').waitFor()
    await box.getByRole('button', { name: 'Try again' }).click()
    assert.equal((await calls('secondOpinion')).length, 1)
  })
  await check('so can a review', async () => {
    await chat.getByText('It stopped before it finished.').waitFor()
    await chat.locator('.err-line').getByRole('button', { name: 'Try again' }).click()
    assert.match(String((await calls('editMessage'))[0]?.[3]), /pull\/12/)
    await w.screenshot({ path: join(shots, 'cde-stopped.png') })
  })
  const box = panel.getByRole('textbox', { name: 'Steer this thread' })
  const task = async (name: string) => { const back = panel.getByRole('button', { name: 'Back to the panel' }); if (await back.count()) await back.click(); await panel.locator('.trow', { hasText: name }).click() }
  await check('a follow-up to a busy thread is taken now and says when it goes', async () => {
    await emit('plan', plan('one', 'One step', 'running', [row('a', 'running')])); await task('One step')
    await box.fill('Then add the dates'); await box.press('Enter')
    assert.equal((await calls('steerThread'))[0]?.[2], 'Then add the dates')
    await emit('plan', plan('one', 'One step', 'running', [row('a', 'running')], { queued: ['Then add the dates'] }))
    await panel.getByText('Your message goes when this is done.').waitFor()
    await w.screenshot({ path: join(shots, 'cde-steer.png') })
  })
  await check('a busy plan says when it can be sent, and keeps the words', async () => {
    await emit('plan', plan('two', 'Two steps', 'running', [row('a', 'done'), row('b', 'running')])); await task('Two steps')
    await panel.getByText('You can send this when all steps are done.').waitFor()
    await box.fill('Shorter'); await box.press('Enter')
    assert.equal((await calls('steerThread')).length, 1); assert.equal(await box.inputValue(), 'Shorter')
    await emit('plan', plan('two', 'Two steps', 'done', [row('a', 'done'), row('b', 'done')]))
    await panel.getByText('You can send this when all steps are done.').waitFor({ state: 'detached' })
    await box.press('Enter'); await w.waitForTimeout(200); assert.equal((await calls('steerThread')).length, 2)
  })
  await check('questions say what is missing', async () => {
    await emit('approval', { id: 'q', sessionId: id, subtaskId: null, tool: 'questions', input: {}, createdAt: Date.now(), questions: [{ question: 'Which colour?', options: [{ label: 'Blue', description: '' }, { label: 'Green', description: '' }], multiple: false }] })
    const card = w.getByRole('group', { name: 'Questions' })
    await card.getByText('Pick or type an answer to submit.').waitFor()
    await w.screenshot({ path: join(shots, 'cde-questions.png') })
    await card.getByText('Blue').click(); await card.getByText('Pick or type an answer to submit.').waitFor({ state: 'detached' })
    await card.getByRole('button', { name: 'Submit answers' }).click()
    assert.deepEqual((await calls('answerQuestions'))[0]?.[2], [['Blue']])
    await emit('approval-resolved', { id: 'q' })
  })
  await check('instructions that could not be read can be opened again', async () => {
    const answer = (ok: boolean) => app.evaluate(({ ipcMain }, good) => { ipcMain.removeHandler('relay:chatInstructions'); ipcMain.handle('relay:chatInstructions', () => good ? { ok: true, value: 'Short answers' } : { ok: false, error: 'The file is locked' }) }, ok)
    await answer(false); await side.getByRole('button', { name: 'Taxila', exact: true }).click(); await open()
    const button = panel.getByRole('button', { name: /^Instructions/ }), words = w.getByRole('dialog', { name: 'Instructions' })
    await button.click(); await w.getByText('The file is locked').first().waitFor(); assert.equal(await words.isVisible(), false)
    await answer(true); await button.click(); await words.waitFor()
    await w.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('.instructions-dialog[open] textarea')?.value === 'Short answers'); await w.keyboard.press('Escape')
  })
  await check('a starter goes before what is typed, once', async () => {
    await side.getByText('shop', { exact: true }).first().click(); await w.getByRole('button', { name: 'Open full chat' }).click()
    const text = w.locator('#composer'), starter = w.getByRole('button', { name: 'Find the test commands' })
    await text.fill('Only the fast ones'); await starter.click(); await starter.click()
    assert.equal(await text.inputValue(), 'Find the test commands for this project and explain when to use each one.\n\nOnly the fast ones')
  })
})
assert.deepEqual(failed, [])
console.log('chat dead ends e2e passed')
