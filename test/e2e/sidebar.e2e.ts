/// <reference lib="dom" />
import { _electron as electron, type Locator } from 'playwright'
import axe from 'axe-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'sidebar')
mkdirSync(shots, { recursive: true })
const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'relay-sb-')))
const now = Date.now()
const day = 24 * 3600e3
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()

const shop = join(dataDir, 'shop')
mkdirSync(shop)
writeFileSync(join(shop, 'charge.ts'), 'export function charge(card) {\n  return send(card)\n}\n')
git(shop, 'init', '-q'); git(shop, 'add', '.'); git(shop, 'commit', '-qm', 'first')
mkdirSync(join(dataDir, 'threads'))
const treePath = join(dataDir, 'threads', 'tree')
git(shop, 'worktree', 'add', '-q', '--detach', treePath)
writeFileSync(join(treePath, 'charge.ts'), 'export async function charge(card) {\n  for (let tries = 0; tries < 3; tries++) {\n    const result = await send(card)\n    if (result.ok) return result\n  }\n}\n')
const notes = join(dataDir, 'notes.txt')
writeFileSync(notes, 'hello')

const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark' } as any)
db.kvSet('profile', { name: 'Sam', callName: 'Sam', greeting: true, work: '', photo: null })
const site = db.addProject(mkdtempSync(join(dataDir, 'site-')), 'Travel site')
const pay = db.addProject(shop, 'Payments')
const chat = (title: string, projectId: string | null, said: string, age = 0) => {
  const s = db.createSession({ title, projectId, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as any)
  db.addMessage({ sessionId: s.id, role: 'user', content: 'Can you help?', meta: {} })
  db.addMessage({ sessionId: s.id, role: 'assistant', content: said, meta: {} })
  ;(db as any).db.prepare('UPDATE session SET updated_at = ?, created_at = ? WHERE id = ?').run(now - age, now - age, s.id)
  return s
}
const thread = (sessionId: string, id: string, title: string, o: any = {}) => db.savePlan({
  id, sessionId, version: 1, title, status: 'done', planningUsage: null, withinBudget: true, autoApprove: false, createdAt: now - 60000, finishedAt: now - 30000,
  rows: [{ id: 'r1', title: o.step ?? title, status: 'done', dependsOn: [], attempts: 1, resultSummary: 'Failed payments are now tried three times, then reported.', assignment: { engine: 'claude', model: 'sonnet', effort: 'medium' }, estimate: { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 0, confidence: 'high' } } }], ...o } as any)
const work = chat('Payments work', pay.id, 'ok')
thread(work.id, 'retry', 'Retry failed payments', { tree: { root: shop, sub: '', path: treePath, base: git(shop, 'rev-parse', 'HEAD') }, diff: { files: [{ path: 'charge.ts', added: 5, removed: 2, status: 'modified' }], added: 5, removed: 2 } })
thread(work.id, 'receipts', 'Send receipts by email', { status: 'draft', finishedAt: undefined })
thread(work.id, 'refunds', 'Explain the refund rules')
const home = chat('Rewrite the home page', site.id, 'The new opening line is ready.')
const lisbon = chat('Weekend in Lisbon', null, 'Take the **28 tram** early, before the queues.')
const budget = chat('Household budget', null, 'You spent less on food this month.', 2 * 3600e3)
chat('Tax questions', null, 'The form is due in April.', 5 * day)
chat('Old banner ideas', site.id, 'Three ideas are below.', 9 * day)
const review = { id: 'rev', pr: { owner: 'acme', repo: 'shop', number: 214, url: 'https://github.com/acme/shop/pull/214', title: 'Add coupons at checkout', author: 'lee', additions: 9, deletions: 1, changedFiles: 1, head: 'a', base: 'main', commit: 'c' }, status: 'done', stage: '', reviewers: [], consolidator: null, summary: 'Two things to fix.', comments: [{ id: 'c1', file: 'src/coupon.ts', line: 12, severity: 'high', title: 'The same coupon can be used twice', detail: 'd', suggestion: null, reviewers: [], published: null }, { id: 'c2', file: 'src/coupon.ts', line: 30, severity: 'low', title: 'The total can go below zero', detail: 'd', suggestion: null, reviewers: [], published: null }], error: null, createdAt: now - 5000, reviewUrl: null }
db.kvSet('cr:index', ['rev']); db.kvSet('cr:rev', review)
db.close()

const env = { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud'), HOME: dataDir, OLLAMA_HOST: '127.0.0.1:9' } as Record<string, string>
const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env })
const w = await app.firstWindow()
await w.setViewportSize({ width: 1360, height: 900 })
// Off the screen, or the real pointer passing over this Mac's screen closes the card.
await app.evaluate(({ BrowserWindow }) => { for (const x of BrowserWindow.getAllWindows()) { x.setPosition(-6000, 60); x.webContents.setBackgroundThrottling(false) } })
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
const side = w.getByRole('complementary', { name: 'Navigation and chats' })
const row = (t: string) => side.locator('.si', { has: w.locator('.tx', { hasText: new RegExp('^' + t.replace(/[?#]/g, '\\$&')) }) }).first()
const main = (t: string) => row(t).locator('.row-main')
const card = w.locator('.sb-card')
const shot = (n: string) => w.screenshot({ path: join(shots, `${n}.png`) })
const away = () => w.mouse.move(1000, 500)
const call = (name: string, ...args: any[]): Promise<any> => w.evaluate(([n, a]) => (window as any).relay.call(n, ...a), [name, args] as const)
const emit = (type: string, data: any) => app.evaluate(({ BrowserWindow }, m) => BrowserWindow.getAllWindows()[0]!.webContents.send('relay:event', m), { type, data })
const gone = (l: Locator) => l.waitFor({ state: 'detached' })
const menu = async (t: string, what = 'Chat actions') => { await row(t).hover(); await row(t).getByRole('button', { name: what }).click(); await w.locator('.chat-menu').waitFor() }
const scan = async (name: string) => {
  await w.waitForTimeout(350)
  await w.evaluate((source) => { if (!(window as any).axe) (0, eval)(source) }, axe.source)
  const found = await w.evaluate(async () => (await (window as any).axe.run({ include: [['.sb']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map((v: any) => [v.id, v.nodes.map((n: any) => n.html.slice(0, 160) + ' ' + n.failureSummary)]))
  assert.deepEqual(found, [], name)
}
let failed = 0
const step = async (name: string, fn: () => Promise<unknown>) => {
  try { await fn(); console.log('ok', name) } catch (e) { failed++; console.log('FAIL', name, '\n  ', (e as Error).message.split('\n').slice(0, 24).join('\n   ')); await shot('fail-' + failed); await w.keyboard.press('Escape'); await away() }
}
w.setDefaultTimeout(3500)
try {
  await side.waitFor()
  await main('Weekend in Lisbon').click()
  await away()
  await step('every page and group is a word, every state is named', async () => {
    for (const n of ['Dia', 'Sam’s Assistant', 'Projects', 'Code review', 'Taxila']) await side.getByRole('navigation').getByRole('button', { name: n, exact: true }).waitFor()
    for (const n of ['Needs you', 'Projects', 'Chats']) await side.getByRole('heading', { name: n, exact: true }).waitFor()
    await row('Merge “Retry failed payments”?').waitFor(); await row('Start “Send receipts by email”?').waitFor(); await row('Send 2 comments on #214?').waitFor()
    assert.equal(await row('Payments').locator('.sb-state').innerText(), 'Needs you')
    assert.equal(await row('Older chats').locator('.sb-state').innerText(), '2')
    assert.equal(await side.getByText('Tax questions').count(), 0)
    await shot('dark')
  })
  await step('a project opens with its threads and their states', async () => {
    await main('Payments').click()
    await main('Explain the refund rules').waitFor()
    assert.equal(await row('Explain the refund rules').locator('.sb-state').innerText(), 'Ready')
    await away(); await w.waitForTimeout(700); await shot('project')
    await main('Payments').click()
    await gone(main('Explain the refund rules'))
    await main('Payments').click()
  })
  await step('a project opens its river, also from its full chat, and pointing keeps its name whole', async () => {
    await w.evaluate(() => localStorage.setItem('relay.lastAny', ''))
    await emit('open-session', work.id)
    await w.locator('.river-page, .river').first().waitFor({ state: 'detached' })
    await main('Payments').click()
    await w.locator('.river-page, .river').first().waitFor()
    await main('Payments').click(); await gone(main('Explain the refund rules'))
    await main('Payments').hover()
    assert.equal(await row('Payments').locator('.sb-word').evaluate((e) => e.clientWidth), 1)
    await main('Payments').click(); await main('Explain the refund rules').waitFor(); await away()
  })
  await step('a thread opens on the river, from anywhere, and its row is marked', async () => {
    await main('Weekend in Lisbon').click(); await w.locator('.river-page').waitFor({ state: 'detached' })
    await main('Explain the refund rules').click()
    await w.locator('.river-page').waitFor()
    await row('Explain the refund rules').and(w.locator('.on')).waitFor()
    await away(); await w.waitForTimeout(600); await shot('thread')
    await main('Payments').click()
  })
  await step('each state has its own moving mark, and its word on hover', async () => {
    await main('Explain the refund rules').waitFor(); await w.waitForTimeout(500)
    const detail = await call('sessionDetail', work.id)
    const plan = (id: string) => detail.plans.find((p: any) => p.id === id)
    const chatNow = async (id: string, status: string) => emit('session', { ...(await call('sessionDetail', id)).session, status })
    await emit('plan', { ...plan('retry'), status: 'running' })
    await emit('plan', { ...plan('receipts'), id: 'next', title: 'Tell the support team', after: 'retry' })
    await chatNow(lisbon.id, 'error'); await chatNow(budget.id, 'running')
    const marks: [string, string][] = [['Retry failed payments', 'Working'], ['Explain the refund rules', 'Ready'], ['Send receipts by email', 'Needs you'], ['Tell the support team', 'Next'], ['Weekend in Lisbon', 'Failed'], ['Household budget', 'Working']]
    const looks = new Set<string>()
    for (const [name, word] of marks) {
      const state = row(name).locator('.sb-state')
      await away(); await state.locator('.sb-dot').waitFor()
      assert.equal(await state.locator('.sb-word').evaluate((e) => e.clientWidth), 1, name)
      assert.match(await main(name).evaluate((e) => (e as HTMLElement).innerText), new RegExp(word))
      looks.add(await state.locator('.sb-dot').innerHTML() + await state.locator('.sb-dot').evaluate((e) => getComputedStyle(e.firstElementChild!).backgroundColor))
      await row(name).hover(); await state.locator('.sb-dot').waitFor({ state: 'hidden' })
      assert.ok(await state.locator('.sb-word').evaluate((e) => e.clientWidth > 20), name)
    }
    assert.equal(looks.size, 5)
    const moving = () => row('Retry failed payments').locator('.sb-dot i').first().evaluate((e) => getComputedStyle(e).animationName)
    await away(); assert.equal(await moving(), 'sb-work')
    await w.waitForTimeout(300); await shot('states')
    if (process.env.FRAMES) for (let i = 0; i < 48; i++) await w.screenshot({ path: join(process.env.FRAMES, `${String(i).padStart(3, '0')}.png`), clip: { x: 0, y: 290, width: 280, height: 480 } })
    await call('saveSettings', { motion: 'reduce' }); await w.locator('.app.reduce-motion').waitFor()
    assert.equal(await moving(), 'none')
    await call('saveSettings', { motion: 'full' }); await gone(w.locator('.app.reduce-motion'))
    await call('saveSettings', { theme: 'light' }); await w.locator('.app.lt').waitFor(); await scan('light states'); await shot('states-light')
    await call('saveSettings', { theme: 'dark' }); await w.locator('.app.dk').waitFor(); await scan('dark states')
    await emit('plan', plan('retry')); await emit('plan-deleted', { id: 'next', sessionId: work.id })
    await chatNow(budget.id, 'error'); await chatNow(lisbon.id, 'idle'); await chatNow(budget.id, 'idle')
  })
  await step('names are whole at the narrowest width', async () => {
    const cut = await side.evaluate((a) => [...a.querySelectorAll<HTMLElement>('.sb-project .tx, .sb-state:not(.sb-is), nav .tx, .sb-start .tx')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
    assert.deepEqual(cut, [])
    await w.getByRole('separator', { name: 'Resize sidebar' }).focus()
    for (let i = 0; i < 6; i++) await w.keyboard.press('Shift+ArrowLeft')
    assert.equal(await side.evaluate((a) => (a as HTMLElement).offsetWidth), 260)
    assert.deepEqual(await side.evaluate((a) => [...a.querySelectorAll<HTMLElement>('.sb-project .tx, .sb-state:not(.sb-is), nav .tx, .sb-start .tx, .sb-need b')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)), [])
    await w.keyboard.press('Enter')
    assert.equal(await side.evaluate((a) => (a as HTMLElement).offsetWidth), 280)
  })
  await step('a question opens with the real change, and closes with Escape', async () => {
    await main('Merge “Retry').click()
    await card.getByRole('button', { name: 'Merge', exact: true }).waitFor()
    await card.getByText('tries < 3').first().waitFor()
    await away(); await w.waitForTimeout(400); await shot('question')
    await w.keyboard.press('Escape')
    await gone(card)
    assert.ok(await main('Merge “Retry').evaluate((e) => e === document.activeElement))
  })
  await step('the review question lists its comments', async () => {
    await main('Send 2 comments').click()
    await card.getByText('The same coupon can be used twice').waitFor()
    await w.waitForTimeout(300); await shot('review')
    await w.mouse.click(1000, 700)
    await gone(card)
  })
  await step('⌘↩ merges the open question into the project', async () => {
    await main('Merge “Retry').click()
    await card.getByText('tries < 3').first().waitFor()
    await w.keyboard.press('Meta+Enter')
    await gone(row('Merge “Retry'))
    await gone(card)
    assert.match(readFileSync(join(shop, 'charge.ts'), 'utf8'), /tries < 3/)
  })
  await step('Not now puts it off, and Undo brings it back', async () => {
    await row('Start “Send').hover()
    await row('Start “Send').getByRole('button', { name: 'Not now, ask in an hour' }).click()
    await gone(row('Start “Send'))
    await w.getByRole('button', { name: 'Undo' }).click()
    await row('Start “Send').waitFor()
  })
  await step('pointing at a row never changes its height', async () => {
    const heights = () => side.evaluate((a) => [...a.querySelectorAll<HTMLElement>('.sb-scroll .si')].map((e) => e.offsetHeight).join())
    await away()
    const before = await heights()
    for (const r of await side.locator('.sb-scroll .si').all()) { await r.hover(); assert.equal(await heights(), before) }
    await away()
  })
  const ask = { id: 'ap1', sessionId: budget.id, subtaskId: null, engine: 'claude', tool: 'Bash', summary: 'npm test', input: {}, sideEffect: 'exec', createdAt: now }
  await step('a new question waits while the pointer is on the sidebar', async () => {
    await main('Household budget').hover()
    await emit('approval', ask)
    await w.waitForTimeout(300)
    assert.equal(await row('Let Claude run a command?').count(), 0)
    await away()
    await main('Let Claude run a command?').click()
    await card.getByText('npm test').waitFor()
    await card.getByRole('button', { name: 'Allow', exact: true }).waitFor()
    await w.waitForTimeout(350); await shot('permission')
    await emit('approval-resolved', { id: 'ap1' })
    await gone(card)
    await away()
  })
  await step('resting on a chat shows its last message, and a reply is sent', async () => {
    await main('Household budget').hover()
    await card.getByText('You spent less on food this month.').waitFor()
    await w.waitForTimeout(250); await shot('preview')
    await card.getByRole('textbox').click()
    await w.keyboard.type('And on travel?')
    await away(); await w.waitForTimeout(500)
    assert.equal(await card.count(), 1)
    await w.keyboard.press('Enter')
    await gone(card)
    await w.waitForFunction(async (id) => (await (window as any).relay.call('sessionDetail', id)).messages.some((m: any) => m.content.includes('And on travel?')), budget.id)
    await row('Household budget').getByText('New', { exact: true }).waitFor({ timeout: 15000 })
    // The chat is free again, and what was sent is not waiting in the box.
    await main('Household budget').hover()
    await card.getByRole('textbox').waitFor({ timeout: 15000 })
    assert.equal(await card.getByRole('textbox').inputValue(), '')
    await away(); await gone(card)
  })
  await step('the preview leaves with the pointer', async () => {
    await main('Weekend in Lisbon').hover(); await card.waitFor(); await away(); await gone(card)
  })
  await step('the project menu names every action', async () => {
    await main('Travel site').click({ button: 'right' })
    assert.deepEqual(await w.locator('.chat-menu .cm-item > span').allInnerTexts(), ['New chat', 'Pin to the top', 'Show only this project', 'Project settings'])
    await w.waitForTimeout(250); await shot('project-menu')
    await w.getByRole('menuitem', { name: 'Pin to the top' }).click()
    await side.locator('.sb-project').first().getByRole('img', { name: 'Pinned' }).waitFor()
    assert.match(await side.locator('.sb-project').first().innerText(), /Travel site/)
    assert.equal(await side.locator('.sb-project', { hasText: 'Travel site' }).count(), 1)
  })
  await step('show only one project, then all', async () => {
    await main('Payments').click({ button: 'right' })
    await w.getByRole('menuitem', { name: 'Show only this project' }).click()
    await gone(row('Travel site')); await gone(row('Weekend in Lisbon'))
    await side.getByRole('heading', { name: 'Needs you' }).waitFor()
    await away(); await w.waitForTimeout(400); await shot('only')
    await side.getByRole('button', { name: 'Show all projects' }).click()
    await row('Travel site').waitFor()
  })
  await step('drag a chat onto a project moves it, and Undo moves it back', async () => {
    await main('Weekend in Lisbon').dragTo(main('Travel site'))
    await w.waitForFunction(async ([id, p]) => (await (window as any).relay.call('sessionDetail', id)).session.projectId === p, [lisbon.id, site.id] as const)
    await w.getByRole('button', { name: 'Undo' }).click()
    await w.waitForFunction(async (id) => (await (window as any).relay.call('sessionDetail', id)).session.projectId === null, lisbon.id)
  })
  await step('a file dropped on a project starts a chat about it', async () => {
    const before = (await call('sessions', { projectId: site.id })).length
    await w.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'probe'; document.body.append(i) })
    await w.locator('#probe').setInputFiles(notes)
    await main('Travel site').evaluate((el) => {
      const dt = new DataTransfer()
      dt.items.add((document.getElementById('probe') as HTMLInputElement).files![0]!)
      for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }))
      document.getElementById('probe')!.remove()
    })
    await w.getByText('notes.txt').first().waitFor()
    assert.equal((await call('sessions', { projectId: site.id })).length, before + 1)
  })
  await step('archive has an Undo, delete asks first', async () => {
    await menu('Weekend in Lisbon'); await w.waitForTimeout(350); await shot('chat-menu')
    await w.keyboard.press('a')
    await gone(row('Weekend in Lisbon'))
    await w.getByRole('button', { name: 'Undo' }).click()
    await row('Weekend in Lisbon').waitFor()
    await menu('Weekend in Lisbon')
    await w.keyboard.press('Backspace')
    await w.getByRole('menuitem', { name: 'Delete for good?' }).waitFor()
    await w.keyboard.press('Escape')
    await row('Weekend in Lisbon').waitFor()
    await menu('Weekend in Lisbon')
    await w.keyboard.press('Backspace'); await w.keyboard.press('Backspace')
    await gone(row('Weekend in Lisbon'))
  })
  await step('older chats open with a count', async () => {
    await main('Older chats').click()
    await row('Tax questions').waitFor()
    assert.match(await row('Old banner ideas').innerText(), /Travel site/)
    await main('Tax questions').click()
    await w.getByText('The form is due in April.').first().waitFor()
    assert.equal(await row('Tax questions').evaluate((e) => e.classList.contains('on')), true)
    await main('Older chats').click()
    assert.equal(await row('Older chats').evaluate((e) => e.classList.contains('on')), true)
  })
  await step('search takes a pull request link', async () => {
    await w.keyboard.press('Meta+k')
    await w.getByRole('textbox', { name: 'Search chats' }).fill('https://github.com/acme/shop/pull/9')
    await w.getByRole('button', { name: /Review this pull request/ }).waitFor()
    await w.waitForTimeout(250); await shot('search')
    await w.keyboard.press('Escape')
  })
  await step('⌘1 to ⌘5 open the pages', async () => {
    for (const [i, n] of ['Dia', 'Sam’s Assistant', 'Projects', 'Code review', 'Taxila'].entries()) {
      await w.keyboard.press(`Meta+${i + 1}`)
      assert.equal(await side.getByRole('button', { name: n, exact: true }).first().getAttribute('aria-current'), 'page', n)
    }
  })
  await step('hidden, it still says how many need you', async () => {
    await w.keyboard.press('Meta+4'); await w.keyboard.press('Meta+b')
    await gone(side)
    await w.getByRole('button', { name: 'Show sidebar, 2 need you' }).waitFor()
    await w.waitForTimeout(300); await shot('hidden')
    await w.getByRole('button', { name: 'Show sidebar, 2 need you' }).click()
    await side.waitFor()
  })
  await step('the account menu holds the rest', async () => {
    await side.getByRole('button', { name: /account and settings/ }).click()
    assert.deepEqual(await w.locator('.chat-menu .cm-item > span').allInnerTexts(), ['Settings', 'Connectors', 'Local models', 'Usage', 'Light mode'])
    await w.waitForTimeout(250); await shot('account')
    await w.getByRole('menuitem', { name: 'Light mode' }).click()
    await w.locator('.app.lt').waitFor()
    await main('Payments').click(); await away(); await w.waitForTimeout(700)
    await shot('light')
    await main('Start “Send').click(); await card.waitFor(); await w.waitForTimeout(300); await shot('light-question'); await w.keyboard.press('Escape')
  })
  await step('arrow keys walk the list and Space previews', async () => {
    await main('Household budget').focus()
    await w.keyboard.press('ArrowUp'); await w.keyboard.press('ArrowDown'); await w.keyboard.press('Space')
    await card.waitFor(); await w.keyboard.press('Escape'); await gone(card)
  })
  await step('every state passes the accessibility rules, light and dark', async () => {
    await main('Older chats').click()
    for (const theme of ['light', 'dark']) {
      await call('saveSettings', { theme })
      await w.locator(theme === 'light' ? '.app.lt' : '.app.dk').waitFor()
      await main('Payments').click({ button: 'right' }); await scan(theme + ' menu'); await w.keyboard.press('Escape')
      await main('Send 2 comments').click(); await card.waitFor(); await scan(theme + ' question'); await w.keyboard.press('Escape')
      await main('Household budget').focus(); await w.keyboard.press('Space'); await card.waitFor(); await scan(theme + ' preview'); await w.keyboard.press('Escape')
      await away(); await scan(theme)
    }
  })
  await step('no page errors', async () => assert.deepEqual(errors, []))
} finally {
  console.log(failed ? `${failed} failed` : 'sidebar passed', shots)
  if (failed) process.exitCode = 1
  await app.close()
}
