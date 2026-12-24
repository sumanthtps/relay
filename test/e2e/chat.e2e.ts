/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-chat-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-chat-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: process.env.THEME === 'light' ? 'light' : 'dark', defaultModel: 'sonnet' })
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data }
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const win = await app.firstWindow()
const errors: string[] = []
win.on('pageerror', (e) => errors.push(e.message))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.setViewportSize({ width: 1360, height: 860 })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const shot = (n: string) => win.screenshot({ path: join(shots, `${n}.png`) })
const sees = (l: ReturnType<typeof win.locator>, m: string, ms = 8000) => l.first().waitFor({ timeout: ms }).then(() => check(true, m), () => check(false, m))
try {
  await win.getByText('Max + Plus').first().waitFor()
  await win.getByRole('button', { name: /^New/ }).first().click()
  await homeMode(win, 'off')
  const box = win.locator('#composer')
  await box.waitFor()
  await shot('01-start')
  await box.fill('ACTIVITY_TEST SLOW_3000 Check the dashboard')
  await box.press('Enter')
  await win.getByRole('button', { name: 'Stop' }).waitFor()
  await box.fill('Also look at the date filter')
  await sees(win.getByRole('button', { name: 'After' }), 'After button shows while it works')
  await box.press('Alt+Enter')
  await sees(win.locator('.queue li'), 'message is lined up')
  await box.fill('Use last month')
  await shot('02-working')
  await box.press('Enter')
  await sees(win.locator('.user-bubble-wrap', { hasText: 'Use last month' }), 'message goes in now')
  await sees(win.getByTitle('7 steps'), 'steps fold to one line, all 7 counted')
  await win.waitForFunction(() => !document.querySelector('.queue') && document.querySelectorAll('.user-bubble-wrap').length === 3 && !document.querySelector('.assistant-reply.working'))
  check(true, 'lined-up message went by itself')
  check(await win.locator('.answer-header').count() === 1, 'model named once')
  await shot('03-done')

  await win.locator('.msg', { hasText: 'Also look at the date filter' }).first().hover()
  await win.getByRole('button', { name: 'Edit message' }).last().click()
  await win.getByLabel('Edit message').last().fill('Look at the date filter and the export')
  await shot('04-edit')
  await win.getByRole('button', { name: 'Send again' }).click()
  await sees(win.getByText('2 of 2'), 'edit keeps the old version')
  await win.waitForFunction(() => !document.querySelector('.assistant-reply.working'))
  await win.getByRole('button', { name: 'Earlier version' }).click()
  await sees(win.locator('.user-bubble-wrap', { hasText: 'Also look at the date filter' }), 'old version comes back')

  await win.getByRole('button', { name: 'Second opinion' }).last().click()
  await sees(win.getByText('Codex agrees'), 'second opinion shows')
  await shot('05-second')
  await win.keyboard.press('Meta+e')
  await sees(win.locator('.folded li'), 'folds to questions')
  await shot('06-fold')
  await win.locator('.folded button').first().click()
  await sees(win.locator('.assistant-reply'), 'opens again')

  await win.getByTitle(/Chat model/).first().click()
  await win.getByRole('menuitemradio', { name: /Luna/ }).click()
  await sees(win.locator('.handover'), 'brief shows for the new model')
  await win.locator('.handover-open').click()
  await shot('07-brief')
  await box.fill('RUN_CMD[rm old-report.csv] tidy up')
  await win.getByTitle(/Chat model/).first().click()
  await win.getByRole('menuitemradio', { name: /Haiku/ }).click()
  await box.press('Enter')
  await sees(win.locator('.asks .countdown'), 'dangerous step counts down on the box')
  await shot('08-countdown')
  await win.getByRole('button', { name: 'Deny' }).click()
  await sees(win.getByText('ran=deny'), 'no stops it')
  await win.locator('.asks').waitFor({ state: 'detached' })
  const wide = await win.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  check(wide <= 0, 'nothing runs off the side')
} catch (e) {
  check(false, (e as Error).message.split('\n')[0]!)
  await shot('99-failed').catch(() => {})
}
check(!errors.length, `no page errors ${errors.slice(0, 3).join(' | ')}`)
await app.close()
