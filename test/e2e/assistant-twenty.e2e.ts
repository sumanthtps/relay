import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { DiaStore } from '../../src/core/dia/store'
import { dateKey, defaults, type DiaItem, type Meeting } from '../../src/shared/dia'

// The twenty additions to the assistant, on the page. No model and no job runs here.
const home = mkdtempSync(join(tmpdir(), 'twenty-')), shots = process.env.SHOTS || home
mkdirSync(shots, { recursive: true })
const at = (h: number, m = 0, add = 0) => { const d = new Date(); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h, m) }
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: (process.env.THEME ?? 'dark') as 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.kvSet('dia:settings', { ...defaults, weekends: true })
const store = new DiaStore(db)
const item = (id: string, title: string, more: Partial<DiaItem> = {}) => store.put('items', { id, title, source: 'Manual', url: '', detail: '', at: at(8), first: at(8), status: 'open', ...more })
item('bank', 'Call the bank', { priority: 'high', delays: 4, estimate: 15 })
item('slides', 'Draft the launch slides', { estimate: 90, start: at(11, 15), due: at(23, 59) })
item('budget', 'Ask about the budget', { raise: 'Leah' })
item('launch', 'Launch day', { due: at(23, 59, 12), countdown: true })
for (const [n, t] of ['Renew the passport', 'Return the parcel', 'Send the form', 'Fix the tap'].entries()) item('late' + n, t, { due: at(23, 59, -3 - n), estimate: 30 })
item('login', 'Fix the login page', { status: 'done', completedAt: at(15, 0, -1) })
const meet = (id: string, title: string, start: number, end: number, more: Partial<Meeting> = {}) => store.put('meetings', { id, title, source: 'Manual', url: '', detail: '', at: start, start, end, notes: '', ...more })
meet('sync', 'Design sync', at(11), at(12), { detail: JSON.stringify({ with: ['Leah Kim'], join: 'https://meet.google.com/abc-defg-hij' }) })
meet('past', 'Pricing review', at(10, 0, -2), at(11, 0, -2), { recap: 'Settled', recapData: { glance: 'Pricing is settled.', decisions: ['Keep one price', 'Tell customers in January'] } })
store.put('runs', { id: 'brief', job: 'morning', status: 'done', at: at(8, 30), ended: at(8, 31), text: 'A quiet day.', data: { glance: 'A quiet day.' }, links: [], tokens: 0, late: false })
const back = (n: number) => dateKey(new Date(at(12, 0, -n)))
db.kvSet('dia:habits', [{ id: 'walk', title: 'Walk', at: at(8, 0, -9), days: [back(1), back(2), back(3), back(5)] }])
db.close()
const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '-r', resolve('test/e2e/helpers/no-ollama.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } as any })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(9000)
  w.on('pageerror', (e) => errors.push(e.message))
  await w.addInitScript((shift) => {
    const Real = Date
    ;(globalThis as any).Date = class extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [number])); else super(Real.now() + shift) } static now() { return Real.now() + shift } }
  }, at(9, 40) - Date.now())
  await w.reload()
  await w.setViewportSize({ width: 1264, height: 860 })
  const button = (name: string | RegExp) => w.getByRole('button', { name, exact: typeof name === 'string' }).first()
  const box = w.getByRole('textbox', { name: 'Add, find or ask' }), sheet = w.locator('.day-sheet'), todo = w.locator('.day-todo')
  const state = () => w.evaluate(() => (window as any).relay.call('diaState')), one = async (title: string) => (await state()).items.find((i: any) => i.title === title)
  const until = async (what: string, ok: () => Promise<unknown>) => { for (let i = 0; i < 50; i++) { if (await ok()) return; await w.waitForTimeout(120) } assert.fail(what) }
  const snap = async (n: string) => { await w.waitForTimeout(900); await w.screenshot({ path: join(shots, n + '.png') }) }
  const fits = async (where: string) => assert(await w.evaluate(() => [...document.querySelectorAll('.day,.day-read,.day-sheet,.day-todo,.day-strip')].every((e) => e.scrollWidth <= e.clientWidth + 1)), 'nothing is cut off in ' + where)
  const clean = async (where: string, root: string) => { await w.evaluate(axe.source); const bad = await w.evaluate(async (r) => (await (window as any).axe.run(r)).violations.map((v: any) => v.id + ' ' + v.nodes.map((n: any) => n.html.slice(0, 160)).join(' | ')), root); assert.deepEqual(bad, [], where) }
  const undo = () => w.locator('.day-toast').getByRole('button', { name: 'Undo' }).click()
  await w.locator('.sb').waitFor()
  await w.keyboard.press('Meta+2')

  // 18, 19 and 3 are on the day itself.
  const strip = w.getByRole('group', { name: 'Habits and dates' })
  await strip.getByText('days to Launch day').waitFor()
  assert.match((await strip.innerText()).replace(/\s+/g, ' '), /Walk 3 12\s?days to Launch day/)
  await strip.getByRole('checkbox', { name: /Walk/ }).click()
  await until('the habit is ticked', async () => (await state()).habits[0].days.includes(dateKey(new Date())))
  await w.getByText('You have put this off 4 times.').waitFor()
  await snap('1-day'); await fits('the day'); await clean('the day', '.day-read')
  // 11. The clock.
  await w.locator('.day-read').getByRole('button', { name: 'Time how long this takes' }).click()
  await w.locator('.day-clock', { hasText: 'Call the bank' }).waitFor()
  await w.locator('.day-clock').getByRole('button', { name: 'Stop the clock' }).click()
  await w.locator('.day-clock').waitFor({ state: 'detached' })

  // 1 and 2, typed.
  const type = async (text: string) => { await box.fill(text); await box.press('Enter') }
  await type('waiting for Omar to send the invoice')
  await type('Learn the cello someday')
  await until('both are kept', async () => (await one('Send the invoice'))?.waiting?.who === 'Omar' && (await one('Learn the cello'))?.someday)
  // 5. A pasted list.
  await box.focus()
  await box.evaluate((el) => { const d = new DataTransfer(); d.setData('text/plain', '- Book flights\n- [ ] Pack tomorrow\n- Water plants every 2 weeks'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })
  const list = w.getByRole('region', { name: 'Pasted list' })
  await list.getByRole('checkbox', { name: 'Book flights' }).click()
  await snap('2-paste'); await clean('the pasted list', '.day-sheet')
  await list.getByRole('button', { name: 'Add 2' }).click()
  await until('the two are added', async () => (await one('Water plants'))?.every === 2 && !(await one('Book flights')))
  // 7. What is late.
  await button(/ to-dos?$/).click()
  await sheet.getByRole('button', { name: 'Over the coming days' }).click()
  await until('three today, one later', async () => { const l = (await state()).items.filter((i: any) => i.id.startsWith('late')); return l.filter((i: any) => i.due === at(23, 59)).length === 3 && l.some((i: any) => i.due === at(23, 59, 1)) })
  await undo()
  await until('undo puts the dates back', async () => (await state()).items.filter((i: any) => i.id.startsWith('late')).every((i: any) => i.due < at(0)))
  await snap('3-todos'); await fits('to-dos'); await clean('to-dos', '.day-sheet')
  // 4. What fits.
  await sheet.getByRole('button', { name: /Time I have/ }).click()
  await w.getByRole('option', { name: 'Fits in 15 min' }).click()
  await sheet.getByRole('button', { name: /^Call the bank/ }).waitFor()
  assert.equal(await sheet.getByRole('button', { name: /^Renew the passport/ }).count(), 0)
  await sheet.getByRole('button', { name: /Time I have/ }).click()
  await w.getByRole('option', { name: 'Any length' }).click()
  // 6. Several at once.
  await sheet.getByRole('button', { name: 'Choose several' }).click()
  await sheet.getByRole('checkbox', { name: 'Choose Fix the tap' }).click()
  await sheet.getByRole('checkbox', { name: 'Choose Send the form' }).click()
  await snap('4-several')
  await sheet.getByRole('textbox', { name: 'Add to a list' }).fill('#home')
  await sheet.getByRole('textbox', { name: 'Add to a list' }).press('Enter')
  await until('both are on the list', async () => (await one('Fix the tap')).tags?.includes('home') && (await one('Send the form')).tags?.includes('home'))
  // Each view.
  const view = async (name: string) => { await sheet.getByRole('group', { name: 'Show' }).getByRole('button', { name: new RegExp('^' + name) }).click(); await snap('5-' + name.toLowerCase()); await fits(name); await clean(name, '.day-sheet') }
  await view('Waiting')
  await sheet.getByText('Waiting for Omar').waitFor()
  await view('Someday')
  await sheet.getByRole('button', { name: 'Do it now' }).click()
  await until('it is back', async () => !(await one('Learn the cello')).someday)
  await view('Habits')
  await sheet.getByRole('textbox', { name: 'New habit' }).fill('Read')
  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await sheet.getByRole('button', { name: 'Remove Read' }).click()
  await undo()
  await sheet.getByRole('button', { name: 'Remove Read' }).waitFor()
  await view('Checklists')
  await sheet.getByRole('button', { name: 'New checklist' }).click()
  await sheet.getByRole('textbox', { name: 'Checklist name' }).fill('Pack for a trip')
  await sheet.getByRole('textbox', { name: 'Steps' }).fill('Passport\nCharger')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await sheet.getByText('Passport, Charger').waitFor()
  await view('Decisions')
  await sheet.getByText('Keep one price').waitFor()
  await view('Standup')
  assert.match(await sheet.getByRole('textbox', { name: 'Standup note' }).inputValue(), /^Yesterday\n- Fix the login page\n\nToday\n[\s\S]*Waiting for\n- Omar: Send the invoice$/)
  await view('Checklists')
  await sheet.getByRole('button', { name: 'Start', exact: true }).click()
  await todo.getByText('Charger').waitFor()
  // 8, 9, 13: on the to-do itself.
  await todo.getByRole('button', { name: /^Repeats/ }).click()
  await w.getByRole('option', { name: 'Every week', exact: true }).click()
  await todo.getByRole('button', { name: /^How often/ }).click()
  await w.getByRole('option', { name: 'Every 2 weeks' }).click()
  await todo.getByRole('button', { name: /^Counted from/ }).click()
  await w.getByRole('option', { name: 'Once done' }).click()
  const trip = () => one('Pack for a trip')
  await until('the repeat is kept', async () => { const i = await trip(); return i.repeat === 'week' && i.every === 2 && i.fromDone })
  await w.evaluate(([id, due]) => (window as any).relay.call('diaEditTask', id, { due }), [(await trip()).id, at(15)] as const)
  await todo.getByRole('button', { name: /^Remind me/ }).click()
  await w.getByRole('option', { name: '1 h before' }).click()
  await todo.getByText(/You will be reminded today at (2:00|14:00)/).waitFor()
  await todo.getByRole('combobox', { name: 'Bring up' }).fill('Design sync')
  await todo.getByRole('combobox', { name: 'Bring up' }).blur()
  await until('the meeting is kept', async () => (await trip()).raise === 'Design sync')
  await todo.getByRole('textbox', { name: 'Title' }).focus()
  await snap('6-todo'); await fits('a to-do'); await clean('a to-do', '.day-todo')
  await todo.getByRole('button', { name: 'Close' }).click()
  // 16. A clash in the plan, moved in one press.
  await button('Plan').click()
  await w.getByText('Design sync and Draft the launch slides overlap').waitFor()
  await snap('7-plan'); await fits('the plan'); await clean('the plan', '.day-read')
  await w.getByRole('button', { name: /^Move to .*: Draft the launch slides/ }).click()
  await w.getByRole('group', { name: 'Clashes' }).waitFor({ state: 'detached' })
  // 17. The week.
  await button('Week').click()
  await button('Spread my to-dos').click()
  await until('they are placed', async () => (await state()).items.filter((i: any) => i.start).length > 4)
  await snap('8-week'); await fits('the week'); await clean('the week', '.day-read')
  // 13 and 14. Before the meeting.
  await button('Day').click()
  await w.locator('.day-stop', { hasText: 'Design sync' }).waitFor()
  await w.evaluate(() => { (window as any).open = (u: string) => { (window as any).opened = u } })
  await w.locator('.day-sun').focus()
  for (let i = 0; i < 9 && !(await w.getByRole('button', { name: 'Join' }).count()); i++) { await w.keyboard.press('ArrowRight'); await w.waitForTimeout(250) }
  await w.locator('.day-read').getByText('Ask about the budget').waitFor()
  await snap('9-meeting'); await clean('before a meeting', '.day-read')
  await button('Join').click()
  assert.equal(await w.evaluate(() => (window as any).opened), 'https://meet.google.com/abc-defg-hij')
  await button('Tell me 5 minutes before each meeting').click()
  await until('the heads-up is on', async () => (await state()).settings.headsUp === 5)
  // 12. A chat, with the words ready and nothing sent.
  await button(/ to-dos?$/).click()
  await sheet.getByRole('button', { name: /^Call the bank/ }).click()
  await todo.getByRole('button', { name: 'Work on it in a chat' }).click()
  await until('the words are in the box', async () => (await w.locator('#composer').innerText().catch(() => '')).includes('Call the bank') || (await w.locator('#composer').inputValue().catch(() => '')).includes('Call the bank'))
  await until('the chat is kept', async () => (await one('Call the bank')).chat)
  await snap('10-chat')
  // Narrow.
  await w.setViewportSize({ width: 780, height: 760 })
  await w.keyboard.press('Meta+2')
  await button(/ to-dos?$/).click()
  await snap('11-narrow'); await fits('a narrow window')
  assert.deepEqual(errors, [])
  console.log('assistant-twenty ok')
} catch (e) { const w = app.windows()[0]; await w?.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}); console.log('page errors', errors); throw e } finally { await app.close() }
