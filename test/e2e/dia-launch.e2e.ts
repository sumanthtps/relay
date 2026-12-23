import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'dia-launch-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({
  onboarded: true,
  claudePathOverride: resolve('test/fakes/fake-claude.mjs'),
  codexPathOverride: resolve('test/fakes/fake-codex.mjs')
})
db.close()
const app = await electron.launch({
  ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['.'] }),
  env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') }
})
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(10000)
  await w.evaluate(() => localStorage.setItem('dia:wake', 'off'))
  await w.getByRole('button', { name: 'Dia', exact: true }).click()
  const input = w.getByRole('textbox', { name: 'Ask Dia' })
  await input.waitFor()
  assert(await input.evaluate((el) => el === document.activeElement), 'Dia opens ready to type')
  await w.keyboard.type('Open Calculator')
  await input.press('Enter')
  await w.getByText('Opened Calculator', { exact: true }).waitFor()
  assert.equal(await w.getByRole('button', { name: 'Stop sharing' }).count(), 0)
  console.log('Calculator launch succeeded without sharing')
  const title = 'Dia form ' + Date.now()
  await app.evaluate(async ({ BrowserWindow }, title) => {
    const t = new BrowserWindow({ width: 520, height: 400, show: true, webPreferences: { sandbox: true } })
    await t.loadURL('data:text/html,' + encodeURIComponent('<title>' + title + '</title><input placeholder="Name"><button>Test</button>'))
  }, title)
  await w.bringToFront()
  await w.getByRole('button', { name: 'Options' }).first().click()
  await w.getByLabel('Share', {exact:true}).selectOption('window')
  await w.getByRole('radio', { name: title }).click()
  await w.getByRole('button', { name: 'Share', exact: true }).click()
  await w.getByRole('button', { name: 'Stop sharing' }).first().waitFor()
  console.log('Shared test window and checked owner. Accessibility:', await w.evaluate(() => window.relay.call('diaAccessibility')))
  // Simulate the provider and native actions only inside our generated form.
  // Exercise permission failure, retry and real captured frames between the actions.
  await app.evaluate(({ ipcMain, BrowserWindow }, title) => {
    const target = BrowserWindow.getAllWindows().find((x) => x.getTitle() === title)!
    let denied = true
    let action = 0
    for (const name of ['diaAccessibility', 'diaSuggest', 'diaApply']) ipcMain.removeHandler('relay:' + name)
    ipcMain.handle('relay:diaAccessibility', () => {
      const value = !denied
      denied = false
      return { ok: true, value }
    })
    ipcMain.handle('relay:diaSuggest', () => ({
      ok: true,
      value: {
        kind: ['click', 'type', 'done'][action],
        x: 0.2,
        y: 0.1,
        value: 'Sample',
        explanation: ['Focus', 'Fill', 'Form complete'][action],
        ...(action < 2 ? {review:{id:'test-' + action,expires:Date.now() + 30_000}} : {})
      }
    }))
    ipcMain.handle('relay:diaApply', async (_event, id) => {
      if (id !== 'test-' + action) return {ok:false,error:'Invalid test review'}
      if (action === 0) await target.webContents.executeJavaScript("document.querySelector('input').focus()")
      else await target.webContents.executeJavaScript("document.querySelector('input:focus').value='Sample'")
      action++
      return { ok: true, value: true }
    })
  }, title)
  await w.getByRole('button', { name: 'Options', exact: true }).click()
  await w.getByLabel('Screen help', { exact: true }).selectOption('review')
  await w.getByRole('button', { name: 'Options', exact: true }).click()
  await input.fill('Fill in this form')
  await input.press('Enter')
  await w.getByRole('button', { name: 'Retry', exact: true }).click()
  const apply = w.getByRole('button', { name: 'Apply this action', exact: true })
  await apply.waitFor()
  assert.equal(await app.evaluate(({ BrowserWindow }, title) =>
    BrowserWindow.getAllWindows().find((x) => x.getTitle() === title)!
      .webContents.executeJavaScript("document.querySelector('input') === document.activeElement"), title), false)
  await apply.click()
  await apply.click()
  await w.getByText('Form complete', { exact: true }).waitFor()
  assert.equal(
    await app.evaluate(
      ({ BrowserWindow }, title) =>
        BrowserWindow.getAllWindows()
          .find((x) => x.getTitle() === title)!
          .webContents.executeJavaScript("document.querySelector('input').value"),
      title
    ),
    'Sample'
  )
  console.log('Simulated control test passed')
  assert.equal(await w.getByRole('button', { name: 'Stop sharing' }).count(), 0)
} finally {
  await app.close()
}
