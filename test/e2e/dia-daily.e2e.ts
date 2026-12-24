import { _electron as electron, type Page } from 'playwright'
import axe from 'axe-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { DiaStore, day } from '../../src/core/dia/store'
import { dateKey, defaults, period, type DiaItem, type Meeting } from '../../src/shared/dia'

const home = mkdtempSync(join(tmpdir(), 'dia-daily-'))
const shots = process.env.SHOTS || home
mkdirSync(shots, { recursive: true })
const quiet = ['-r', resolve('test/e2e/helpers/quiet.cjs')]
const at = (h: number, m = 0, add = 0) => { const d = new Date(); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h, m) }
const today = dateKey(new Date())

function seed(dir: string, full: boolean) {
  mkdirSync(dir, { recursive: true })
  const db = new RelayDb(join(dir, 'relay.db'))
  db.saveSettings({ onboarded: true, theme: (process.env.THEME as 'light') || 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  if (!full) db.kvSet('dia:settings', { ...defaults, model: 'haiku' })
  if (full) {
    db.kvSet('dia:fire:digest:' + today, Date.now())
    const store = new DiaStore(db)
    db.kvSet('dia:settings', { ...defaults, enabled: false, ai: true, model: 'haiku', sources: ['google-calendar', 'gmail'] })
    const item = (id: string, title: string, more: Partial<DiaItem> = {}) => store.put('items', { id, title, source: 'Manual', url: '', detail: '', at: at(8), first: at(8), status: 'open', ...more })
    item('a-notes', 'Name an owner for the launch notes', { day: today, source: 'slack', url: 'https://example.org/slack', why: 'Ravi asked yesterday. The review stalls without a name.', draft: 'Ravi, could you take the launch notes? I will review them tonight.' })
    item('b-leah', 'Answer Leah about June', { day: today, source: 'gmail', url: 'https://example.org/mail', why: 'She has asked twice.', proof: { text: 'You replied at 10:12', url: 'https://example.org/sent' } })
    item('c-lease', 'Send the lease reply', { day: today, due: at(16), why: 'The renewal lapses today.' })
    item('books', 'Return the library books', { due: at(23, 59, 1) })
    item('retro', 'Pick a date for the retro')
    item('past', 'Freeze the launch build', { status: 'done', completedAt: at(15, 0, -1) })
    store.put('runs', { id: 'brief', job: 'morning', at: at(8, 30), status: 'done', tokens: 10, late: false, links: [], text: 'Brief', skipped: ['notion', 'Slack (off)'], data: {
      glance: 'A quiet start, then a busy middle. Launch review at 11:00 still needs [0|an owner] for the notes. [1|Leah] has asked twice. The [2|lease reply] is due by 16:00.',
      top: [{ title: 'Notes', item: 'a-notes' }, { title: 'Leah', item: 'b-leah' }, { title: 'Lease', item: 'c-lease' }] } })
    store.put('runs', { id: 'yesterday', job: 'daily', at: at(18, 0, -1), status: 'done', tokens: 10, late: false, links: [], text: 'Yesterday', data: { done: ['Froze the launch build'], slipped: ['The beta question'], next: ['Name an owner'] } })
    const meet = (id: string, title: string, start: number, end: number, more: Partial<Meeting> = {}) => store.put('meetings', { id, title, source: 'google-calendar', url: 'https://example.org/' + id, detail: '', at: start, start, end, notes: '', ...more })
    meet('launch', 'Launch review', at(11), at(11, 45), { prepData: { glance: 'Last week the date stayed open and nobody owned the notes.', questions: ['Is Monday still realistic?', 'Who writes the notes?'], agenda: ['The date', 'The notes'] } })
    meet('sync', 'Design sync', at(16, 30), at(17))
    meet('standup', 'Morning standup', at(9, 50), at(10), { recap: 'Settled.', recapData: { glance: 'The build is frozen and support is ready.', decisions: ['Keep the build frozen'], actions: [{ title: 'Ask support about a beta', owner: 'You', due: at(23, 59, 1) }], questions: ['Do we need a beta group?'] } })
    meet('tomorrow', 'Handbook review', at(10, 0, 1), at(11, 0, 1))
    store.put('runs', { id: 'digest', job: 'digest', at: at(9), status: 'done', tokens: 10, late: false, links: [], text: '' })
    ;['Small models that check their own retrieval', 'Electron cuts idle memory', 'Why agent benchmarks disagree'].forEach((title, i) =>
      store.put('digest', { id: 'https://example.org/story' + i, url: 'https://example.org/story' + i, title, source: 'Research', at: at(9) - i, detail: 'A 3B model learns to say when the passage it found does not answer the question.', topics: ['RAG'], score: 6 - i, vote: 0, why: 'RAG · You follow retrieval' }))
    store.put('plans', { id: 'last', at: at(9, 0, -7), level: 'week', period: period('week', new Date(Date.now() - 7 * day)), goals: 'Finish onboarding\nPublish the handbook', accepted: true, completedGoals: ['Finish onboarding'] })
    store.put('plans', { id: 'week', at: at(9), level: 'week', period: period('week', new Date()), goals: 'Agree the launch date\nClear the lease', accepted: false })
    db.kvSet('dia:days', Object.fromEntries(Array.from({ length: 60 }, (_, i) => [dateKey(new Date(at(9, 0, -i - 2))), (i * 7) % 6])))
  }
  db.close()
  return dir
}
const errors: string[] = []
async function open(dir: string, hour?: number) {
  const app = await electron.launch({ args: [...quiet, '.'], env: { ...process.env, FAKE_DIA: '1', HOME: dir, RELAY_DATA_DIR: dir, RELAY_USER_DATA: join(dir, 'profile') } })
  const w = await app.firstWindow()
  w.setDefaultTimeout(8000)
  w.on('pageerror', (e) => errors.push(e.message))
  w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  if (hour !== undefined) {
    await w.addInitScript((shift) => {
      const Real = Date
      ;(globalThis as any).Date = class extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [number])); else super(Real.now() + shift) } static now() { return Real.now() + shift } }
    }, at(Math.floor(hour), (hour % 1) * 60) - Date.now())
    await w.reload()
  }
  await w.setViewportSize({ width: 1264, height: 860 })
  await w.getByRole('button', { name: 'My Assistant', exact: true }).first().click()
  await w.locator('.day-scene').waitFor()
  return { app, w }
}
const snap = async (w: Page, name: string) => { await w.waitForTimeout(1500); await w.screenshot({ path: join(shots, name + '.png') }) }
const fits = (w: Page) => w.evaluate(() => [...document.querySelectorAll('.day,.day-read,.day-sheet')].every((e) => e.scrollWidth <= e.clientWidth + 1))
const items = (w: Page) => w.evaluate(async () => Object.fromEntries((await (window as any).relay.call('diaState')).items.map((i: any) => [i.title, i])))

// `first` or `day` runs one half, so the two can run side by side.
const part = process.argv[2]
if (part !== 'day') {
const first = await open(seed(join(home, 'first'), false))
try {
  const { w } = first
  await w.getByRole('heading', { name: /^Dia can read ahead/ }).waitFor()
  await w.getByRole('button', { name: 'Gmail', pressed: true }).waitFor()
  await w.getByRole('button', { name: 'Notion', pressed: true }).click()
  await snap(w, 'first')
  await w.getByRole('button', { name: 'Start my mornings' }).click()
  await w.locator('.day-drop').first().waitFor({ state: 'attached', timeout: 15000 })
  const state = await w.evaluate(() => (window as any).relay.call('diaState'))
  assert.equal(state.settings.enabled && state.settings.ai, true)
  assert.deepEqual(state.settings.sources, ['google-calendar', 'gmail', 'slack', 'linear'])
  assert(state.runs.some((r: any) => r.job === 'morning' && r.status === 'done'))
} catch (error) { await first.w.screenshot({ path: join(shots, 'first-failure.png') }); console.error(errors, await first.w.locator('.day-read').innerText()); throw error } finally { await first.app.close() }
}
if (part === 'first') { assert.deepEqual(errors, []); console.log('Dia daily first run works', shots); process.exit(0) }

const { app, w } = await open(seed(join(home, 'full'), true), 10 + 1 / 6)
const button = (name: string | RegExp) => w.getByRole('button', { name, exact: typeof name === 'string' }).first()
const read = w.locator('.day-read')
try {
  await app.evaluate(({ ipcMain, shell }) => {
    const calls: unknown[][] = ((globalThis as any).calls = [])
    shell.openExternal = async (url: string) => { calls.push(['open', url]) }
    ipcMain.removeHandler('relay:diaSendDraft')
    ipcMain.handle('relay:diaSendDraft', (_e, ...a) => { calls.push(['send', ...a]); return { ok: true } })
  })
  const calls = () => app.evaluate(() => (globalThis as any).calls as unknown[][])

  await read.getByRole('button', { name: 'an owner' }).waitFor()
  await read.getByRole('textbox', { name: 'Reply' }).waitFor()
  await snap(w, 'brief')
  await read.getByRole('textbox', { name: 'Reply' }).fill('Ravi, the notes are yours.')
  await button('Send with Dia').click()
  assert.deepEqual(await calls(), [['send', 'a-notes', 'Ravi, the notes are yours.']])
  assert.equal((await items(w))['Name an owner for the launch notes'].status, 'open', 'sending never ticks work off')

  await read.getByRole('button', { name: 'Leah', exact: true }).click()
  await w.getByText('You replied at 10:12').waitFor()
  await snap(w, 'proof')
  await button('Yes, done').click()
  await w.waitForTimeout(250)
  await w.screenshot({ path: join(shots, 'falling.png') })
  await w.getByText('Answer Leah about June, done').waitFor()
  assert.equal((await items(w))['Answer Leah about June'].status, 'done')
  await button('Undo').click()
  await w.waitForFunction(async () => (await (window as any).relay.call('diaState')).items.find((i: any) => i.id === 'b-leah').status === 'open')
  await button('Not yet').click()
  await read.getByRole('button', { name: 'Done', exact: true }).waitFor()

  await button('Read').click()
  await read.getByText('Small', { exact: true }).waitFor()
  await snap(w, 'read')
  await button('Keep').click()
  await read.getByText('Electron').waitFor()
  await button('Skip').click()
  await read.getByText('benchmarks').waitFor()
  await button('Skip').click()
  await read.getByRole('heading', { name: 'Kept', exact: true }).waitFor()
  await snap(w, 'read-end')

  await w.locator('.day-pill').first().click()
  await read.getByText('Ask support about a beta').waitFor()
  await snap(w, 'recap')
  await read.getByRole('button', { name: 'Add', exact: true }).click()
  await read.getByRole('button', { name: 'Added' }).waitFor()
  assert((await items(w))['Ask support about a beta'].due)

  await button('Launch review').click()
  await read.getByText('Who writes the notes?').waitFor()
  await read.getByRole('textbox', { name: 'Your notes' }).fill('Ask about Thursday')
  await snap(w, 'live')
  await button('Close').click()
  await read.getByText('Where').waitFor()
  // Saved a moment after the page changes, so look until it is there: notes are kept when the light moves on.
  await w.waitForFunction(async () => (await (window as any).relay.call('diaState')).meetings.find((m: any) => m.id === 'launch').notes === 'Ask about Thursday')
  await snap(w, 'close')
  await button(/^Free/).click()
  await snap(w, 'free')
  const slider = w.getByRole('slider', { name: 'Time of day' })
  const before = Number(await slider.getAttribute('aria-valuenow'))
  await slider.focus()
  await slider.press('ArrowRight')
  await w.waitForFunction((b) => Number(document.querySelector('.day-sun')!.getAttribute('aria-valuenow')) === b + 15, before)

  for (const zoom of ['Week', 'Month', 'Quarter']) { await button(zoom).click(); await snap(w, zoom.toLowerCase()); assert(await fits(w), zoom) }
  await button('Week').click()
  await button('Keep them').click()
  await read.getByRole('checkbox', { name: 'Clear the lease' }).click()
  await read.getByRole('checkbox', { name: 'Clear the lease', checked: true }).waitFor()
  await button('Bring it').click()
  await read.getByRole('checkbox', { name: 'Publish the handbook' }).waitFor()
  await button('Change').click()
  await read.getByRole('textbox', { name: 'Goals for this week' }).fill('Agree the launch date\nPublish the handbook')
  await button('Save').click()
  await read.getByRole('checkbox', { name: 'Clear the lease' }).waitFor({ state: 'detached' })
  await button('Day').click()

  const box = w.getByRole('textbox', { name: 'Add, find or ask' })
  await box.fill('Handbook')
  await w.getByRole('region', { name: 'Found' }).getByRole('button', { name: 'Handbook review' }).click()
  await read.getByRole('button', { name: /^Handbook review/ }).click()
  await snap(w, 'other-day')
  await button('Back to today').click()
  await box.fill('launch build')
  await w.getByRole('region', { name: 'Found' }).getByText('Freeze the launch build').waitFor()
  await box.fill('Call Meera tomorrow at 3pm')
  await w.getByRole('region', { name: 'Found' }).getByRole('button', { name: /^Meeting/ }).waitFor()
  await snap(w, 'find')
  await box.press('Enter')
  await w.getByText('Added to your to-dos').waitFor()
  assert.equal((await items(w))['Call Meera'].due, at(15, 0, 1))
  await button(/^\d+ to-dos?$/).click()
  await snap(w, 'all')
  await w.getByRole('region', { name: 'To-dos' }).locator('.day-li').filter({ hasText: 'Pick a date for the retro' }).getByRole('button', { name: 'Tomorrow' }).click()
  await w.getByRole('region', { name: 'To-dos' }).getByRole('heading', { name: 'Put off' }).waitFor()
  await w.keyboard.press('Escape')

  await w.evaluate(axe.source)
  const check = async (name: string) => {
    const bad = await w.evaluate(async () => (await (window as any).axe.run('.day', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations.map((v: any) => [v.id, ...v.nodes.map((n: any) => n.target.join(' ') + ' ' + (n.any[0]?.message ?? ''))]))
    assert.deepEqual(bad, [], name)
  }
  await button('Brief').click()
  await w.waitForTimeout(2000)
  await check('dark')
  await w.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
  await w.locator('.app.lt').waitFor()
  await snap(w, 'brief-light')
  await check('light')
  await button('Quarter').click(); await snap(w, 'quarter-light'); await button('Day').click()
  await w.setViewportSize({ width: 960, height: 640 })
  await snap(w, 'small'); assert(await fits(w), 'small')
  await w.setViewportSize({ width: 1264, height: 860 })

  await button('Close').click()
  await read.locator('.day-li').filter({ hasText: 'lease' }).getByRole('button', { name: 'Drop' }).click()
  await button('Close the day').click()
  await read.getByText('Kept for the morning').waitFor()
  await snap(w, 'night')
  const end = await items(w)
  assert.equal(end['Send the lease reply'].status, 'archived')
  assert.equal(end['Name an owner for the launch notes'].status, 'snoozed')

  // Taking notes: the page side only. No microphone and no real transcript.
  await app.evaluate('globalThis.__name = (f) => f')
  await app.evaluate(({ ipcMain, webContents }, start) => {
    const g = globalThis as any, real = (ipcMain as any)._invokeHandlers.get('relay:diaState')
    const tell = (type: string, data?: unknown) => webContents.getAllWebContents().forEach((c) => c.send('relay:event', { type, data }))
    g.tell = tell
    g.over = {}
    for (const name of ['diaState', 'diaApps', 'diaListen', 'diaStopAudio']) ipcMain.removeHandler('relay:' + name)
    ipcMain.handle('relay:diaState', async (...a) => { const s = await real(...a), v = s?.value ?? s; v.recording = g.over.on ? 'now' : ''; v.meetings = [{ id: 'now', title: 'Budget call', source: 'google-calendar', url: '', detail: '', at: start, start, end: start + 1800000, notes: '', recapData: g.over.caught }, ...v.meetings]; return s })
    ipcMain.handle('relay:diaApps', () => g.wrap([{ pid: '7', name: 'Finder' }, { pid: '9', name: 'zoom.us' }]))
    ipcMain.handle('relay:diaListen', (_e, ...a) => { g.calls.push(['listen', ...a]); g.over.on = true; tell('dia'); return g.wrap(undefined) })
    ipcMain.handle('relay:diaStopAudio', () => { g.calls.push(['stop']); g.over.on = false; tell('dia'); return g.wrap(undefined) })
    g.wrap = (x: unknown) => ({ ok: true, value: x })
    tell('dia')
  }, at(10, 5))
  await w.locator('.day-pill').first().click()
  await read.getByText('Budget').first().waitFor()
  await read.getByRole('button', { name: 'Take notes' }).click()
    const listen = read.getByRole('button', { name: /^Listen to:/ })
  await listen.waitFor()
  assert.match((await listen.getAttribute('aria-label'))!, /zoom\.us/, 'the call app is chosen')
  await read.getByRole('button', { name: 'Start', exact: true }).click()
  await read.getByText('Decisions land here').waitFor()
  await app.evaluate(() => { const g = globalThis as any; g.tell('dia-heard', { id: 'now', line: 'You: Can we move it to Friday?' }); g.tell('dia-heard', { id: 'now', line: 'Meeting: Friday works.' }) })
  await read.getByText('Friday works.').waitFor()
  await app.evaluate(() => { const g = globalThis as any; g.over.caught = { decisions: ['Move the budget to Friday'], actions: [{ title: 'Send the sheet', owner: 'You' }] }; g.tell('dia') })
  await read.getByText('Move the budget to Friday').waitFor()
  await snap(w, 'notes')
  await read.getByRole('button', { name: 'Stop taking notes' }).click()
  await read.getByRole('button', { name: 'Take notes' }).waitFor()
  assert.deepEqual((await calls()).slice(-2).map((c) => c.slice(0, 3)), [['listen', 'now', '9'], ['stop']])
  assert.deepEqual(errors, [])
  console.log('Dia daily works', shots)
} catch (error) {
  await w.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  console.error(shots, errors, await w.locator('.day-toast,.toast').allInnerTexts(), await read.innerText().catch(() => ''))
  throw error
} finally { await app.close() }
