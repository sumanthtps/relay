// Calendar events with nobody else invited sit on the assistant's day as your own time, and give way to a meeting.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { DiaStore } from '../../src/core/dia/store'
import { defaults } from '../../src/shared/dia'

const home = mkdtempSync(join(tmpdir(), 'own-time-')), shots = process.env.SHOTS || home
mkdirSync(shots, { recursive: true })
const at = (h: number, m = 0) => { const d = new Date(); return +new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m) }
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
db.kvSet('dia:settings', { ...defaults, model: 'haiku', transcribe: true })
const store = new DiaStore(db)
const event = (id: string, title: string, start: number, end: number, alone: boolean) => store.put('meetings', { id, title, source: 'google-calendar', url: 'https://calendar.google.com/' + id, detail: '', at: start, start, end, notes: '', alone } as any)
event('focus', 'Write the budget', at(9, 30), at(12), true)
event('review', 'Launch review', at(10), at(10, 45), false)
event('dentist', 'Dentist', at(15), at(16), true)
store.put('runs', { id: 'today', job: 'morning', status: 'done', at: at(8), ended: at(8, 1), text: 'A quiet day.', data: { glance: 'A quiet day.' } } as any)
db.close()

const errors: string[] = []
const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, FAKE_DIA: '1', HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(8000); w.on('pageerror', (e) => errors.push(e.message))
  await w.addInitScript(() => {
    const Real = Date, to = Number(localStorage.getItem('test.at')), shift = to ? to - Real.now() : 0
    ;(globalThis as any).Date = class extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [number])); else super(Real.now() + shift) } static now() { return Real.now() + shift } }
  })
  await w.setViewportSize({ width: 1264, height: 860 })
  const read = w.locator('.day-read'), notes = read.getByRole('button', { name: 'Take notes' }), calendar = read.getByRole('button', { name: 'Open in Calendar' })
  const go = async (time: number, name: string) => {
    await w.evaluate((t) => localStorage.setItem('test.at', String(t)), time)
    await w.reload(); await w.locator('.sb').waitFor(); await w.waitForTimeout(500); await w.keyboard.press('Meta+2'); await read.waitFor()
    for (const theme of ['dark', 'light']) { await w.evaluate((t) => (window as any).relay.call('saveSettings', { theme: t }), theme); await w.waitForTimeout(1300); await w.screenshot({ path: join(shots, `${name}-${theme}.png`) }) }
    return read.innerText()
  }
  let text = await go(at(9, 40), 'focus')
  assert.match(text, /Write the budget, until/); assert(await calendar.isVisible()); assert.equal(await notes.count(), 0, 'your own time is not listened to')
  const next = w.locator('.day-stop:not(.hide)', { hasText: 'Launch review' })
  if (await next.count()) assert((await next.boundingBox())!.x > (await w.locator('.day-stop', { hasText: 'Brief' }).boundingBox())!.x + 200, 'what comes next is not drawn before now')
  text = await go(at(10, 20), 'overlap')
  assert.match(text, /Launch review, until/); assert(await notes.isVisible()); assert.equal(await calendar.count(), 0)
  text = await go(at(11), 'after')
  assert.match(text, /Write the budget, until/, 'your own time comes back when the meeting ends')
  text = await go(at(14, 50), 'before-dentist')
  assert.doesNotMatch(text, /Prepare now/)
  text = await go(at(15, 20), 'dentist')
  assert.match(text, /Dentist, until/); assert.equal(await notes.count(), 0)
  assert.deepEqual(errors, [])
  console.log('own time ok')
} finally { await app.close() }
