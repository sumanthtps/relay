import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'projects-new')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-pn-'))
const work = mkdtempSync(join(tmpdir(), 'pn-work-'))
const docs = mkdtempSync(join(tmpdir(), 'pn-docs-'))
writeFileSync(join(docs, 'spec.md'), '# Spec')
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true } as any)
db.addProject(work, 'Existing app')
db.close()
const env = { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud'), HOME: dataDir }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const w = await app.firstWindow()
await w.setViewportSize({ width: 1300, height: 860 })
try {
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.getByText('Existing app').first().waitFor()
  console.log('ok existing projects listed')
  const folder = mkdtempSync(join(tmpdir(), 'pn-ctx-'))
  await app.evaluate(({ ipcMain }, paths) => { ipcMain.removeHandler('relay:pickProjectContext'); ipcMain.handle('relay:pickProjectContext', () => ({ ok: true, value: paths })) }, [folder, join(docs, 'spec.md')])
  await w.getByRole('button', { name: 'New project', exact: true }).click()
  const dlg = w.getByRole('dialog', { name: 'New project' })
  await dlg.getByLabel('Name').fill('Checkout redesign')
  await dlg.getByLabel('Instructions').fill('Money is always in cents.')
  await dlg.getByRole('button', { name: 'Drop folders or files, or choose' }).click()
  await dlg.locator('.np-item').nth(1).waitFor()
  await w.screenshot({ path: join(shots, 'new-project.png') })
  await dlg.getByRole('button', { name: 'Create', exact: true }).click()
  await dlg.waitFor({ state: 'detached' })
  const st = await w.evaluate(async () => {
    const r = (window as any).relay
    const projects = await r.call('listProjects').catch(() => null)
    return { projects }
  })
  const check = await app.evaluate(() => null)
  void check
  const db2 = new RelayDb(join(dataDir, 'relay.db'))
  const p = db2.listProjects().find((x) => x.name === 'Checkout redesign')
  assert.ok(p, 'project created')
  assert.equal(p!.path, folder, 'first folder is the working folder')
  assert.equal(db2.kvGet<string>('instructions:' + p!.id), 'Money is always in cents.')
  assert.ok(db2.listPinned(p!.id).some((i) => i.path.endsWith('spec.md')), 'file added as context')
  db2.close()
  console.log('ok project created with instructions and context', st.projects ? '' : '')
  await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await w.getByText('Checkout redesign').first().waitFor()
  await w.getByRole('button', { name: 'All projects' }).or(w.locator('.river-row').first()).first().waitFor()
  const back = w.getByRole('button', { name: 'All projects' })
  if (await back.count()) await back.click()
  const names = w.locator('.river-row strong')
  const search = w.getByRole('textbox', { name: 'Search projects' })
  await search.fill('  CHECKOUT  ')
  await w.getByRole('status').getByText('1 of 2').waitFor({ state: 'attached' })
  assert.deepEqual(await names.allTextContents(), ['Checkout redesign'])
  await search.fill(work)
  assert.deepEqual(await names.allTextContents(), ['Existing app'])
  await w.getByRole('button', { name: 'Clear search' }).click()
  await w.getByRole('button', { name: 'More for Existing app' }).click()
  await w.getByRole('menuitem', { name: 'Pin' }).click()
  await w.waitForFunction(() => document.querySelector('.river-row strong')?.textContent === 'Existing app')
  assert.deepEqual(await names.allTextContents(), ['Existing app', 'Checkout redesign'])
  await w.screenshot({ path: join(shots, 'projects.png') })
  console.log('projects-new e2e passed', shots)
} catch (e) {
  await w.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  console.error('FAIL', (e as Error).message)
  process.exitCode = 1
} finally {
  await app.close()
}
