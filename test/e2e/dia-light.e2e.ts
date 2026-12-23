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
const app = await electron.launch({ args: ['.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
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
    for (const name of ['diaLightAsk', 'diaLightApprove', 'diaLightStop']) {
      ipcMain.removeHandler('relay:' + name)
      ipcMain.handle('relay:' + name, (_e, ...args) => { calls.push([name, ...args]); return { ok: true } })
    }
  })
  const calls = () => app.evaluate(() => (globalThis as any).calls as unknown[][])
  const show = (state: object, task = 'Tell Leah yes and ask which weekend') => app.evaluate(({ BrowserWindow }, data) => {
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('light.html'))!.webContents.send('relay:event', { type: 'dia-light', data })
  }, { state, task, origin: { x: 0, y: 0 } })
  const snap = async (name: string) => {
    if (!shots) return
    await light.waitForTimeout(700)
    await light.screenshot({ path: join(shots, name + '.png') })
  }
  if (shots) await light.addStyleTag({ content: 'body{background:linear-gradient(160deg,#5c86a8,#c7a58f)!important}' })
  await snap('1-ready')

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

  const closed = light.waitForEvent('close')
  await main.evaluate(() => (window as any).relay.call('diaLightClose'))
  await closed
  assert.deepEqual(errors, [])
  console.log('Dia light: every state shows, answers reach Dia, questions stay on screen')
} finally {
  await app.close()
}
