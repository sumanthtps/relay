import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { DiaStore } from '../../src/core/dia/store'
import { defaults } from '../../src/shared/dia'

// A to-do saved without notes once took the whole window away.
const home = mkdtempSync(join(tmpdir(), 'dia-blank-'))
const shots = process.env.SHOTS || home
mkdirSync(shots, { recursive: true })
const file = join(home, 'relay.db')
const db = new RelayDb(file)
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.kvSet('dia:settings', { ...defaults, model: 'haiku' })
new DiaStore(db).put('items', { id: 'old', title: 'Saved without notes', source: 'Manual', url: '', at: Date.now(), first: Date.now(), status: 'open' } as any)
new DiaStore(db).put('runs', { id: 'today', job: 'morning', status: 'done', at: Date.now() - 1000, ended: Date.now(), text: 'A quiet day.', data: { glance: 'A quiet day.' } } as any)
db.close()

const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '-r', resolve('test/e2e/helpers/no-ollama.cjs'), '.'], env: { ...process.env, FAKE_DIA: '1', HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } as any })
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(8000)
  const errors: string[] = []
  w.on('pageerror', (e) => errors.push(e.message))
  await w.locator('.sb').waitFor()
  await w.keyboard.press('Meta+2')
  const box = w.locator('.day input[type="text"], .day input:not([type]), .day textarea').last()
  await box.waitFor()
  // In the evening the page shows a count instead of the list.
  await w.getByText(/^(Saved without notes|1 to-do)$/).filter({ visible: true }).first().waitFor()
  await w.waitForTimeout(300)
  assert.equal(await w.locator('.sb').count(), 1, 'the window is still there')
  // One added here must be whole when it is saved, and still open the page afterwards.
  await box.fill('Gmail')
  await box.press('Enter')
  const saved = async () => (await w.evaluate(() => (window as any).relay.call('diaState'))).items.find((i: any) => i.title === 'Gmail')
  for (let i = 0; i < 40 && !(await saved()); i++) await w.waitForTimeout(150)
  const raw = new RelayDb(file)
  const body = JSON.parse(String((raw.db.prepare("SELECT body FROM dia_items WHERE json_extract(body,'$.title')='Gmail'").get() as any).body))
  raw.close()
  assert.equal(body.detail, '')
  await w.locator('.sb .nav, .sb nav button').first().click()
  await w.keyboard.press('Meta+2')
  await box.waitFor()
  assert.deepEqual(errors, [])

  // Data nobody planned for. The page says so, and the rest of the window keeps working.
  await w.getByRole('button', { name: /^New chat/ }).first().click()
  await box.waitFor({ state: 'detached' })
  const bad = new RelayDb(file)
  new DiaStore(bad).put('items', { id: 'bad', title: { broken: true }, source: 'Manual', url: '', detail: '', at: Date.now(), first: Date.now(), status: 'open' } as any)
  bad.close()
  await w.keyboard.press('Meta+2')
  const alert = w.getByRole('alert').filter({ hasText: 'could not be shown' })
  await alert.waitFor()
  await w.waitForTimeout(500)
  await w.screenshot({ path: join(shots, 'contained.png') })
  assert.equal(await w.locator('.sb').count(), 1)
  const mend = new RelayDb(file)
  new DiaStore(mend).remove('items', 'bad')
  mend.close()
  await alert.getByRole('button', { name: 'Try again' }).click()
  await box.waitFor()
  const again = new RelayDb(file)
  new DiaStore(again).put('items', { id: 'bad', title: { broken: true }, source: 'Manual', url: '', detail: '', at: Date.now(), first: Date.now(), status: 'open' } as any)
  again.close()
  await w.getByRole('button', { name: /^New chat/ }).first().click()
  await box.waitFor({ state: 'detached' })
  await w.keyboard.press('Meta+2')
  await alert.waitFor()
  await w.getByRole('button', { name: 'Back', exact: true }).click()
  await alert.waitFor({ state: 'detached' })
  await w.keyboard.press('Meta+2')
  await alert.waitFor()
  await w.getByRole('button', { name: /^New chat/ }).first().click()
  await alert.waitFor({ state: 'detached' })
  await w.locator('textarea').first().waitFor()

  // Every way in, with the sidebar shown and hidden, on a whole page and on a broken one.
  const page = w.getByRole('button', { name: /Assistant$|^Dia Daily/ }).first()
  const bar = w.getByRole('button', { name: /sidebar/i }).first()
  const leave = async () => { await w.keyboard.press('Meta+1'); await alert.waitFor({ state: 'detached' }); await box.waitFor({ state: 'detached' }) }
  for (const broken of [true, false]) {
    if (!broken) { const db = new RelayDb(file); new DiaStore(db).remove('items', 'bad'); db.close() }
    const there = broken ? alert : box
    for (const hidden of [false, true]) {
      await leave()
      if (hidden) { await bar.click(); await w.locator('.sb').waitFor({ state: 'detached' }) } else {
        await page.click()
        await there.waitFor()
        await leave()
      }
      await w.keyboard.press('Meta+2')
      await there.waitFor()
      await w.waitForTimeout(300)
      assert.equal(await w.locator('.sb').count(), hidden ? 0 : 1)
      if (broken) assert(await alert.getByRole('button', { name: 'Try again' }).isVisible())
      // Back, a reload and the sidebar button all still work from here.
      await w.getByRole('button', { name: 'Back', exact: true }).click()
      await there.waitFor({ state: 'detached' })
      await w.keyboard.press('Meta+2')
      await there.waitFor()
      if (hidden && !broken) {
        const nav = (await w.locator('.titlenav').boundingBox())!, first = (await w.locator('.day-left').boundingBox())!
        assert(first.x >= nav.x + nav.width, 'the window buttons do not cover the date')
      }
      if (hidden) { await w.screenshot({ path: join(shots, broken ? 'broken-hidden.png' : 'hidden.png') }); await bar.click(); await w.locator('.sb').waitFor() }
      console.log('ok', broken ? 'broken page' : 'page', hidden ? 'without' : 'with', 'the sidebar')
    }
    await w.reload()
    await w.locator('.sb').waitFor()
    await w.keyboard.press('Meta+1')
    await w.keyboard.press('Meta+2')
    await there.waitFor()
  }
  console.log('dia-blank ok')
} finally { await app.close() }
