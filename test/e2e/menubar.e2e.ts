// Thunder's icon in the menu bar, with a stand-in for the icon itself: limits, running work, a question answered there, and opening the chat.
import { _electron as electron, type Page } from 'playwright'
import axe from 'axe-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'menubar-'))
const shots = process.env.SHOTS || join(data, 'shots')
for (const dir of [shots, join(data, '.claude'), join(data, '.codex')]) mkdirSync(dir, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, FAKE_CODEX_USED: '70', HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') } })
const w = await app.firstWindow(), errors: string[] = []
const watch = (p: Page) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) }); p.setDefaultTimeout(8000) }
watch(w)
const call = (name: string, ...args: unknown[]) => w.evaluate(([n, a]) => (window as any).relay.call(n, ...(a as unknown[])), [name, args] as const) as Promise<any>
const tray = () => app.evaluate(() => { const [t] = (globalThis as any).testTrays; return t ? { title: t.title as string, tip: t.tip as string } : null })
const press = (event = 'click') => app.evaluate((_, event) => { (globalThis as any).testTrays[0].emit(event) }, event)
const shown = () => app.evaluate(({ BrowserWindow }) => !!BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('#menubar'))?.isVisible())
const until = async (test: () => Promise<boolean>, what: string) => { for (let i = 0; i < 100; i++) { if (await test()) return; await new Promise((r) => setTimeout(r, 50)) } throw Error(`Never happened: ${what}`) }
let bar: Page | undefined
const readable = async () => {
  await bar!.evaluate(axe.source)
  const found = await bar!.evaluate(async () => (await (window as any).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(', ')}`))
  assert.deepEqual(found, [])
}

try {
  await w.getByRole('button', { name: /^New chat/ }).first().waitFor()
  await until(async () => !!(await tray())?.tip.includes('Codex: 30% left'), 'the icon knows the limits')
  assert.equal((await tray())!.title, '')
  await app.evaluate(() => { const [t] = (globalThis as any).testTrays; if (t.image.isEmpty() || !t.image.isTemplateImage()) throw Error('The icon is empty') })
  writeFileSync(join(shots, 'icon.png'), Buffer.from(await app.evaluate(() => (globalThis as any).testTrays[0].image.toPNG({ scaleFactor: 2 }).toString('base64')), 'base64'))

  // Quiet: limits only.
  const opened = app.waitForEvent('window')
  await press()
  bar = await opened
  watch(bar)
  await bar.getByText('Nothing is running, and nothing needs you.').waitFor()
  await bar.getByRole('region', { name: 'Codex limits' }).getByText('30% left').waitFor()
  await until(shown, 'the panel is open')
  await bar.waitForTimeout(400)
  await bar.screenshot({ path: join(shots, 'quiet.png'), omitBackground: true })
  await bar.keyboard.press('Escape')
  await until(async () => !(await shown()), 'Escape closes it')

  // A question waits: the icon says so, and it can be answered right there.
  const s = await call('createSession', { projectId: null, mode: 'off', model: 'haiku', effort: 'low' })
  void call('send', s.id, 'ASK_INPUT').catch(() => undefined)
  await until(async () => (await tray())!.title.includes('1 waiting'), 'the icon counts the question')
  await new Promise((r) => setTimeout(r, 300))
  await press()
  const ask = bar.getByRole('group', { name: 'Questions' })
  await ask.waitFor()
  await until(shown, 'the panel is open again')
  await bar.waitForTimeout(300)
  await bar.screenshot({ path: join(shots, 'question.png'), omitBackground: true })
  const fits = () => bar!.evaluate(() => { const e = document.querySelector('.mb-in')!, over = e.scrollHeight - e.clientHeight, space = innerHeight - document.querySelector('.mb')!.getBoundingClientRect().height; return Math.abs(over) <= 1 && Math.abs(space) <= 2 })
  assert(await fits(), 'the window fits its contents')
  await call('saveSettings', { zoom: 125 })
  await until(fits, 'it fits when everything is bigger')
  await call('saveSettings', { zoom: 100 })
  await until(fits, 'and at the usual size again')
  await readable()
  await ask.getByRole('radio').first().check()
  await ask.getByRole('button', { name: 'Submit answers' }).click()
  await ask.waitFor({ state: 'detached' })
  await until(async () => (await tray())!.title === '', 'the count goes')
  await until(async () => (await call('sessionDetail', s.id)).session.status === 'idle', 'the chat goes on')

  // Dia shares the icon. The number shows only when asked for, and listening shows even with the icon off.
  await call('saveSettings', { menuBar: 'number' })
  await until(async () => (await tray())!.title === ' 30%', 'the number shows')
  await call('saveSettings', { menuBar: 'off' })
  await until(async () => (await tray()) === null, 'the icon can be turned off')
  await call('saveSettings', { menuBar: 'icon', theme: 'light' })
  await until(async () => !!(await tray()), 'and on')
  assert.equal(await app.evaluate(() => (globalThis as any).testTrays.length), 1)

  // Running work, and opening its chat in the main window.
  void call('send', s.id, 'SLOW_4000 please').catch(() => undefined)
  await new Promise((r) => setTimeout(r, 300))
  await press()
  await bar.getByRole('region', { name: 'Codex limits' }).waitFor()
  await until(shown, 'open for running work')
  await bar.waitForTimeout(300)
  await bar.screenshot({ path: join(shots, 'light.png'), omitBackground: true })
  await readable()
  await bar.getByRole('button', { name: 'New chat' }).click()
  await until(async () => !(await shown()), 'opening something closes the panel')
  await w.locator('#composer').waitFor()

  await press('right-click')
  assert.deepEqual(await app.evaluate(() => (globalThis as any).testTrays[0].menu.items.map((i: any) => i.label).filter(Boolean)), ['Open Thunder', 'New Chat', 'Settings…', 'Quit Thunder'])

  // With every window closed, the icon still brings Thunder back.
  await app.evaluate(({ BrowserWindow }) => { for (const x of BrowserWindow.getAllWindows()) if (!x.webContents.getURL().endsWith('#menubar')) x.close() })
  await new Promise((r) => setTimeout(r, 300))
  await press()
  await until(shown, 'open with no other window')
  const again = app.waitForEvent('window')
  await bar.getByRole('button', { name: 'Open Thunder' }).click()
  const back = await again
  watch(back)
  await back.getByRole('button', { name: /^New chat/ }).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('Menu bar: limits, count, answering, running work, off switch and coming back all work')
} catch (e) {
  await bar?.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined)
  console.error(e, errors)
  process.exitCode = 1
} finally { await app.close().catch(() => undefined) }
process.exit()
