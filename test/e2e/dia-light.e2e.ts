import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'dia-light-'))
const shots = process.env.SHOTS
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const errors: string[] = []
try {
  const main = await app.firstWindow()
  await main.waitForLoadState()
  const opened = app.waitForEvent('window')
  await main.evaluate(() => (window as any).relay.call('diaLightOpen'))
  const light = await opened
  light.on('pageerror', (e) => errors.push(e.message))
  light.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  light.setDefaultTimeout(5000)
  await light.locator('#say').waitFor()
  assert.equal(await light.evaluate(() => document.querySelector('canvas')!.getContext('webgl')!.getError()), 0, 'the light draws')

  // Replace the assistant, keep the real window, bridge and buttons.
  await app.evaluate(({ ipcMain }) => {
    const calls: unknown[][] = ((globalThis as any).calls = [])
    for (const name of ['diaLightAsk', 'diaLightApprove', 'diaLightStop', 'diaLightTask', 'diaLightNotes']) {
      ipcMain.removeHandler('relay:' + name)
      ipcMain.handle('relay:' + name, (_e, ...args) => { calls.push([name, ...args]); return { ok: true } })
    }
  })
  const calls = () => app.evaluate(() => (globalThis as any).calls as unknown[][])
  const show = (state: object, task = 'Tell Leah yes and ask which weekend', drops: object[] = []) => app.evaluate(({ BrowserWindow }, data) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('light.html'))!.webContents.send('relay:event', { type: 'dia-light', data })
  }, { state, task, origin: { x: 0, y: 0 }, drops, talk: false, live: false, voice: false })
  const mark = (data: object) => app.evaluate(({ BrowserWindow }, data) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('light.html'))!.webContents.send('relay:event', { type: 'dia-mark', data })
  }, data)
  const snap = async (name: string) => {
    if (!shots) return
    await light.waitForTimeout(700)
    await light.screenshot({ path: join(shots, name + '.png') })
  }
  if (shots) await light.addStyleTag({ content: 'body{background:linear-gradient(160deg,#5c86a8,#c7a58f)!important}' })
  await snap('1-ready')

  // She starts muted, and the button is remembered.
  const speaker = light.getByRole('button', { name: 'Dia’s voice' })
  const prefs = () => light.evaluate(() => (window as any).relay.call('diaPrefs'))
  assert.equal((await prefs()).voice, false)
  assert.equal(await speaker.getAttribute('aria-pressed'), 'false')
  await speaker.click()
  assert.equal((await prefs()).voice, true)
  assert.equal(await speaker.getAttribute('aria-pressed'), 'true')
  await snap('1-voice-on')
  await speaker.click()
  assert.equal((await prefs()).voice, false)

  await light.locator('#say').fill('Tell Leah yes')
  await light.keyboard.press('Enter')
  assert.deepEqual((await calls()).at(-1), ['diaLightAsk', 'Tell Leah yes'])

  await show({ phase: 'thinking' })
  assert.equal(await light.locator('#tag output').textContent(), 'Tell Leah yes and ask which weekend')
  await snap('2-thinking')
  await show({ phase: 'acting', say: 'Writing your reply', app: 'Mail', x: 760, y: 420, box: { x: 700, y: 400, w: 120, h: 40 } })
  assert(await light.locator('#label.on', { hasText: 'Writing your reply' }).count())
  await snap('3-acting')
  await show({ phase: 'hold', reason: 'send', title: 'Shall I send this?', say: 'Send in Mail', app: 'Mail', x: 760, y: 420 })
  await light.getByRole('alertdialog', { name: 'Shall I send this?' }).waitFor()
  await snap('4-hold')
  const box = (await light.locator('#hold').boundingBox())!
  const size = await light.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.w && box.y + box.height <= size.h, 'the question fits on screen')
  await light.locator('#hold').getByRole('button', { name: 'Send' }).click()
  assert.deepEqual((await calls()).at(-1), ['diaLightApprove', true])
  await light.locator('#hold').getByRole('button', { name: 'Not yet' }).click()
  assert.deepEqual((await calls()).at(-1), ['diaLightApprove', false])
  await show({ phase: 'hold', reason: 'delete', title: 'Shall I delete this?', say: 'Move to Bin in Finder', app: 'Finder', x: size.w - 6, y: size.h - 6 })
  await light.waitForTimeout(100)
  const low = (await light.locator('#hold').boundingBox())!
  assert(low.x + low.width <= size.w && low.y + low.height <= size.h, 'the question fits in a corner')

  await show({ phase: 'ask', say: 'Which Leah do you mean: Leah Fox or Leah Rao?' })
  await light.locator('#say').fill('Leah Fox')
  await snap('5-ask')
  await light.keyboard.press('Enter')
  assert.deepEqual((await calls()).at(-1), ['diaLightAsk', 'Leah Fox'])
  await show({ phase: 'taken' })
  assert.equal(await light.locator('#label').textContent(), 'You have it')
  await show({ phase: 'done', say: 'Three messages need you. Leah wants a yes for June, Ravi needs an owner for the launch notes, and the library book is due on Friday.' })
  await snap('6-done')
  await light.getByRole('button', { name: 'Stop Dia' }).click()
  assert.deepEqual((await calls()).at(-1), ['diaLightStop'])

  // Notes, drawings and background tasks.
  const frame = { x: 60, y: 150, w: 700, h: 500 }
  await show({ phase: 'thinking' }, 'What needs me today?', [{ id: 'a', title: 'Compare headphones', state: 'working' }, { id: 'b', title: 'Draft the notes', state: 'needs' }, { id: 'c', title: 'Find a dentist', state: 'done' }])
  await mark({ kind: 'note', id: '1', note: { title: 'Needs you', text: '- Leah wants a yes for June\n- Ravi needs an owner for **launch notes**\n\nThe library book is due on Friday.', frame } })
  await mark({ kind: 'note', id: '2', note: { title: 'Later', text: 'Dentist <b>form</b>', frame } })
  await mark({ kind: 'ink', ink: { shape: 'circle', label: 'Change it here', x: 300, y: 420, w: 130, h: 34 } })
  await light.waitForTimeout(1100)
  await snap('7-notes')
  assert.equal(await light.locator('#notes li').count(), 2)
  assert.equal(await light.locator('#notes article').nth(1).locator('div').textContent(), 'Dentist <b>form</b>', 'text from the screen stays text')
  const [one, two] = await light.locator('#notes article').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
  assert(one.left >= frame.x + frame.w && two.top >= one.bottom, 'notes sit beside the window and do not overlap')
  await light.getByRole('button', { name: 'Draft the notes · Needs you' }).click()
  assert.deepEqual((await calls()).at(-1), ['diaLightTask', 'b'])
  const grip = (await light.locator('#notes article').first().locator('header b').boundingBox())!
  await light.mouse.move(grip.x + 20, grip.y + 8)
  await light.mouse.down()
  await light.mouse.move(grip.x - 280, grip.y + 160, { steps: 5 })
  await light.mouse.up()
  const moved = (await light.locator('#notes article').first().boundingBox())!
  assert(Math.abs(moved.x - (one.left - 300)) < 3, 'a note can be dragged')
  await show({ phase: 'resting' })
  assert(await light.locator('#tag.off').count(), 'the light goes away')
  assert.equal(await light.locator('#notes article').count(), 2, 'notes stay')
  assert.equal(await light.locator('#ink g').count(), 0)
  await snap('8-resting')
  for (let n = 2; n; n--) await light.locator('#notes article').first().getByRole('button', { name: 'Close note' }).click()
  assert.deepEqual((await calls()).at(-1), ['diaLightNotes', 0])
  for (const shape of ['underline', 'arrow', 'box']) await mark({ kind: 'ink', ink: { shape, label: shape, x: size.w - 90, y: size.h - 40, w: 80, h: 24 } })
  assert(await light.locator('#ink .words').evaluateAll((els) => els.every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight })), 'labels fit in a corner')

  const closed = light.waitForEvent('close')
  await main.evaluate(() => (window as any).relay.call('diaLightClose'))
  await closed
  assert.deepEqual(errors, [])
  console.log('Dia light: states, answers, notes, drawings and background tasks work')
} finally {
  await app.close()
}
