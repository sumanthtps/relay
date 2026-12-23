/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'chat-menu')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-cm-'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true } as any)
const proj = db.addProject(mkdtempSync(join(tmpdir(), 'cm-proj-')), 'Checkout')
const a = db.createSession({ title: 'Budget notes', projectId: null, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as any)
db.addMessage({ sessionId: a.id, role: 'user', content: 'hello', meta: {} })
const draft = db.createSession({ title: 'Old draft', projectId: null, engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as any)
db.addMessage({ sessionId: draft.id, role: 'user', content: 'Text from the old draft', meta: {} })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud'), HOME: dataDir }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const w = await app.firstWindow()
await w.setViewportSize({ width: 1300, height: 860 })
const ok = (m: string) => console.log('ok', m)
const pageErrors: string[] = []
w.on('pageerror', (e) => pageErrors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300)) })
const row = (t: string) => w.locator('.si', { hasText: t }).first()
const open = async (t: string) => { await row(t).hover(); await row(t).getByRole('button', { name: 'Chat actions' }).click(); await w.locator('.chat-menu').waitFor() }
try {
  await open('Budget notes')
  const labels = await w.locator('.chat-menu > .cm-item span, .chat-menu > .cm-sub > .cm-item span').allInnerTexts()
  assert.deepEqual(labels, ['Open in', 'Pin', 'Mark as unread', 'Rename', 'Copy link', 'Move', 'Fork', 'Share', 'Copy session ID', 'Archive', 'Delete'])
  await w.screenshot({ path: join(shots, 'menu.png') })
  ok('menu has every option in order')
  await w.keyboard.press('u')
  await row('Budget notes').getByRole('img', { name: 'Unread' }).waitFor()
  ok('U marks as unread')
  await row('Budget notes').getByTitle('Budget notes', { exact: true }).click()
  await row('Budget notes').getByRole('img', { name: 'Unread' }).waitFor({ state: 'detached' })
  await open('Budget notes')
  await w.keyboard.press('u')
  await row('Budget notes').getByRole('img', { name: 'Unread' }).waitFor()
  await row('Budget notes').getByTitle('Budget notes', { exact: true }).click()
  await row('Budget notes').getByRole('img', { name: 'Unread' }).waitFor({ state: 'detached' })
  ok('the active chat can be marked unread and cleared by reopening it')
  await open('Budget notes')
  await w.keyboard.press('c')
  assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /^thunder:\/\/chat\//)
  ok('C copies a chat link')
  await open('Budget notes')
  await w.getByRole('menuitem', { name: 'Copy session ID' }).click()
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), a.id)
  ok('session ID copied')
  await open('Budget notes')
  await w.getByRole('menuitem', { name: 'Move' }).hover()
  await w.getByRole('menuitem', { name: 'Checkout' }).click()
  await w.waitForFunction(async ([id, projectId]) => (await window.relay.call('sessionDetail', id)).session?.projectId === projectId, [a.id, proj.id] as const)
  ok('Move persists the selected project')
  await open('Old draft')
  await w.getByRole('menuitem', { name: 'Open in' }).hover()
  const [chatWindow] = await Promise.all([
    app.waitForEvent('window'),
    w.getByRole('menuitem', { name: 'New window' }).click(),
  ])
  await chatWindow.getByRole('region', { name: 'Chat messages' }).getByText('Text from the old draft').waitFor()
  assert.equal(new URL(chatWindow.url()).hash, `#chat=${draft.id}`)
  await w.getByRole('region', { name: 'Chat messages' }).getByText('hello', { exact: true }).waitFor()
  await chatWindow.close()
  ok('New window opens the selected chat without changing the original window')
  await open('Old draft')
  await w.keyboard.press('f')
  await w.locator('.si', { hasText: 'Fork of Old draft' }).first().waitFor()
  ok('F forks the chat')
  await open('Old draft')
  await w.keyboard.press('r')
  await w.getByLabel('Rename chat').fill('Renamed draft')
  await w.getByLabel('Rename chat').press('Enter')
  await row('Renamed draft').waitFor()
  ok('R renames')
  await open('Renamed draft')
  w.once('dialog', (d) => void d.accept())
  await w.keyboard.press('Backspace')
  await row('Renamed draft').waitFor({ state: 'detached' })
  ok('Delete asks, then removes')
  assert.deepEqual(pageErrors, [])
  console.log('chat menu passed', shots)
} catch (e) {
  await w.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  console.error('FAIL', (e as Error).message.split('\n')[0])
  process.exitCode = 1
} finally {
  await app.close()
}
