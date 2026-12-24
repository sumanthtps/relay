/// <reference lib="dom" />
// Local models, against a stand-in for Ollama. It never reaches the real one, or ollama.com.
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-lm')
mkdirSync(shots, { recursive: true })
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
const GiB = 1024 ** 3
const box = { down: false, models: [{ name: 'qwen2.5-coder:14b', size: 8988124298, details: { context_length: 32768 }, capabilities: ['completion'] }] as any[], loaded: [] as any[], calls: [] as [string, any][], part: 0, slow: 60 }
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const part of req) raw += part
  const body = raw ? JSON.parse(raw) : null
  const path = req.url!
  if (box.down) return void req.socket.destroy()
  if (body) box.calls.push([path, body])
  const json = (o: unknown, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)) }
  const put = (name: string, o: any) => { box.loaded = o.keep_alive === 0 ? box.loaded.filter((m) => m.name !== name) : [{ name, size: 9e9 + o.options.num_ctx * 196608, size_vram: 0, context_length: o.options.num_ctx }] }
  if (path === '/api/tags') return json({ models: box.models })
  if (path === '/api/ps') return json({ models: box.loaded })
  if (path === '/api/show') return json({ model_info: { 'general.architecture': 'q', 'q.block_count': 48, 'q.attention.head_count': 40, 'q.attention.head_count_kv': 8, 'q.embedding_length': 5120 } })
  if (path === '/api/delete') { box.models = box.models.filter((m) => m.name !== body.model); return json({}) }
  if (path === '/api/generate') { if (body.keep_alive !== 0) await wait(700); put(body.model, body); return json({ done: true }) }
  if (path === '/api/pull') {
    const total = 6550825373
    const timer = setInterval(() => {
      box.part = Math.min(total, box.part + total / box.slow)
      res.write(JSON.stringify({ digest: 'a', total, completed: Math.round(box.part) }) + '\n')
      if (box.part >= total) { clearInterval(timer); box.models.push({ name: body.model, size: total, details: { context_length: 262144 }, capabilities: ['completion', 'vision', 'thinking'] }); res.end(JSON.stringify({ status: 'success' }) + '\n') }
    }, 100)
    res.on('close', () => clearInterval(timer))
    return
  }
  if (path === '/api/chat') {
    put(body.model, body)
    await wait(500)
    const ask = body.messages.at(-1).content
    const content = ask.includes('src/cart.ts') ? JSON.stringify({ findings: [{ line: 4, severity: 'high', title: 'Skips the first line', detail: 'Starts at 1' }] })
      : ask.includes('src/refund.ts') ? JSON.stringify({ findings: [] }) : ask.includes('Priya') ? JSON.stringify({ name: 'Priya Nair', cents: 4850, date: '2026-02-03' }) : `Local reply to ${ask.slice(0, 40)}`
    return void res.end(JSON.stringify({ message: { content }, done: true }))
  }
  if (path.startsWith('/v2/library/granite4.1/')) return json({ layers: [{ size: 5347932600 }] })
  if (path.startsWith('/v2/library/huge/')) return json({ layers: [{ size: 40e9 }] })
  json({ error: 'missing' }, 404)
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
const fake = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const dataDir = mkdtempSync(join(tmpdir(), 'relay-lm-'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, failover: false })
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: dataDir, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud') } })
const win = await app.firstWindow()
win.setDefaultTimeout(8000)
const errors: string[] = []
win.on('pageerror', (e) => errors.push(e.message))
await win.setViewportSize({ width: 1240, height: 860 })
await app.evaluate(({ ipcMain }, fake) => {
  const request = globalThis.fetch
  globalThis.fetch = (input, options) => request(typeof input === 'string' ? input.replace(/^http:\/\/127\.0\.0\.1:11434|^https:\/\/registry\.ollama\.ai/, fake) : input, options)
  // The memory in use changes from Mac to Mac, so the test sets it.
  const real = (ipcMain as any)._invokeHandlers.get('relay:localModelsStatus')
  ipcMain.removeHandler('relay:localModelsStatus')
  ipcMain.handle('relay:localModelsStatus', async (...args) => { const r = await real(...args); const v = r.value ?? r; Object.assign(v, { ram: 24 * 1024 ** 3, used: 10.5 * 1024 ** 3, disk: 540e9, opensOllama: true }); return r })
}, fake)
const shot = async (name: string) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(join(shots, `${name}.png`), Buffer.from(png, 'base64'))
}
const step = async (name: string, work: () => Promise<void>) => { try { await work(); console.log('ok  ', name) } catch (e) { console.log('FAIL', name, (e as Error).message.slice(0, 500)); process.exitCode = 1; await shot(`fail-${name.slice(0, 20).replace(/\W/g, '-')}`) } }
const last = (path: string) => box.calls.filter((c) => c[0] === path).at(-1)?.[1]

try {
  const lm = win.getByRole('region', { name: 'Local Models', exact: true }).last()
  const title = lm.locator('.lm-say h3')
  const says = (text: string | RegExp) => title.filter({ hasText: text }).waitFor()
  const settings = async () => { await win.keyboard.press('Meta+,'); await win.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Local models', exact: true }).click() }
  await win.getByRole('button', { name: /^New chat/ }).first().waitFor()
  await settings()
  await step('shows what is here and what would fit', async () => {
    await says('No model is loaded')
    await lm.getByText('540 GB of disk free').waitFor()
    await lm.getByRole('button', { name: /Gemma 4 12B/ }).first().hover()
    await says('Gemma 4 12B fits')
    await wait(900); await shot('1-fits')
  })
  await step('loads, reads more, stays, and unloads', async () => {
    await lm.getByRole('button', { name: /^Qwen 2.5 Coder 14B/ }).click()
    await lm.getByRole('button', { name: 'Load', exact: true }).click()
    await says('Loading Qwen 2.5 Coder 14B')
    await win.mouse.move(5, 5)
    await says('Qwen 2.5 Coder 14B is ready')
    assert.deepEqual(last('/api/generate').options, { num_ctx: 8192 })
    await lm.getByRole('button', { name: '23 pages' }).click()
    await says('Qwen 2.5 Coder 14B is loaded, but tight')
    await wait(900); await shot('2-tight')
    assert.equal(last('/api/generate').options.num_ctx, 32768)
    await lm.getByRole('button', { name: '5 pages' }).click()
    await says('Qwen 2.5 Coder 14B is ready')
    await lm.getByRole('button', { name: 'Until I unload it' }).click()
    await lm.getByText('Stays loaded until you unload it.').waitFor()
    assert.equal(last('/api/generate').keep_alive, -1)
  })
  await step('checks a model and says what it missed', async () => {
    await lm.getByRole('button', { name: 'Check it' }).click()
    await says('is working')
    await wait(400); await shot('3-checking')
    await lm.getByText('Missed it').waitFor()
    await lm.getByText('Did it right').waitFor()
    await lm.getByText('It missed a bug in the checks').waitFor()
    await lm.locator('.lm-o', { hasText: 'Extra reader in Code review' }).first().locator('.sw').click()
    const cfg = await win.evaluate(() => (window as any).relay.call('crConfig')).then((r: any) => r.value ?? r)
    assert.ok(cfg.reviewers.some((r: any) => r.model === 'ollama:qwen2.5-coder:14b'))
    await wait(500); await shot('4-checked')
    await lm.getByRole('button', { name: 'Unload', exact: true }).click()
    await says('Qwen 2.5 Coder 14B fits')
    await lm.getByRole('button', { name: /^Qwen 2.5 Coder 14B/ }).click()
    await win.mouse.move(5, 5)
    await says('No model is loaded')
  })
  await step('a download carries on when Settings closes, and pauses', async () => {
    await lm.getByRole('button', { name: /^Get.*Qwen 3.5 9B/ }).click()
    await lm.getByText(/of 6.6 GB, \d+ min left/).waitFor()
    await win.keyboard.press('Escape')
    const before = box.part
    await wait(900)
    assert.ok(box.part > before, 'it kept downloading')
    await settings()
    await lm.getByRole('button', { name: 'Pause' }).click()
    await lm.getByText(/^Paused at/).waitFor()
    const paused = box.part
    await wait(400)
    assert.equal(box.part, paused, 'it stopped asking')
    await win.mouse.move(5, 5); await shot('5-paused')
    await lm.getByRole('button', { name: 'Resume' }).click()
    box.slow = 8
    await lm.getByRole('button', { name: 'Chat with Qwen 3.5 9B' }).waitFor()
  })
  await step('searches by name or by what a model is for', async () => {
    const search = lm.getByRole('searchbox', { name: 'Search models' })
    await search.fill('code'); await lm.getByRole('button', { name: /^Get.*Devstral/ }).waitFor()
    assert.equal(await lm.getByRole('button', { name: /^Get.*Gemma 4 12B/ }).count(), 0)
    await search.fill('gemma'); await lm.getByRole('button', { name: /^Get.*Gemma 4 12B/ }).waitFor()
    await wait(300); await shot('5b-search')
    await search.fill('')
  })
  await step('looks up a name, and refuses what is too big or missing', async () => {
    const name = lm.getByRole('searchbox', { name: 'Search models' })
    const find = async (text: string) => { await name.fill(text); await name.press('Enter') }
    await find('nothing'); await lm.getByText('Ollama has no model called nothing.').waitFor()
    await find('ollama run granite4.1:8b'); await lm.getByRole('button', { name: /^Get.*Granite 4.1 8B/ }).waitFor()
    // The mouse rests over the list while it changes, as a hand left on it would.
    const list = (await lm.getByRole('button', { name: /^Get.*Granite 4.1 8B/ }).boundingBox())!
    await win.mouse.move(list.x + 20, list.y + list.height / 2)
    await find('huge'); await says('huge:latest is too big'); await wait(600); await says('huge:latest is too big')
    await win.mouse.move(5, 5)
    assert.equal(await lm.getByRole('button', { name: /^Get huge/ }).count(), 0)
    await wait(900); await shot('6-too-big')
  })
  await step('light, narrow, and Ollama closed', async () => {
    await win.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'light' }))
    await wait(700); await shot('7-light')
    await win.evaluate(() => (window as any).relay.call('saveSettings', { theme: 'dark' }))
    await win.setViewportSize({ width: 620, height: 800 })
    await wait(700); await shot('8-narrow')
    assert.ok(await lm.evaluate((el) => el.scrollWidth <= el.clientWidth + 14), 'nothing runs off the side')
    assert.ok(await lm.evaluate((el) => el.querySelector('.lm-cap')!.getBoundingClientRect().right <= el.querySelector('.lm-l.l2')!.getBoundingClientRect().left), 'the labels under the picture do not touch')
    await win.setViewportSize({ width: 1240, height: 860 })
    box.down = true
    await says('Ollama is closed'); await wait(600); await shot('9-closed')
    await win.mouse.move(5, 5)
    box.down = false
    await says('huge:latest is too big')
  })
  await step('removes a model after asking', async () => {
    await win.mouse.move(5, 5)
    await lm.getByRole('button', { name: /^Qwen 2.5 Coder 14B/ }).click()
    await lm.getByRole('button', { name: 'Remove, frees 9 GB' }).click()
    assert.equal(box.models.length, 2, 'nothing goes before the second press')
    await lm.getByRole('button', { name: 'Remove', exact: true }).click()
    await lm.getByRole('button', { name: 'Chat with Qwen 2.5 Coder 14B' }).waitFor({ state: 'detached' })
    assert.deepEqual(box.models.map((m) => m.name), ['qwen3.5:9b'])
    const cfg = await win.evaluate(() => (window as any).relay.call('crConfig')).then((r: any) => r.value ?? r)
    assert.ok(!cfg.reviewers.some((r: any) => r.model.startsWith('ollama:')), 'Code review drops it too')
  })
  const message = win.getByRole('textbox', { name: 'Message', exact: true })
  await step('Chat opens with that model', async () => {
    await lm.getByRole('button', { name: 'Chat with Qwen 3.5 9B' }).click()
    box.loaded = []
    await message.fill('Hello there')
    await win.getByText('Loading Qwen 3.5 9B.').waitFor(); await shot('12-autoload')
    await message.press('Enter')
    await win.getByText('Local reply to Hello there').waitFor()
    assert.equal(last('/api/chat').think, false)
    assert.equal(last('/api/chat').model, 'qwen3.5:9b')
  })
  await step('waits for a press when Loads when needed is off', async () => {
    await settings()
    await lm.getByRole('button', { name: /^Qwen 3.5 9B/ }).click()
    const auto = lm.getByRole('switch', { name: 'Qwen 3.5 9B loads when needed' })
    assert.ok(await auto.isChecked(), 'on to start with')
    await lm.locator('.lm-o', { hasText: 'Loads when needed' }).last().locator('.sw').click()
    await lm.getByText('Only loads when you press Load').waitFor()
    await wait(500); await shot('13-by-hand')
    box.loaded = []
    await win.keyboard.press('Escape')
    await win.getByText('Qwen 3.5 9B is not loaded.').waitFor()
    const before = box.calls.filter((c) => c[0] === '/api/chat' || c[0] === '/api/generate').length
    await message.fill('By hand'); await message.press('Enter')
    await wait(500); await shot('14-not-loaded')
    assert.equal(box.calls.filter((c) => c[0] === '/api/chat' || c[0] === '/api/generate').length, before, 'nothing loads by itself')
    assert.equal(await message.inputValue(), 'By hand', 'the words stay in the box')
    assert.ok(await win.getByRole('button', { name: 'Load it' }).evaluate((el) => el === document.activeElement), 'Enter moves to Load it')
    await win.keyboard.press('Enter')
    await win.getByText('Loading Qwen 3.5 9B.').waitFor({ state: 'detached' })
    await message.press('Enter')
    await win.getByText('Local reply to By hand').waitFor()
    await win.evaluate(() => (window as any).relay.call('localSet', 'qwen3.5:9b', { auto: true }))
  })
  await step('says when the start of a long chat did not fit', async () => {
    const long = 'word '.repeat(1700)
    for (const n of ['one', 'two']) { await message.fill(`${n} ${long}`); await message.press('Enter'); await win.getByText(`Local reply to ${n}`).waitFor() }
    await win.getByText(/of this chat did not fit/).waitFor()
    await shot('10-left-out')
  })
  await step('a plan that runs out offers the local model, and only a press switches', async () => {
    await win.getByRole('button', { name: /^New chat/ }).first().click()
    await homeMode(win, 'off')
    await message.fill('LIMIT please'); await message.press('Enter')
    const offer = win.getByRole('button', { name: 'Carry on with Qwen 3.5 9B on this Mac' })
    await offer.waitFor()
    const chats = box.calls.filter((c) => c[0] === '/api/chat').length
    await wait(600); await shot('11-offer')
    assert.equal(box.calls.filter((c) => c[0] === '/api/chat').length, chats, 'nothing went to the local model by itself')
    await offer.click()
    await message.fill('Carry on'); await message.press('Enter')
    await win.getByText('Local reply to Carry on').waitFor()
    assert.ok(last('/api/chat').messages.some((m: any) => m.content.includes('LIMIT please')), 'it has the chat so far')
    await wait(300); await shot('15-carried-on')
  })
  await step('Return while the local model answers keeps the words and sends nothing twice', async () => {
    const chats = () => box.calls.filter((c) => c[0] === '/api/chat').length
    const before = chats()
    await message.fill('First one'); await message.press('Enter')
    await win.getByRole('button', { name: 'Stop', exact: true }).waitFor()
    await message.fill('Second one'); await message.press('Enter')
    await shot('16-busy')
    await win.getByText('Local reply to First one').waitFor()
    assert.equal(chats(), before + 1, 'only the first was sent')
    assert.equal(await message.inputValue(), 'Second one', 'the words stay in the box')
    await message.press('Enter')
    await win.getByText('Local reply to Second one').waitFor()
  })
  assert.deepEqual(errors, [])
} finally {
  await app.close()
  server.closeAllConnections(); server.close()
}
