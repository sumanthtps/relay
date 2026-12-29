/// <reference lib="dom" />
// A memory saves with only its text, and a passage picked in a chat arrives whole.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, type Locator } from 'playwright'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'save-memory')
mkdirSync(shots, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'save-memory-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', autoApprove: false, defaultMode: 'off', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as never)
const s = db.createSession({ title: 'Greeting', projectId: null, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'off' } as never)
db.addMessage({ sessionId: s.id, role: 'user', content: 'hi', meta: {} })
db.addMessage({ sessionId: s.id, role: 'assistant', content: 'Hello, Sam! How can I help you today?', meta: { path: 'direct', engine: 'claude', model: 'sonnet' } })
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), PATH: `/usr/bin:/bin:${process.execPath.replace(/\/node$/, '')}` } as never })
const failed: string[] = []
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(6000)
  await w.setViewportSize({ width: 1440, height: 900 })
  const memory = w.getByRole('dialog', { name: 'Memory' }), text = memory.getByLabel('Memory text'), title = memory.getByLabel('Memory title'), save = memory.getByRole('button', { name: 'Save', exact: true })
  const check = async (name: string, go: () => Promise<void>) => {
    try { await go(); console.log('ok', name) } catch (e) { failed.push(name); await w.screenshot({ path: join(shots, `mem-failed-${failed.length}.png`) }); console.log('FAILED', name, '\n   ', String((e as Error).message).split('\n').slice(0, 9).join(' | ')) }
    if (await memory.count()) { await memory.getByRole('button', { name: 'Close memory' }).click(); await memory.waitFor({ state: 'detached' }) }
  }
  await w.getByRole('complementary', { name: 'Navigation and chats' }).getByText('Greeting', { exact: true }).last().click()
  const line = w.getByRole('region', { name: 'Chat messages' }).getByText('Hello, Sam! How can I help you today?', { exact: true })
  await line.waitFor(); await w.waitForTimeout(500)
  // Where a letter starts on screen, so the mouse can be pressed and let go exactly there.
  const at = (l: Locator, i: number) => l.evaluate((el, i) => {
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!, r = document.createRange()
    r.setStart(node, i); r.setEnd(node, i); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2 }
  }, i)
  const drag = async (from: number, to: number, end?: { x: number; y: number }) => {
    const a = await at(line, from), b = end ?? await at(line, to)
    await w.mouse.move(a.x, a.y); await w.mouse.down(); await w.mouse.move(b.x, b.y, { steps: 8 }); await w.mouse.up()
  }
  const keep = w.getByRole('toolbar', { name: 'Selection actions' }).getByRole('button', { name: 'Save to memory' })
  const all = 'Hello, Sam! How can I help you today?'
  await check('a whole line arrives whole', async () => { await drag(0, all.length); await keep.click(); assert.equal(await text.inputValue(), all) })
  await check('a selection that starts or stops inside a word takes the whole word', async () => { await drag(7, 17); await keep.click(); assert.equal(await text.inputValue(), 'Sam! How can') })
  await check('a selection made longer with the keyboard arrives as it looks', async () => {
    await drag(0, 5); await keep.waitFor(); for (let i = 0; i < 5; i++) await w.keyboard.press('Shift+ArrowRight')
    const seen = await w.evaluate(() => getSelection()!.toString()); assert.equal(seen, 'Hello, Sam')
    await keep.click(); assert.equal(await text.inputValue(), seen)
  })
  await check('letting go outside the chat still counts', async () => {
    const box = (await w.locator('aside.pane').boundingBox()); const a = await at(line, 7)
    await drag(7, 0, { x: (box?.x ?? 1300) + 60, y: a.y }); await keep.click(); assert.equal(await text.inputValue(), 'Sam! How can I help you today?')
  })
  await check('it saves with no title, and names itself', async () => {
    await drag(0, all.length); await keep.click()
    assert.equal(await title.inputValue(), ''); await w.screenshot({ path: join(shots, 'mem-new.png') })
    await save.click(); await memory.getByRole('button', { name: 'Edit' }).waitFor()
    await memory.locator('.memory-detail strong').getByText(all).waitFor(); await w.screenshot({ path: join(shots, 'mem-saved.png') })
  })
  await check('a long one gets a short name, and an empty one says what it needs', async () => {
    await w.getByRole('button', { name: /^Memory/ }).click(); await memory.getByRole('button', { name: 'New memory' }).click()
    await memory.getByText('Write something to save it.').waitFor(); assert.equal(await save.isDisabled(), true)
    await text.fill('\n  Use British spelling in every report, letter and page that goes to the finance team, and never shorten the names of the months.\nSecond line'); await save.click()
    const name = await memory.locator('.memory-detail strong').textContent(); assert.ok(name!.startsWith('Use British spelling') && name!.length <= 61 && name!.endsWith('…'), name!)
    await memory.getByRole('button', { name: 'Edit' }).click(); await title.fill('Spelling'); await save.click()
    await memory.locator('.memory-detail strong').getByText('Spelling', { exact: true }).waitFor()
  })
  await check('asked in the chat, it is kept, shown, and can be moved or forgotten', async () => {
    const box = w.locator('#composer'), note = w.locator('.kept-note')
    const main = () => w.evaluate(() => (window as any).relay.call('memories').then((l: any[]) => l.map((m) => m.text)))
    await box.fill('remember to always use playwright'); await box.press('Enter')
    await note.getByText('Remembered in every chat').waitFor(); assert.deepEqual(await main(), ['Always use playwright'])
    await w.locator('.assistant-reply').nth(1).waitFor(); await w.waitForTimeout(600); await w.screenshot({ path: join(shots, 'mem-asked.png') })
    await note.getByRole('button', { name: 'Only in this chat' }).click(); await note.getByText('Remembered in this chat').waitFor(); assert.deepEqual(await main(), [])
    await w.getByRole('button', { name: /^Memory/ }).click(); await memory.getByRole('button', { name: 'Always use playwright' }).waitFor(); await memory.getByRole('button', { name: 'Close memory' }).click()
    await note.getByRole('button', { name: 'Use in every chat' }).click(); await note.getByText('Remembered in every chat').waitFor(); assert.deepEqual(await main(), ['Always use playwright'])
    await note.getByRole('button', { name: 'Forget' }).click(); await note.getByText('Not remembered').waitFor(); assert.deepEqual(await main(), [])
  })
} finally { await app.close() }
assert.deepEqual(failed, [])
console.log('save memory e2e passed')
