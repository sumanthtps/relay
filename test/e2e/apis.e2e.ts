/// <reference lib="dom" />
import assert from 'node:assert/strict'
import axe from 'axe-core'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { _electron as electron } from 'playwright'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const KEY = 'pretend words only'
const got: { method: string; url: string; pass: unknown }[] = []
const server = createServer((req, res) => {
  got.push({ method: req.method!, url: req.url!, pass: req.headers['x-pass'] })
  const right = req.headers['x-pass'] === KEY
  res.writeHead(right ? 200 : 401, { 'content-type': 'application/json' })
  res.end(JSON.stringify(right ? { city: 'Oslo', days: [{ day: 'Monday', high: 4 }, { day: 'Tuesday', high: 6 }] } : { error: 'no' }))
})
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`

const data = mkdtempSync(join(tmpdir(), 'thunder-apis-'))
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
mkdirSync(join(data, 'demo-site'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, defaultModel: 'sonnet', defaultEngine: 'claude', theme: 'light', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as Parameters<RelayDb['saveSettings']>[0])
db.addProject(join(data, 'demo-site'), 'Demo site')
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'profile'), FAKE_CONNECTORS: '1' } })
try {
  const win = await app.firstWindow()
  const errors: string[] = []
  win.on('pageerror', (e) => errors.push(e.message))
  win.setDefaultTimeout(8000)
  await win.setViewportSize({ width: 1440, height: 1000 })
  const settings = win.getByRole('dialog', { name: 'Settings', exact: true })
  const openPage = async () => {
    await win.getByRole('complementary', { name: 'Navigation and chats' }).waitFor()
    await win.keyboard.press('Meta+,')
    await settings.getByRole('button', { name: 'Connectors', exact: true }).click()
  }
  const step = (n: string) => console.log('ok', n)
  const shot = async (name: string) => { if (shots) await win.screenshot({ path: join(shots, `${name}.png`) }) }
  const check = async (where: string) => {
    await win.waitForTimeout(400)
    await win.evaluate(axe.source)
    const bad = await win.evaluate(async () => (await (window as unknown as { axe: typeof axe }).axe.run('.cn', { runOnly: ['wcag2a', 'wcag2aa'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`))
    assert.deepEqual(bad, [], where)
    assert.deepEqual(await win.evaluate(() => [...document.querySelectorAll('.cn-api *, .cn-in *')].filter((e) => !e.closest('pre') && e.getBoundingClientRect().right > document.querySelector('.cn')!.getBoundingClientRect().right + 12).map((e) => e.className || e.tagName)), [], `${where}: runs over the side`)
  }
  await openPage()
  await settings.getByRole('button', { name: 'Add an API', exact: true }).click()
  const form = settings.getByRole('form', { name: 'Add an API' })
  const answer = form.getByLabel('What it answered')

  await form.getByLabel('Address', { exact: true }).fill(`${base}/forecast?city=oslo&api_key=${encodeURIComponent('pretend old words')}`)
  assert.equal(await form.getByLabel('Address', { exact: true }).inputValue(), `${base}/forecast`)
  assert.equal(await form.getByLabel('Path').inputValue(), '?city=oslo')
  assert.equal(await form.getByLabel('Its name there').inputValue(), 'api_key')
  assert.equal(await form.getByLabel('Key', { exact: true }).inputValue(), 'pretend old words')
  step('a pasted address is taken apart, and its key moves to Sign-in')

  await form.getByLabel('Address', { exact: true }).fill(base)
  await form.getByLabel('Name', { exact: true }).fill('Weather')
  await form.getByLabel('Path').fill('/forecast?city=oslo')
  await form.getByRole('button', { name: /^Sign-in: / }).click()
  await win.getByRole('option', { name: 'Key in a header' }).click()
  await form.getByLabel('Header', { exact: true }).fill('X-Pass')
  await form.getByRole('button', { name: 'Try it' }).click()
  await form.getByText('Give the key first.').waitFor()
  await form.getByLabel('Key', { exact: true }).fill('something else')
  await form.getByLabel('Path').press('Enter')
  await form.getByText('It refused the sign-in. Check the key (401)').waitFor()
  await form.getByLabel('Key', { exact: true }).fill(KEY)
  await form.getByRole('button', { name: 'Try it' }).click()
  await answer.getByText('"Tuesday"').waitFor()
  assert.equal(await form.getByLabel('Key', { exact: true }).getAttribute('type'), 'password')
  await check('the form')
  await shot('form-light')
  step('a request can be tried before anything is saved')

  await form.getByRole('button', { name: 'Save' }).click()
  const row = settings.getByRole('article', { name: 'Weather', exact: true })
  await row.getByText(`API at ${base.slice(7)}`).waitFor()
  for (const tool of ['Claude', 'Codex']) assert.equal(await row.getByRole('button', { name: new RegExp(`^Weather in ${tool} `) }).getAttribute('data-s'), 'on')
  await row.getByRole('group', { name: 'Try a request' }).waitFor()
  assert.equal(await row.getByLabel('Path').inputValue(), '/forecast?city=oslo')
  await row.getByRole('button', { name: 'Try it' }).click()
  await row.getByLabel('What it answered').getByText('"Oslo"').waitFor()
  await check('the row')
  await row.scrollIntoViewIfNeeded()
  await shot('row-light')
  assert.equal(readFileSync(join(data, 'relay.db')).includes(KEY), false)
  step('it is saved for both tools, and the key is not in the data as it was typed')

  for (const [name, width, height] of [['small', 760, 800], ['tiny', 560, 760]] as const) {
    await win.setViewportSize({ width, height })
    await check(name)
    await row.scrollIntoViewIfNeeded()
    await shot(`row-${name}`)
  }
  await win.setViewportSize({ width: 1440, height: 1000 })
  await win.evaluate(() => { document.querySelector('.app')!.classList.replace('lt', 'dk') })
  await check('the row, dark')
  await row.scrollIntoViewIfNeeded()
  await shot('row-dark')

  await row.getByRole('button', { name: 'Change', exact: true }).click()
  const edit = settings.getByRole('form', { name: 'Change Weather' })
  assert.equal(await edit.getByLabel('Key', { exact: true }).inputValue(), '')
  await edit.getByText('Other headers').click()
  await edit.getByLabel('One on each line').fill('Authorization: x')
  await edit.getByRole('button', { name: 'Save' }).click()
  await edit.getByText('looks like a key').waitFor()
  await shot('edit-dark')
  await edit.getByLabel('One on each line').fill('X-Version: 2')
  await edit.getByLabel('Name', { exact: true }).fill('Sky')
  await edit.getByRole('button', { name: 'Save' }).click()
  const sky = settings.getByRole('article', { name: 'Sky', exact: true })
  await sky.waitFor()
  if (await sky.getByRole('button', { name: 'Change', exact: true }).count() === 0) await sky.locator('.cn-t').click()
  await sky.getByRole('button', { name: 'Try it' }).click()
  await sky.getByLabel('What it answered').getByText('"Oslo"').waitFor()
  step('it can be renamed and changed, and keeps its key')

  await settings.getByRole('button', { name: 'Close', exact: false }).first().click().catch(() => win.keyboard.press('Escape'))
  const box = win.getByRole('textbox', { name: /message/i }).first()
  await box.fill('API[sky send_request {"method":"DELETE","path":"/forecast"}]')
  await box.press('Enter')
  const card = win.getByRole('group', { name: 'Permission request' })
  await card.getByText('Let Claude delete something in Sky?').waitFor()
  await card.getByText(`DELETE ${base}/forecast`).waitFor()
  await shot('ask-dark')
  assert.equal(got.some((g) => g.method === 'DELETE'), false)
  await card.getByRole('button', { name: /^(Deny|No)$/ }).click()
  await win.getByText('The user said no').first().waitFor()
  assert.equal(got.some((g) => g.method === 'DELETE'), false)
  step('a chat asks before it deletes, and no means no')

  await openPage()
  await sky.locator('.cn-t').click()
  await sky.getByRole('button', { name: 'Remove', exact: true }).click()
  await sky.getByText('Remove Sky and its key?').waitFor()
  await sky.getByRole('button', { name: 'Remove', exact: true }).click()
  await sky.waitFor({ state: 'detached' })
  step('it can be removed')
  assert.deepEqual(errors, [])
} finally { await app.close(); server.close() }
