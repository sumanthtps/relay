// Dia's own jobs, end to end with fake providers: brief, meeting, recap, goals, the spoken day and settings.
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import { RelayDb } from '../../src/core/db'
import { dateKey, defaults } from '../../src/shared/dia'

const home = mkdtempSync(join(tmpdir(), 'dia-smoke-'))
const shots = process.env.SHOTS || home
mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.kvSet('dia:settings', { ...defaults, ai: true, model: 'haiku', sources: ['google-calendar', 'gmail', 'slack'] })
db.kvSet('dia:fire:digest:' + dateKey(new Date()), Date.now())
db.close()
const app = await electron.launch({
  ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'] }),
  env: { ...process.env, FAKE_DIA: '1', HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') }
})
const w = await app.firstWindow()
w.setDefaultTimeout(10000)
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const button = (name: string | RegExp) => w.getByRole('button', { name, exact: typeof name === 'string' }).first()
const shot = (name: string) => w.screenshot({ path: join(shots, name + '.png') })
const state = () => w.evaluate(() => (window as any).relay.call('diaState'))
// Stands in for the Mac's voices, so the test makes no sound.
await w.addInitScript('globalThis.__name = (f) => f')
await w.addInitScript(() => {
  const said: any[] = ((window as any).said = [])
  const voices = [{ name: 'Daniel', lang: 'en-GB' }, { name: 'Samantha', lang: 'en-US' }, { name: 'Anna', lang: 'de-DE' }]
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => voices, cancel: () => { said.push('stop') },
    speak: (u: any) => { said.push([u.voice?.name, u.text]); setTimeout(() => u.onstart?.({}), 20); setTimeout(() => u.onboundary?.({ charIndex: 8 }), 60); setTimeout(() => u.onend?.({}), 220) }
  } })
  ;(window as any).SpeechSynthesisUtterance = class { text: string; voice: any = null; constructor(t: string) { this.text = t } }
})
await w.reload()
try {
  await w.setViewportSize({ width: 1240, height: 860 })
  await button('My Assistant').click()
  await w.locator('.day-scene').waitFor()
  await w.evaluate(async () => { const call = (window as any).relay.call; await call('diaRun', 'calendar'); await call('diaRun', 'morning'); await call('diaRun', 'pending') })
  await w.locator('.day-drop').first().waitFor({ state: 'attached' })
  let s = await state()
  assert(s.items.some((x: any) => x.status === 'open'))
  const meeting = s.meetings[0]
  await w.evaluate((id) => (window as any).relay.call('diaRun', 'prep', id), meeting.id)
  await w.evaluate((id) => (window as any).relay.call('diaNotes', id, 'We agreed to launch on Thursday.'), meeting.id)
  await w.evaluate((id) => (window as any).relay.call('diaRun', 'after', id), meeting.id)
  s = await state()
  assert(s.meetings.find((m: any) => m.id === meeting.id).recapData.decisions.length)
  assert(!s.items.some((i: any) => i.captureKey?.startsWith('meeting:')), 'actions wait to be added')

  await button('Listen').click()
  await w.locator('.voice .lit').first().waitFor()
  await shot('listen')
  await button('Listen').waitFor({ timeout: 20000 })
  let said = await w.evaluate(() => (window as any).said)
  const lines = said.filter((x: any) => Array.isArray(x))
  assert(lines.length > 1 && lines.every((x: any) => x[0] === 'Samantha'), 'a woman’s voice reads every line')
  await button('Listen').click()
  await w.locator('.voice').waitFor()
  await w.keyboard.press('Escape')
  await w.locator('.voice').waitFor({ state: 'detached' })
  said = await w.evaluate(() => (window as any).said)
  assert.equal(said.at(-1), 'stop')
  const spokenSoFar = said.filter((x: any) => Array.isArray(x)).length
  const start = Date.now() - 60000
  await w.evaluate(([a]) => (window as any).relay.call('diaSaveMeeting', { title: 'Quiet hour', start: a, end: a + 3600000, detail: '' }), [start])
  await w.waitForFunction(async () => JSON.stringify(await (window as any).relay.call('diaState')).includes('Quiet hour'))
  await w.waitForTimeout(500)
  await button('Listen').click()
  await w.getByText('You are in a meeting').waitFor()
  await w.waitForTimeout(400)
  assert.equal((await w.evaluate(() => (window as any).said)).filter((x: any) => Array.isArray(x)).length, spokenSoFar, 'silent in a meeting')
  await w.keyboard.press('Escape')

  await button('Week').click()
  await button('Suggest goals').click()
  await w.getByRole('checkbox', { name: 'Review the launch checklist' }).waitFor()
  await button('Change').click()
  await w.getByRole('textbox', { name: 'Goals for this week' }).fill('Ship Dia')
  await button('Save').click()
  await w.getByRole('checkbox', { name: 'Ship Dia' }).waitFor()
  await button('Suggest goals').click()
  await w.getByRole('heading', { name: 'Dia suggests' }).waitFor()
  await w.getByRole('checkbox', { name: 'Ship Dia' }).waitFor()
  await shot('suggest')
  await button('No').click()
  await w.getByRole('heading', { name: 'Dia suggests' }).waitFor({ state: 'detached' })

  await button('My Assistant settings').click()
  await w.getByRole('group', { name: 'Apps, topics and feeds' }).getByRole('button', { name: 'Choose' }).click()
  await w.getByPlaceholder('Add a topic').fill('Local inference')
  await w.locator('.dia-interests form').getByRole('button', { name: 'Add' }).click()
  await w.getByText('Local inference').waitFor()
  await w.getByLabel('Stories per day').fill('7')
  await w.getByLabel('Stories per day').blur()
  await w.waitForFunction(async () => (await (window as any).relay.call('diaState')).settings.count === 7)
  await shot('settings')
  await w.keyboard.press('Escape')
  await w.locator('.settings-dlg').waitFor({ state: 'detached' })
  await button('Dia').click()
  await w.getByRole('textbox', { name: 'Ask Dia', exact: true }).waitFor()
  if (process.env.TEST_FULLSCREEN === '1') {
    const main = await app.browserWindow(w)
    await main.evaluate((win) => win.setFullScreen(true))
    await w.waitForFunction(() => document.querySelector('.titlenav')!.getBoundingClientRect().left < 20)
    await main.evaluate((win) => win.setFullScreen(false))
    await w.waitForFunction(() => document.querySelector('.titlenav')!.getBoundingClientRect().left >= 75)
  }
  assert.deepEqual((await state()).runs.filter((r: any) => r.status !== 'done').map((r: any) => r.job + ': ' + r.text), [])
  assert.deepEqual(errors, [])
  console.log('Dia smoke test passed', shots)
} catch (e) {
  await shot('dia-failure')
  console.error(errors, await w.locator('body').innerText())
  throw e
} finally {
  await app.close()
}
