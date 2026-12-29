// Backup and restore in the real app: save, restart into the backup, go back, find a moved project folder, and restore on the first page.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const root = mkdtempSync(join(tmpdir(), 'backup-e2e-')), data = join(root, 'data'), fresh = join(root, 'fresh'), folder = join(root, 'Copies')
const shots = process.env.SHOTS || join(root, 'shots')
for (const d of [data, fresh, folder, shots, join(root, '.claude'), join(root, '.codex'), join(root, 'shop')]) mkdirSync(d, { recursive: true })
const fakes = { claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') }
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', ...fakes })
const project = db.addProject(join(root, 'shop'), 'shop')
const s = db.createSession({ projectId: project.id, title: 'Price list', engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as never)
db.addMessage({ sessionId: s.id, role: 'user', content: 'What does it cost?', meta: null })
db.close()
const errors: string[] = []
let app!: ElectronApplication, w!: Page
const open = async (dir: string) => {
  app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: root, RELAY_DATA_DIR: dir, RELAY_USER_DATA: join(dir, 'ud') } as Record<string, string> })
  await app.evaluate(({ app: a }) => { a.relaunch = () => {} })
  w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(String(e)))
  w.setDefaultTimeout(9000)
  await w.setViewportSize({ width: 1320, height: 880 })
}
const pick = (path: string) => app.evaluate(({ dialog }, p) => {
  dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as never
  dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as never
}, path)
const set = () => w.getByRole('dialog', { name: 'Settings', exact: true })
const row = (name: string | RegExp) => set().getByRole('group', { name, exact: true }).first()
const settings = async () => {
  await w.getByRole('button', { name: /^New chat/ }).first().waitFor()
  await w.keyboard.press('Meta+,')
  await set().locator('.st-nav').getByRole('button', { name: 'This Mac', exact: true }).click()
}
const closed = () => new Promise<void>((r) => { app.once('close', () => r()) })
const file = join(root, 'mine.thunderbackup')
try {
  await open(data)
  await settings()
  await pick(file)
  await row('Save a backup').getByRole('button', { name: 'Save' }).click()
  await w.getByText('Saved 1 chat and 1 project.').waitFor()
  assert(existsSync(file))
  await pick(folder)
  await row('Back up by itself').getByRole('button', { name: 'Every day' }).click()
  await row('Back up by itself').getByText(/Last one .*Keeps the last five/).waitFor()
  assert.equal(readdirSync(folder).length, 1)
  await row('Back up by itself').scrollIntoViewIfNeeded()
  await w.waitForTimeout(400); await w.screenshot({ path: join(shots, 'backup.png') })
  await w.evaluate((id) => window.relay.call('updateSession', id, { title: 'Changed later' }), s.id)
  await pick(file)
  await set().getByRole('button', { name: 'Choose a backup' }).click()
  await set().getByText('It has 1 chat and 1 project.').waitFor()
  await w.waitForTimeout(300); await w.screenshot({ path: join(shots, 'restore.png') })
  let gone = closed()
  await set().getByRole('button', { name: 'Restore', exact: true }).click()
  await gone

  renameSync(join(root, 'shop'), join(root, 'shop-moved'))
  await open(data)
  await settings()
  await w.getByText('Price list').first().waitFor({ state: 'attached' })
  assert.equal(await w.getByText('Changed later').count(), 0)
  await pick(join(root, 'shop-moved'))
  await row('Find the folder for shop').getByRole('button', { name: 'Choose folder' }).click()
  await row('Find the folder for shop').waitFor({ state: 'detached' })
  await set().getByRole('button', { name: 'Go back', exact: true }).click()
  gone = closed()
  await set().getByRole('button', { name: 'Go back', exact: true }).click()
  await gone
  await open(data)
  await w.getByText('Changed later').first().waitFor({ state: 'attached' })
  await app.close()

  await open(fresh)
  await pick(file)
  gone = closed()
  await w.getByRole('button', { name: 'Restore a backup' }).click()
  await gone
  await open(fresh)
  await w.getByText('Price list').first().waitFor({ state: 'attached' })
  assert.deepEqual(errors, [])
  console.log('backup: ok')
} finally {
  await app.close().catch(() => undefined)
  rmSync(root, { recursive: true, force: true })
}
