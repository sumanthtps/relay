/// <reference lib="dom" />
// Every dropdown closes on a press outside, on its own button and on Escape, and stays for a press inside.
// Run it whole, or in parts side by side: outside.e2e.ts [chat|pages|settings]
import { _electron as electron, type Locator } from 'playwright'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const part = process.argv[2]
const runs = (p: string) => !part || part === p
const data = mkdtempSync(join(tmpdir(), 'relay-outside-'))
const shots = process.env.SHOTS ?? join(data, 'shots')
mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet' })
db.addProject(data, 'Garden')
db.close()
const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Plans</title><h1>Plans</h1><button>Here</button>'))
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') } })
const win = await app.firstWindow()
win.setDefaultTimeout(6000)
const errors: string[] = []
win.on('pageerror', (e) => errors.push(e.message))
await win.setViewportSize({ width: 1440, height: 900 })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const settle = () => win.waitForTimeout(160)
const pops = win.locator('.pop:popover-open')
const draggable = () => win.evaluate(() => [...document.querySelectorAll('.drag')].filter((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region') === 'drag').length)
const seen = new Set<string>()

// Every closed menu button that shows in `scope`, each tried four ways. `away` is a quiet spot to press.
async function sweep(where: string, scope: Locator, away: { x: number; y: number }) {
  const buttons = scope.locator('button[aria-expanded]:is([aria-haspopup],.cx-more):not(:disabled):not(.row-main)')
  for (let i = 0; i < await buttons.count(); i++) {
    const b = buttons.nth(i)
    if (!await b.evaluate((e) => !!(e.closest('.sb-act')?.parentElement ?? e).getClientRects().length)) continue
    const name = `${where}: ${await b.getAttribute('aria-label') ?? await b.getAttribute('title') ?? await b.innerText()}`.slice(0, 90)
    if (seen.has(name)) continue
    seen.add(name)
    const it = b
    const wrong: string[] = []
    const open = async () => { const at = await it.evaluate((e) => { e.scrollIntoView({ block: 'center' }); const r = (e.closest('.si, .rt') ?? e).getBoundingClientRect(); return { x: r.x + 12, y: r.y + r.height / 2 } }); await win.mouse.move(at.x, at.y); await it.click({ force: true }); await settle(); if (await pops.count() !== 1) wrong.push(`opens ${await pops.count()}`) }
    try {
    await open()
    if (await draggable()) wrong.push('drag area keeps the press')
    const inner = pops.locator('input:not([type=checkbox]),.ph').first()
    if (await inner.count()) { await inner.click({ force: true }); await settle(); if (await pops.count() !== 1) wrong.push('closes on a press inside') }
    await win.mouse.click(away.x, away.y); await settle()
    if (await pops.count()) { wrong.push('stays after a press outside'); await win.keyboard.press('Escape'); await settle() }
    await open()
    await it.click({ force: true }); await settle()
    if (await pops.count()) { wrong.push('stays after its own button'); await win.keyboard.press('Escape'); await settle() }
    await open()
    await win.keyboard.press('Escape'); await settle()
    if (await pops.count()) wrong.push('stays after Escape')
    if (!await it.evaluate((e) => e === document.activeElement)) wrong.push('loses the keyboard')
    } catch (e) { wrong.push((e as Error).message.split('\n')[0]!); await win.keyboard.press('Escape') }
    check(!wrong.length, name + (wrong.length ? ` (${wrong.join(', ')})` : ''))
  }
}

try {
  const side = win.getByRole('complementary', { name: 'Navigation and chats' })
  const top = { x: 700, y: 6 }
  if (runs('chat')) {
  await side.getByRole('button', { name: /^New chat/ }).click()
  const box = win.getByRole('textbox', { name: 'Message', exact: true })
  await sweep('Home', win.locator('body'), top)
  await box.fill('Say hello')
  await box.press('Enter')
  await win.getByText(/echo\[/).first().waitFor()
  await settle()
  await sweep('Chat', win.locator('body'), top)

  // Share swaps the menu for another one.
  const row = side.locator('.si').filter({ hasText: 'Say hello' }).first()
  await row.click({ button: 'right' })
  await win.getByRole('menuitem', { name: 'Share' }).click()
  await win.getByRole('menuitem', { name: 'Back' }).click(); await settle()
  check(await win.getByRole('menuitem', { name: 'Rename' }).count() === 1, 'a menu that swaps itself stays for a press inside')
  await win.getByRole('menuitem', { name: 'Share' }).click(); await settle()
  await win.mouse.click(top.x, top.y); await settle()
  check(await win.getByRole('menu').count() === 0, 'and still closes on a press outside')

  // Buttons that are off swallow clicks, but not the press.
  await win.getByRole('button', { name: /^Permissions:/ }).first().click().catch(() => {})
  if (await pops.count()) {
    await win.evaluate(() => { const b = Object.assign(document.createElement('button'), { id: 'off', disabled: true, textContent: 'Off' }); b.style.cssText = 'position:fixed;left:700px;top:120px;z-index:9'; document.querySelector('.app')!.append(b) })
    await win.mouse.click(712, 130); await settle()
    check(await pops.count() === 0, 'a press on a disabled button closes it')
    await win.evaluate(() => document.getElementById('off')!.remove())
  }

  await box.fill('/')
  const slash = win.locator('.slash-pop')
  if (await slash.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
    await box.click(); await settle()
    check(await slash.count() === 1, 'the command list stays for a press in the message box')
    await win.mouse.click(top.x, top.y); await settle()
    check(await slash.count() === 0, 'the command list closes on a press outside')
    check(await box.inputValue() === '/', 'and what was typed stays')
  } else console.log('skip the command list: no commands here')
  await box.fill('')

  const answer = win.getByText(/echo\[/).first()
  await answer.click({ clickCount: 3 })
  const bar = win.locator('.selpop')
  await bar.waitFor()
  check(await draggable() === 0, 'the drag areas are free while the selection bar shows')
  await win.keyboard.press('Escape'); await settle()
  check(await bar.count() === 0, 'Escape closes the selection bar')
  await answer.click({ clickCount: 3 }); await bar.waitFor()
  await win.mouse.click(top.x, top.y); await settle()
  check(await bar.count() === 0, 'a press outside closes the selection bar')
  check(await draggable() > 0, 'the window can be dragged again once all is closed')

  // The web page is a view of its own.
  const pane = win.getByRole('complementary', { name: 'Browser' })
  await win.locator('button[title=Browser]').first().click()
  await pane.waitFor()
  await pane.getByLabel('Web address').fill(base)
  await pane.getByLabel('Web address').press('Enter')
  const more = pane.getByRole('button', { name: 'More browser actions' })
  const site = pane.getByRole('button', { name: 'What it may do on this site' })
  await win.waitForFunction(() => !(document.querySelector('[aria-label="What it may do on this site"]') as HTMLButtonElement).disabled)
  await win.waitForTimeout(800)
  const pressPage = async () => {
    await app.evaluate(({ BrowserWindow }, base) => {
      const v = BrowserWindow.getAllWindows()[0]!.contentView.children.find((x: any) => x.webContents?.getURL().startsWith(base)) as any
      for (const type of ['mouseDown', 'mouseUp']) v.webContents.sendInputEvent({ type, x: 200, y: 200, button: 'left', clickCount: 1 })
    }, base)
    await win.waitForTimeout(300)
  }
  const sheet = pane.locator('.web-sheet')
  for (const [b, n] of [[more, 'More'], [site, 'Site']] as const) {
    await b.click(); await settle()
    check(await sheet.count() === 1, `${n} opens beside the page`)
    await win.mouse.click(top.x, 300); await settle()
    check(await sheet.count() === 0, `${n} closes on a press in the chat`)
    await b.click(); await settle(); await b.click(); await settle()
    check(await sheet.count() === 0, `${n} closes on its own button`)
    await b.click(); await settle(); await win.keyboard.press('Escape'); await settle()
    check(await sheet.count() === 0 && await b.evaluate((e) => e === document.activeElement), `${n} closes on Escape and gives the keyboard back`)
    await b.click(); await settle(); await pressPage()
    check(await sheet.count() === 0, `${n} closes on a press in the web page`)
  }
  await site.click(); await settle()
  await sheet.getByRole('radio').first().click(); await settle()
  check(await sheet.count() === 1, 'Site stays for a press inside')
  await more.click(); await settle()
  check(await sheet.count() === 1 && await more.getAttribute('aria-expanded') === 'true', 'the other button swaps the sheet')
  await win.keyboard.press('Escape'); await settle()
  await win.getByRole('button', { name: 'Add images' }).click(); await settle()
  check(await pops.count() === 1, 'a menu opens while the web page shows')
  await pressPage()
  check(await pops.count() === 0, 'a press in the web page closes a menu')
  await pane.getByRole('button', { name: 'Close browser' }).click()

  // The keyboard moving into a framed file closes menus too.
  await win.getByRole('button', { name: 'Add images' }).click(); await settle()
  await win.evaluate(() => { const f = Object.assign(document.createElement('iframe'), { id: 'framed', srcdoc: '<p>File</p>' }); f.style.cssText = 'position:fixed;left:600px;top:100px;width:300px;height:200px;z-index:9'; document.querySelector('.app')!.append(f) })
  await win.waitForTimeout(300)
  await win.mouse.click(700, 180); await settle()
  check(await pops.count() === 0, 'a press in a framed file closes a menu')
  await win.evaluate(() => document.getElementById('framed')!.remove())
  await win.keyboard.press('Escape')
  }

  if (runs('pages')) {
  await side.getByRole('button', { name: 'Garden', exact: true }).click()
  await win.waitForTimeout(700)
  await sweep('Project', win.locator('body'), top)
  for (const name of ['Taxila', 'Code review', 'Projects']) {
    const go = side.getByRole('button', { name, exact: true })
    if (!await go.count()) { console.log('skip', name); continue }
    await go.first().click()
    await win.waitForTimeout(700)
    await sweep(name, win.locator('body'), top)
  }
  const artifacts = win.getByRole('tab', { name: 'Artifacts', exact: true })
  await side.getByRole('button', { name: 'Taxila', exact: true }).click()
  await artifacts.click(); await win.waitForTimeout(500)
  await sweep('Artifacts', win.locator('body'), top)
  const options = win.getByRole('button', { name: 'Library options' })
  await options.click(); await settle()
  await pops.locator('.sw').first().click(); await settle()
  check(await pops.count() === 1, 'Library options stays for a press on its switch')
  await win.mouse.click(top.x, top.y); await settle()
  check(await pops.count() === 0, 'Library options closes on a press outside')

  }

  if (runs('settings')) {
  await side.getByRole('button', { name: /^New chat/ }).first().waitFor()
  await win.waitForTimeout(500)
  await win.keyboard.press('Meta+,')
  const dialog = win.getByRole('dialog', { name: 'Settings' })
  await dialog.waitFor()
  const pages = await dialog.locator('.st-nav button').allInnerTexts()
  // A spot in the empty strip above the first page button, inside the dialog.
  const first = (await dialog.locator('.st-nav button').first().boundingBox())!
  const quiet = await win.evaluate(([x, y]) => {
    for (let up = 4; up < 200; up += 4) { const e = document.elementFromPoint(x!, y! - up); if (e && !e.closest('button,input,label,.modal-bg:not(:has(*))') && !e.matches('dialog')) return { x: x!, y: y! - up } }
    throw new Error('no quiet spot')
  }, [first.x + first.width / 2, first.y])
  for (const page of pages) {
    const go = dialog.locator('.st-nav button').filter({ hasText: page.split('\n')[0]! }).first()
    await go.click(); await win.waitForTimeout(450)
    await sweep(`Settings, ${page.split('\n')[0]}`, dialog, quiet)
    if (!await dialog.isVisible()) { check(false, `Settings stays open on ${page}`); break }
  }
  check(await dialog.isVisible(), 'Settings itself stays open the whole time')
  await win.screenshot({ path: join(shots, 'settings.png') })
  }
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log(seen.size, 'menus tried')
} catch (e) {
  await win.screenshot({ path: join(shots, 'stopped.png') }).catch(() => {})
  console.error(e); process.exitCode = 1
} finally {
  await app.close()
  server.close()
}
