import { _electron as electron } from 'playwright'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

// Quit while a note is up, a background task is listed and Dia is mid-task. Nothing may touch the closed database.
const home = mkdtempSync(join(tmpdir(), 'dia-quit-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const log = join(home, 'uncaught.txt')
await app.evaluate((_, log) => {
  const { appendFileSync } = process.getBuiltinModule('node:fs')
  process.on('uncaughtException', (e) => appendFileSync(log, e.stack + '\n'))
  process.on('unhandledRejection', (e) => appendFileSync(log, String((e as Error)?.stack ?? e) + '\n'))
}, log)
const main = await app.firstWindow()
await main.waitForLoadState()
const opened = app.waitForEvent('window')
await main.evaluate(() => (window as any).relay.call('diaLightOpen'))
const light = await opened
await light.locator('#say').waitFor()
await main.evaluate(() => (window as any).relay.call('diaLightAsk', 'In the background, write two lines on tides'))
await main.evaluate(() => (window as any).relay.call('diaLightNotes', 1))
await light.locator('#drops button').waitFor({ state: 'attached' })
const child = app.process()
const gone = new Promise<void>((done) => child.once('exit', () => done()))
void app.evaluate(({ app }) => app.quit()).catch(() => undefined)
const quit = await Promise.race([gone.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 12000))])
if (!quit) child.kill()
assert.equal(existsSync(log) ? readFileSync(log, 'utf8') : '', '')
assert(quit, 'Thunder quits')
console.log('Quitting with a note, a background task and Dia open is clean')
process.exit(0)
