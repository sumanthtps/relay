/// <reference lib="dom" />
// Dates, times, suggestions and the web page's menu are Thunder's own: each by mouse and keyboard, in dark and light.
// Run it whole, or in parts side by side: fields.e2e.ts [todo|pages|web|review]
import { _electron as electron, type Locator } from 'playwright'
import axe from 'axe-core'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { DiaStore } from '../../src/core/dia/store'
import { dateKey, defaults, type DiaItem } from '../../src/shared/dia'

const part = process.argv[2]
const runs = (p: string) => !part || part === p
const data = mkdtempSync(join(tmpdir(), 'relay-fields-'))
const shots = process.env.SHOTS ?? join(data, 'shots')
mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet' })
db.kvSet('profile', { name: 'Asha Rao', callName: '', greeting: true, work: '', photo: null })
db.kvSet('dia:settings', { ...defaults, model: 'haiku' })
db.addProject(data, 'Garden')
const day = (add: number, h = 23, m = 59) => { const d = new Date(); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h, m) }
const store = new DiaStore(db)
const item = (id: string, title: string, more: Partial<DiaItem> = {}) => store.put('items', { id, title, source: 'Manual', url: '', detail: '', at: day(0, 8), first: day(0, 8), status: 'open', ...more })
item('lease', 'Send the lease reply', { due: day(0), dueOverride: true, estimate: 45 })
item('rent', 'Pay rent', { due: day(3), dueOverride: true, tags: ['home', 'launch'] })
db.close()
const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Plans</title><body style="margin:0"><a href="/two" style="display:block;height:80px;font-size:40px">Two</a><input style="width:300px;height:60px" value="words">'))
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '-r', resolve('test/e2e/helpers/no-ollama.cjs'), '.'], env: { ...process.env, FAKE_DIA: '1', HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') } })
const w = await app.firstWindow()
w.setDefaultTimeout(6000)
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
await w.setViewportSize({ width: 1264, height: 860 })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const settle = (ms = 200) => w.waitForTimeout(ms)
const pops = w.locator('.pop:popover-open')
const held = (l: Locator) => l.evaluate((e) => e === document.activeElement)
const focused = () => w.evaluate(() => (document.activeElement as HTMLElement).dataset.day)
const one = async (id: string): Promise<DiaItem> => (await w.evaluate(() => (window as any).relay.call('diaState'))).items.find((i: any) => i.id === id)
const until = async (what: string, ok: () => Promise<unknown>) => { for (let i = 0; i < 30; i++) { if (await ok()) return check(true, what); await settle(100) } check(false, what) }
const look = async (theme: 'dark' | 'light') => { await w.evaluate((theme) => (window as any).relay.call('saveSettings', { theme }), theme); await w.locator('.app.lt').waitFor({ state: theme === 'light' ? 'attached' : 'detached' }); await settle(300) }
// Every open menu stays in the window, and passes the checks for contrast and names.
const seen = async (name: string) => {
  await settle(350)
  await w.screenshot({ path: join(shots, name + '.png') })
  const inside = await pops.evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).every((r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight))
  await w.evaluate(axe.source)
  const bad = await w.evaluate(async () => (await (window as any).axe.run('.pop:popover-open', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations.map((v: any) => [v.id, ...v.nodes.map((n: any) => n.html.slice(0, 120))]))
  check(inside && !bad.length, `${name} fits and reads well ${bad.length ? JSON.stringify(bad) : ''}`)
}
// Opens, then closes on a press outside, on itself and on Escape, which gives the keyboard back.
const closes = async (name: string, l: Locator, at: { x: number; y: number }, own = true) => {
  const open = async () => { await l.click(); await settle(); check(await pops.count() === 1, `${name} opens`) }
  await open(); await w.mouse.click(at.x, at.y); await settle(); check(await pops.count() === 0, `${name} closes on a press outside`)
  if (own) { await open(); await l.click(); await settle(); check(await pops.count() === 0, `${name} closes on its own button`) }
  await open(); await w.keyboard.press('Escape'); await settle(); check(await pops.count() === 0 && await held(l), `${name} closes on Escape and keeps the keyboard`)
}

try {
  await w.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  // Run whole, the part before leaves its own page open.
  const fresh = async () => {
    if (part) return
    while (await w.locator('dialog[open]').count()) { await w.keyboard.press('Escape'); await w.waitForTimeout(300) }
    await w.locator('.sb-new').click(); await w.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  }

  if (runs('todo')) {
    await w.getByRole('button', { name: 'Asha’s Assistant', exact: true }).first().click()
    const read = w.locator('.day-read')
    await w.getByRole('button', { name: 'Plan', exact: true }).first().click()
    await w.getByRole('button', { name: /^\d+ to-dos$/ }).first().click()
    await w.getByRole('region', { name: 'To-dos' }).getByRole('button', { name: /^Send the lease reply/ }).first().click()
    const todo = w.getByRole('complementary', { name: 'To-do' })
    await todo.waitFor(); await settle(900)
    const head = (await todo.getByRole('textbox', { name: 'Title' }).boundingBox())!
    const quiet = { x: head.x + head.width - 6, y: head.y + 6 }
    const due = todo.getByRole('button', { name: /^Due day:/ }), time = todo.getByRole('combobox', { name: 'Due time' })
    await closes('Due day', due, quiet)
    check(await todo.isVisible(), 'the to-do stays open behind it')
    await due.click(); await settle()
    check(await focused() === dateKey(new Date(day(0))), 'the chosen day has the keyboard')
    for (const [key, add] of [['ArrowRight', 1], ['ArrowDown', 8], ['ArrowLeft', 7], ['ArrowUp', 0]] as const) { await w.keyboard.press(key); await settle(60); check(await focused() === dateKey(new Date(day(add))), `${key} moves the day`) }
    await w.keyboard.press('PageDown'); await settle(60)
    const later = await focused()
    check(!!later && later.slice(0, 7) !== dateKey(new Date(day(0))).slice(0, 7), 'Page Down goes to the next month')
    await pops.getByRole('button', { name: 'Month after' }).click(); await settle(60)
    check(await pops.count() === 1 && await held(pops.getByRole('button', { name: 'Month after' })), 'the month arrows keep the keyboard')
    await pops.getByRole('button', { name: 'Month before' }).click()
    await w.mouse.click((await pops.boundingBox())!.x + 40, (await pops.boundingBox())!.y + 3); await settle()
    check(await pops.count() === 1, 'a press on its empty edge keeps it')
    await seen('due-day-dark')
    await w.locator(`[data-day="${later}"]`).focus(); await w.keyboard.press('Enter')
    await until('Enter picks the day', async () => dateKey(new Date((await one('lease')).due!)) === later)
    check(await pops.count() === 0 && await held(due), 'and closes with the keyboard back on the button')

    await closes('Due time', time, quiet, false)
    await time.click(); await time.fill('4:15 pm'); await w.keyboard.press('Enter')
    await until('a typed time is kept', async () => { const d = new Date((await one('lease')).due!); return d.getHours() === 16 && d.getMinutes() === 15 })
    check(await pops.count() === 0, 'Enter closes the times')
    await time.click(); await settle(); await w.keyboard.press('ArrowDown'); await w.keyboard.press('ArrowDown')
    await seen('due-time-dark')
    await w.keyboard.press('Enter')
    await until('a time is picked with the arrows', async () => new Date((await one('lease')).due!).getMinutes() % 30 === 0)
    const before = await time.inputValue()
    await time.click(); await time.fill('soon'); await w.mouse.click(quiet.x, quiet.y); await settle()
    check(await time.inputValue() === before, 'words that are no time go back')
    await time.click(); await settle(); await w.keyboard.press('Tab'); await settle()
    check(await pops.count() === 0, 'Tab closes the times')
    await time.fill(''); await w.keyboard.press('Tab')
    await until('an empty time clears it', async () => new Date((await one('lease')).due!).getHours() === 23)

    const planned = todo.getByRole('button', { name: /^Planned day:/ })
    await planned.click(); await pops.getByRole('button', { name: 'Today' }).click()
    await until('a planned day starts at nine', async () => (await one('lease')).start === day(0, 9, 0))
    await planned.click(); await pops.getByRole('button', { name: 'Clear' }).click()
    await until('and can be cleared', async () => !(await one('lease')).start)

    for (const [name, option, key, want] of [['Takes', '30 minutes', 'estimate', 30], ['Repeats', 'Every week', 'repeat', 'week'], ['Priority', 'High', 'priority', 'high']] as const) {
      const b = todo.getByRole('button', { name: new RegExp(`^${name}:`) })
      await closes(name, b, quiet)
      // The words beside it open it too.
      await todo.locator('.day-field > span').filter({ hasText: new RegExp(`^${name}$`) }).click(); await settle()
      check(await pops.count() === 1, `${name} opens from its label`)
      await todo.locator('.day-field > span').filter({ hasText: new RegExp(`^${name}$`) }).click(); await settle()
      check(await pops.count() === 0, `${name} closes from its label`)
      await b.click(); await settle()
      if (name === 'Priority') await seen('priority-dark')
      const o = pops.getByRole('option').filter({ hasText: name === 'Takes' ? /30|half/i : new RegExp(`^${option}$`) }).first()
      await o.click()
      await until(`${name} is saved`, async () => (await one('lease'))[key] === want)
    }
    const lists = todo.getByRole('combobox', { name: 'Lists' })
    await closes('Lists', lists, quiet, false)
    await lists.click(); await pops.getByRole('option', { name: 'home' }).click()
    await until('a list is added', async () => (await one('lease')).tags?.join() === 'home')
    await lists.fill('home, la'); await settle()
    check((await pops.getByRole('option').allInnerTexts()).join() === 'launch', 'only what fits what is typed, without what is there')
    await seen('lists-dark')
    await w.keyboard.press('ArrowDown'); await w.keyboard.press('Enter')
    await until('and another one', async () => (await one('lease')).tags?.join() === 'home,launch')
    await w.screenshot({ path: join(shots, 'todo-dark.png') })
    await look('light')
    await due.click(); await seen('due-day-light'); await w.keyboard.press('Escape')
    await time.click(); await seen('due-time-light'); await w.keyboard.press('Escape'); await settle()
    await todo.getByRole('button', { name: /^Repeats:/ }).click(); await seen('repeats-light'); await w.keyboard.press('Escape'); await settle()
    await w.screenshot({ path: join(shots, 'todo-light.png') })
    await todo.getByRole('button', { name: 'Close' }).click()
    void read
  }

  if (runs('pages')) {
    const side = w.getByRole('complementary', { name: 'Navigation and chats' })
    await side.getByRole('button', { name: 'Taxila', exact: true }).click()
    await w.getByRole('tab', { name: 'Scheduled' }).click(); await settle(500)
    await w.getByRole('button', { name: 'New task' }).click()
    const time = w.getByRole('combobox', { name: 'Time', exact: true })
    if (await time.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
      await closes('Schedule time', time, { x: 700, y: 6 }, false)
      await time.click(); await seen('schedule-dark'); await time.fill('7'); await w.keyboard.press('Enter'); await settle()
      check(/7:00|07:00/.test(await time.inputValue()), 'a bare hour is a time')
    } else { check(false, 'the schedule form shows'); await w.screenshot({ path: join(shots, 'schedule-missing.png') }) }

    await w.keyboard.press('Meta+,')
    const dialog = w.getByRole('dialog', { name: 'Settings' })
    await dialog.waitFor()
    await dialog.getByRole('textbox', { name: 'Search settings' }).fill('morning brief'); await settle(400)
    const brief = dialog.getByRole('combobox', { name: 'Morning brief' })
    await brief.scrollIntoViewIfNeeded()
    const title = (await dialog.getByRole('textbox', { name: 'Search settings' }).boundingBox())!
    await closes('Morning brief', brief, { x: title.x + 20, y: title.y + 8 }, false)
    check(await dialog.isVisible(), 'Settings stays open')
    await brief.click(); await seen('settings-time-dark')
    await brief.fill('6:30 am'); await w.keyboard.press('Enter')
    await until('the brief time is saved', async () => (await w.evaluate(() => (window as any).relay.call('diaState'))).settings.morning === '06:30')
    await look('light')
    await brief.click(); await seen('settings-time-light'); await w.keyboard.press('Escape'); await settle()
    check(await dialog.isVisible(), 'Escape closes only the times')
  }

  if (runs('web')) {
    await fresh()
    await w.getByRole('textbox', { name: 'Message', exact: true }).fill('Say hello')
    await w.keyboard.press('Enter')
    await w.getByText(/echo\[/).first().waitFor()
    await w.locator('button[title=Browser]').first().click()
    const pane = w.getByRole('complementary', { name: 'Browser' })
    await pane.getByLabel('Web address').fill(base)
    await pane.getByLabel('Web address').press('Enter')
    await w.waitForFunction(() => !(document.querySelector('[aria-label="What it may do on this site"]') as HTMLButtonElement).disabled)
    await settle(800)
    const page = (what: 'right' | 'left', x: number, y: number) => app.evaluate(({ BrowserWindow }, { base, what, x, y }) => {
      const v = BrowserWindow.getAllWindows()[0]!.contentView.children.find((v: any) => v.webContents?.getURL().startsWith(base)) as any
      for (const type of ['mouseDown', 'mouseUp']) v.webContents.sendInputEvent({ type, x, y, button: what, clickCount: 1 })
    }, { base, what, x, y })
    const menu = () => app.evaluate(async ({ BrowserWindow }) => {
      const v = BrowserWindow.getAllWindows()[0]!.contentView.children.find((v: any) => v.webContents?.getURL().startsWith('data:')) as any
      return v ? { items: await v.webContents.executeJavaScript('[...document.querySelectorAll("button")].map((b) => b.textContent + (b.disabled ? " (off)" : ""))') as string[], at: v.getBounds() } : null
    })
    const key = (keyCode: string) => app.evaluate(({ BrowserWindow }, keyCode) => {
      const v = BrowserWindow.getAllWindows()[0]!.contentView.children.find((v: any) => v.webContents?.getURL().startsWith('data:')) as any
      for (const type of ['keyDown', 'char', 'keyUp']) if (!v.webContents.isDestroyed()) v.webContents.sendInputEvent({ type, keyCode })
    }, keyCode)
    const picture = async (name: string) => {
      const png = await app.evaluate(async ({ BrowserWindow }) => { const v = BrowserWindow.getAllWindows()[0]!.contentView.children.find((v: any) => v.webContents?.getURL().startsWith('data:')) as any; return (await v.webContents.capturePage()).toPNG().toString('base64') })
      writeFileSync(join(shots, name + '.png'), Buffer.from(png, 'base64'))
    }
    const open = async (x: number, y: number) => { await page('right', x, y); await settle(700); return menu() }
    let m = await open(30, 30)
    check(m?.items.join() === 'Open Link in New Tab,Copy,Back (off),Forward (off),Reload,Inspect Element', `the page menu shows on a link: ${m?.items.join()}`)
    await picture('page-menu-dark').catch((e) => console.log('no picture', e.message))
    await key('Escape'); await settle(300)
    check(!await menu(), 'Escape closes the page menu')
    await open(30, 30); await page('left', 200, 400); await settle(400)
    check(!await menu(), 'a press in the page closes it')
    await open(30, 30); await w.mouse.click(700, 6); await settle(400)
    check(!await menu(), 'a press in Thunder closes it')
    m = await open(60, 110)
    check(!!m?.items.some((i) => i.startsWith('Paste')) && !!m?.items.some((i) => i.startsWith('Cut')), `and has Cut and Paste in a field: ${m?.items.join()}`)
    await key('Escape'); await settle(300)
    await look('light')
    await open(30, 30); await picture('page-menu-light').catch(() => {})
    await key('Enter'); await settle(900)
    check(await pane.getByRole('tab').count() === 2 || await app.evaluate(({ BrowserWindow }, base) => BrowserWindow.getAllWindows()[0]!.contentView.children.filter((v: any) => v.webContents?.getURL().startsWith(base)).length, base) === 2, 'Enter opens the link in a new tab')
  }
  if (runs('review')) {
    await fresh()
    const repo = join(data, 'cartlib')
    mkdirSync(repo)
    writeFileSync(join(repo, 'money.js'), 'export const cents = 100\n')
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo })
    git('init', '-q', '-b', 'main'); git('add', '-A'); git('-c', 'user.email=t@x', '-c', 'user.name=t', 'commit', '-qm', 'init')
    writeFileSync(join(repo, 'money.js'), 'export const cents = 10\n')
    await w.getByRole('textbox', { name: 'Message', exact: true }).fill('Say hello')
    await w.keyboard.press('Enter')
    await w.getByText(/echo\[/).first().waitFor()
    await app.evaluate(({ dialog }, p) => { (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, repo)
    await until('the chat moves to the folder', () => w.evaluate(async () => { const { relay } = window as any, chat = (await relay.call('sessions', {})).find((s: any) => /hello/i.test(s.title)); return relay.call('pickChatFolder', chat.id).then(() => true, () => false) }))
    await w.getByRole('button', { name: 'Review', exact: true }).first().click()
    await w.locator('.rv-file').first().waitFor()
    const top = { x: 700, y: 6 }
    await closes('What to review', w.getByRole('button', { name: /^What to review:/ }), top)
    await w.getByRole('button', { name: /^(Review settings|Reviewers.*|Review setup)$/ }).first().click()
    const side = w.getByRole('complementary', { name: 'Review settings' })
    await side.waitFor(); await settle(400)
    const head = (await side.locator('.cr-side-head').boundingBox())!, quiet = { x: head.x + head.width / 2, y: head.y + head.height / 2 }
    const preset = side.getByRole('button', { name: /^Review preset:/ })
    await closes('Review preset', preset, quiet)
    check(await side.isVisible(), 'the review settings stay open')
    await preset.click(); await seen('preset-dark'); await w.keyboard.press('Escape')
    await side.getByRole('button', { name: 'This run', exact: true }).click(); await settle()
    await closes('Preset for this run', side.getByRole('button', { name: /^Preset for this run:/ }), quiet)
    await side.getByRole('button', { name: 'Setup', exact: true }).click()
    await side.getByRole('button', { name: /instructions/i }).first().click()
    const guide = w.getByRole('dialog', { name: 'Review instructions' })
    await guide.waitFor(); await settle(400)
    const bar = (await guide.locator('.crg-header').boundingBox())!, calm = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }
    for (const name of ['Filter by repository', 'Filter by code area', 'Filter by status']) await closes(name, guide.getByRole('button', { name: new RegExp(`^${name}:`) }), calm)
    await guide.getByRole('button', { name: /^(New|Add)\b/ }).first().click(); await settle()
    const scope = guide.getByRole('combobox', { name: 'Instruction scope' })
    await closes('Instruction scope', scope, calm, false)
    await closes('Instruction area', guide.getByRole('button', { name: /^Instruction area:/ }), calm)
    check(await guide.isVisible(), 'the instructions stay open')
    await scope.click(); await seen('scope-dark')
    await w.keyboard.press('ArrowDown'); await w.keyboard.press('Enter')
    check((await scope.inputValue()).includes('cartlib'), 'the folder is suggested')
    await look('light')
    await guide.getByRole('button', { name: /^Instruction area:/ }).click(); await seen('area-light')
  }
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
} catch (e) {
  await w.screenshot({ path: join(shots, 'stopped.png') }).catch(() => {})
  console.error(e); process.exitCode = 1
} finally {
  await app.close()
  server.close()
}
