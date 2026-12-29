/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import axe from 'axe-core'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'
import { weekStart } from '../../src/shared/week'

const shots = process.env.SHOTS ?? join(tmpdir(), 'focus-week')
mkdirSync(shots, { recursive: true })
const data = realpathSync(mkdtempSync(join(tmpdir(), 'relay-focus-')))
const now = Date.now(), last = weekStart(now) - 3 * 86400e3
const shop = join(data, 'shop-site'), trip = join(data, 'travel-notes')
mkdirSync(shop); mkdirSync(trip)
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', notifyApproval: true, notifyDone: true } as any)
const site = db.addProject(shop, 'shop-site'), notes = db.addProject(trip, 'travel-notes')
const chat = (title: string, projectId: string | null, at: number) => {
  const s = db.createSession({ title, projectId, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'off' } as any)
  db.addMessage({ sessionId: s.id, role: 'user', content: 'Can you help?', meta: {} }); db.addMessage({ sessionId: s.id, role: 'assistant', content: 'Yes.', meta: {} })
  ;(db as any).db.prepare('UPDATE session SET created_at = ? WHERE id = ?').run(at, s.id)
  ;(db as any).db.prepare('UPDATE message SET created_at = ? WHERE session_id = ?').run(at, s.id)
  return s.id
}
const work = chat('Shop work', site.id, last), other = chat('Notes work', notes.id, last), plain = chat('Weekend in Lisbon', null, now - 60000)
const thread = (id: string, sessionId: string, title: string, at: number, o: any = {}) => db.savePlan({ id, sessionId, version: 1, title, status: 'done', planningUsage: null, withinBudget: true, autoApprove: false, createdAt: at, finishedAt: at,
  rows: [{ id: 'r1', title, status: o.status ?? 'done', dependsOn: [], attempts: 1, resultSummary: o.said ?? 'Done.', assignment: { engine: 'claude', model: 'sonnet', effort: 'medium' }, estimate: { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 0, confidence: 'high' } } }], ...o } as any)
thread('coupons', work, 'Add coupons', now - 60000, { status: 'draft', finishedAt: undefined })
const named = ['Faster search', 'Fix the cart total', 'Size guide', 'Gift cards', 'Cleaner receipts', 'Wish list']
named.forEach((t, i) => thread(`d${i}`, work, t, last + i * 1000, { mergedAt: last + i * 1000 }))
thread('bad', other, 'Offline maps', last, { status: 'failed', said: 'The map files were too big to store.', resolvedAt: last })
const use = (sessionId: string, planId: string | null, engine: string, model: string, output: number, at = last) => {
  db.addUsage({ sessionId, projectId: null, subtaskId: planId && `${planId}/r1`, kind: null, engine, model, tier: 'mid', input: 0, output, cacheRead: 0, cacheWrite: 0, heavyEq: 1, role: 'direct' })
  ;(db as any).db.prepare('UPDATE usage SET at = ? WHERE rowid = (SELECT max(rowid) FROM usage)').run(at)
}
use(work, 'd0', 'claude', 'sonnet', 52000); use(work, 'd1', 'claude', 'sonnet', 21000); use(other, 'bad', 'claude', 'sonnet', 17000); use(work, null, 'claude', 'sonnet', 6000); use(work, 'd2', 'claude', 'sonnet', 3000); use(work, 'd3', 'codex', 'gpt-6-sol', 9000)
db.addLimitSnapshot('claude', 'Weekly', 63, null, true); (db as any).db.prepare('UPDATE limit_snapshot SET read_at = ?').run(last)
db.close()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data, OLLAMA_HOST: '127.0.0.1:9' } as Record<string, string> })
await app.evaluate(({ Notification }) => { const said: string[] = (globalThis as any).said = []; Notification.prototype.show = function (this: any) { said.push(`${this.title}: ${this.body}`) } })
const said = () => app.evaluate(() => (globalThis as any).said as string[])
const w: Page = await app.firstWindow()
w.setDefaultTimeout(15000)
await w.setViewportSize({ width: 1360, height: 900 })
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const home = w.locator('.home'), side = w.locator('.sb')
const call = (name: string, ...args: any[]): Promise<any> => w.evaluate(([n, a]) => (window as any).relay.call(n, ...a), [name, args] as const)
const shot = async (n: string) => { await w.waitForTimeout(900); await w.screenshot({ path: join(shots, `${n}.png`) }) }
const until = async (what: string, ok: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await w.waitForTimeout(200) } throw new Error('Timed out: ' + what) }
const scan = async (name: string) => {
  await w.evaluate((s) => { if (!(window as any).axe) (0, eval)(s) }, axe.source)
  assert.deepEqual(await w.evaluate(async () => (await (window as any).axe.run({ include: [['.home'], ['.sb']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } })).violations.map((v: any) => [v.id, v.nodes.map((n: any) => n.html.slice(0, 140) + n.failureSummary)])), [], name)
}
const goHome = async () => { await w.keyboard.press('Escape'); await w.getByTitle('New chat ⌘N').click(); await home.waitFor() }
try {
  await goHome()
  await home.getByRole('button', { name: '1 needs you' }).waitFor()
  await home.getByRole('button', { name: /^Last week/ }).waitFor()
  await shot('home'); await scan('home')
  await home.getByRole('button', { name: /^Last week/ }).click()
  const week = home.getByRole('region', { name: 'Look back' })
  await week.getByRole('heading', { name: 'Last week' }).waitFor()
  await week.getByText('63% of the weekly limit at its highest').waitFor()
  await week.getByText('The map files were too big to store.').waitFor()
  assert.equal(await week.getByRole('region', { name: 'Finished' }).locator('.week-row').count(), 3)
  await shot('week'); await scan('week')
  await week.getByRole('button', { name: '3 more' }).click()
  assert.equal(await week.getByRole('region', { name: 'Finished' }).locator('.week-row').count(), 6)
  await week.getByRole('button', { name: 'The week after' }).click()
  await week.getByRole('heading', { name: 'This week' }).waitFor()
  await week.getByText('1 chat answered.').waitFor()
  await w.keyboard.press('Escape')
  await week.waitFor({ state: 'detached' })
  await home.getByRole('button', { name: 'Look back' }).click()
  await week.getByRole('heading', { name: 'This week' }).waitFor()
  await week.getByRole('button', { name: 'The week before' }).click()
  await week.getByRole('button', { name: /Offline maps/ }).first().click()
  await w.locator('.river-page').waitFor()
  console.log('ok the look back tells the week and opens its threads')

  await goHome()
  await home.getByRole('button', { name: 'Focus' }).click()
  await shot('menu'); await scan('menu')
  await w.getByRole('menuitem', { name: '1 hour' }).click()
  await home.getByText(/^Focus until .* · 1 held$/).waitFor()
  assert.equal(await side.getByText('Needs you').count(), 0)
  await call('send', plain, 'ASK_INPUT')
  await home.getByText(/· 2 held$/).waitFor()
  assert.equal(await side.getByText('Which color?').count(), 0)
  assert.deepEqual(await said(), [], 'no alert')
  assert.equal(await app.evaluate(() => /waiting/.test((globalThis as any).testTrays[0]?.title ?? '')), false)
  await shot('held'); await scan('held')
  const opened = app.waitForEvent('window')
  await app.evaluate(() => { (globalThis as any).testTrays[0].emit('click') })
  const bar = await opened
  await bar.getByText(/^Focus until .* · 2 held$/).waitFor()
  await bar.waitForTimeout(600); await bar.screenshot({ path: join(shots, 'bar.png') })
  assert.equal(await bar.getByText(/Which color|question for you/).count(), 0)
  await side.getByText('Weekend in Lisbon').first().click()
  await w.locator('.transcript, .chat-look').getByText('Which color?').first().waitFor()
  console.log('ok focus time holds questions, and the chat itself still shows its own')

  await side.getByRole('button', { name: 'End focus' }).click()
  await home.getByText('1 of 2').waitFor()
  await home.getByRole('heading', { name: 'Which color?' }).waitFor()
  await side.locator('.sb-need').first().waitFor()
  await shot('together'); await scan('together')
  console.log('ok ending it shows them together')

  await goHome()
  await call('startFocus', 0.02)
  await until('the alert', async () => (await said()).length > 0)
  assert.deepEqual(await said(), ['Focus time is over: 2 things need you.'])
  await w.getByText('Focus time is over. 2 things need you.').waitFor()
  await w.getByRole('button', { name: 'See them' }).click()
  await home.getByText('1 of 2').waitFor()
  console.log('ok the clock ends it with one alert')

  await call('saveSettings', { theme: 'light', motion: 'reduce' }); await w.locator('.app.lt').waitFor()
  await call('startFocus', null); await home.getByText('Focus time · 2 held').waitFor()
  await home.getByRole('button', { name: 'Look back' }).click(); await week.waitFor(); await week.getByRole('button', { name: 'The week before' }).click(); await week.getByText('63% of').waitFor()
  await shot('light'); await scan('light')
  await w.setViewportSize({ width: 960, height: 620 }); await shot('small')
  assert.ok(await home.evaluate((e) => e.scrollWidth <= e.clientWidth))
  await w.setViewportSize({ width: 1360, height: 900 }); await call('saveSettings', { theme: 'dark', zoom: 150 }); await shot('zoom')
  assert.deepEqual(errors, [])
  console.log('focus-week e2e passed', shots)
} catch (e) { await shot('fail'); throw e } finally { await app.close() }
