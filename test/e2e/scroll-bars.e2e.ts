/// <reference lib="dom" />
// With macOS set to always show scroll bars, nothing in the window draws one, and everything still scrolls.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'scroll-bars')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'bars-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', autoApprove: false, defaultMode: 'off', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as never)
const s = db.createSession({ title: 'Long chat', projectId: null, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'off' } as never)
for (let i = 0; i < 30; i++) {
  db.addMessage({ sessionId: s.id, role: 'user', content: `Question ${i}`, meta: {} })
  db.addMessage({ sessionId: s.id, role: 'assistant', content: i === 29 ? 'The last answer.\n\n```js\n' + 'const long = 1; '.repeat(40) + '\n```' : 'An answer with some words in it.\n\n'.repeat(4), meta: { path: 'direct', engine: 'claude', model: 'sonnet' } })
}
for (const name of ['hello_world.py', 'deque_rotation_notes.md']) { writeFileSync(join(home, name), 'x'); db.pinItem(`chat:${s.id}`, 'file', join(home, name)) }
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.', '-AppleShowScrollBars', 'Always'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: `/usr/bin:/bin:${process.execPath.replace(/\/node$/, '')}` } as never })
const failed: string[] = []
const check = async (name: string, go: () => Promise<void>) => { try { await go(); console.log('ok', name) } catch (e) { failed.push(name); console.log('FAILED', name, '\n   ', String((e as Error).message).split('\n').slice(0, 14).join(' | ')) } }
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(8000)
  await w.setViewportSize({ width: 1440, height: 900 })
  await app.evaluate(({ ipcMain }) => {
    const on = { state: 'connected' }, list = ['github', 'gmail', 'slack', 'notion', 'linear', 'figma', 'drive', 'calendar'].map((id) => ({ id, label: id, claude: on, codex: on }))
    ipcMain.removeHandler('relay:connectorStatus'); ipcMain.handle('relay:connectorStatus', () => ({ ok: true, value: list }))
  })
  const bars = () => w.evaluate(() => [...document.querySelectorAll<HTMLElement>('*')].flatMap((el) => {
    const c = getComputedStyle(el), side = el.offsetWidth - el.clientWidth - parseFloat(c.borderLeftWidth) - parseFloat(c.borderRightWidth), foot = el.offsetHeight - el.clientHeight - parseFloat(c.borderTopWidth) - parseFloat(c.borderBottomWidth)
    return /auto|scroll/.test(c.overflowX + c.overflowY) && el.clientWidth > 0 && (side > 1 || foot > 1) ? [`${el.tagName}.${el.className} ${side} ${foot}`] : []
  }))
  await check('this window would draw a bar', async () => {
    assert.ok(await w.evaluate(() => {
      const f = document.createElement('iframe'); document.body.append(f)
      const d = f.contentDocument!; d.body.innerHTML = '<div style="width:50px;height:50px;overflow:scroll"></div>'
      const el = d.querySelector('div')!, width = el.offsetWidth - el.clientWidth; f.remove(); return width
    }) > 5)
  })
  const side = w.getByRole('complementary', { name: 'Navigation and chats' }), panel = w.locator('aside.pane')
  const chat = w.getByRole('region', { name: 'Chat messages' })
  await side.getByText('Long chat', { exact: true }).last().click(); await chat.getByText('The last answer.').waitFor()
  if (!await panel.count()) await w.getByRole('button', { name: 'Toggle workspace panel' }).click()
  await panel.getByText('hello_world.py').waitFor(); await w.waitForTimeout(600)
  await w.screenshot({ path: join(shots, 'bars-chat.png') })
  await check('a chat has none', async () => assert.deepEqual(await bars(), []))
  const top = () => chat.evaluate((el) => el.scrollTop)
  await check('the wheel and the keyboard still scroll it', async () => {
    const start = await top(); assert.ok(start > 500)
    await chat.hover(); await w.mouse.wheel(0, -400); await w.waitForTimeout(400); const wheel = await top(); assert.ok(wheel < start - 200)
    await chat.focus(); await w.keyboard.press('PageUp'); await w.waitForTimeout(600); const page = await top(); assert.ok(page < wheel - 200)
    await w.keyboard.press('Home'); await w.waitForTimeout(900); assert.equal(await top(), 0)
    await w.keyboard.press('End'); await w.waitForTimeout(900)
  })
  await check('a long line of code still moves sideways', async () => {
    const code = chat.locator('pre').last(); await code.scrollIntoViewIfNeeded(); await code.hover(); await w.mouse.wheel(300, 0); await w.waitForTimeout(400)
    assert.ok(await code.evaluate((el) => [el, ...el.querySelectorAll('*'), el.parentElement!].some((x) => x.scrollLeft > 100)))
  })
  await check('side panel names are whole', async () => {
    const cut = async () => panel.locator('.tx, .pname').evaluateAll((l) => l.filter((x) => { const r = document.createRange(); r.selectNodeContents(x.firstChild!); return r.getBoundingClientRect().width > x.getBoundingClientRect().width + 0.01 }).map((x) => x.textContent))
    // This one is longer than the panel. Its whole name is in the tooltip.
    const long = 'deque_rotation_notes.md'
    assert.deepEqual((await cut()).filter((t) => t !== long), [])
    const box = (await panel.boundingBox())!
    await w.mouse.move(box.x, 450); await w.mouse.down(); await w.mouse.move(box.x + 400, 450, { steps: 5 }); await w.mouse.up(); await w.waitForTimeout(400)
    assert.ok((await panel.boundingBox())!.width < box.width)
    await w.screenshot({ path: join(shots, 'bars-narrow.png') })
    assert.deepEqual((await cut()).filter((t) => t !== long), [])
  })
  for (const page of ['Dia', 'My Assistant', 'Projects', 'Code review', 'Taxila']) await check(`${page} has none`, async () => {
    await side.getByRole('button', { name: page, exact: true }).click(); await w.waitForTimeout(900); assert.deepEqual(await bars(), [])
  })
  await check('nor does Settings, which still scrolls', async () => {
    await w.keyboard.press('Meta+,'); const main = w.locator('.st-main'); await main.waitFor(); await w.waitForTimeout(500)
    assert.deepEqual(await bars(), [])
    await main.hover(); await w.mouse.wheel(0, 300); await w.waitForTimeout(400)
    assert.ok(await main.evaluate((el) => el.scrollHeight <= el.clientHeight || el.scrollTop > 0))
  })
} finally { await app.close() }
assert.deepEqual(failed, [])
console.log('scroll bars e2e passed')
