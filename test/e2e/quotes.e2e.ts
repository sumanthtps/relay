/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

// Several quotes with their own questions, steps that fold, and every side panel dragged by its edge.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-quotes-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-quotes-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet' })
const s = db.createSession({ title: 'Electricity plans', projectId: null, engine: 'claude', model: 'sonnet', mode: 'off', effort: 'medium' } as never)
db.addMessage({ sessionId: s.id, role: 'user', content: 'Which electricity plan suits us?', meta: null })
db.addMessage({ sessionId: s.id, role: 'assistant', content: 'The night plan could save about ₹3,000 a year.\n\nIt charges ₹4 a unit from 23:00 to 06:00.\n\nThe flat plan would cost about ₹2,800 more than today.', meta: { engine: 'claude', model: 'sonnet', path: 'direct' } })
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data } })
const win = await app.firstWindow()
win.setDefaultTimeout(9000)
const errors: string[] = []
win.on('pageerror', (e) => errors.push(e.message))
await win.setViewportSize({ width: 1440, height: 880 })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const shot = (n: string) => win.screenshot({ path: join(shots, `${n}.png`) })
const quote = async (words: string) => {
  const box = (await win.locator('.assistant-reply p', { hasText: words }).first().boundingBox())!
  await win.mouse.move(box.x + 1, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + 330, box.y + box.height / 2, { steps: 5 })
  await win.mouse.up()
  await win.locator('.selpop').getByRole('button', { name: 'Reply' }).click()
}
try {
  await win.getByText('Max + Plus').first().waitFor()
  await win.getByRole('button', { name: /^Electricity plans/ }).first().click()
  await quote('The night plan')
  check(await win.getByLabel(/^Question about quote/).count() === 0, 'one quote uses the message box')
  await quote('It charges')
  await win.getByRole('button', { name: 'Reply', exact: true }).first().click({ force: true })
  check(await win.locator('.quotes:not(.sent) li').count() === 3, 'three quotes, one from my own message')
  await win.getByLabel('Question about quote 1').fill('Does that count the water heater?')
  await win.getByLabel('Question about quote 1').press('Enter')
  await win.keyboard.type('Every night, or weekdays only?')
  check(await win.getByLabel('Question about quote 2').inputValue() === 'Every night, or weekdays only?', 'typing stays in its own question')
  await win.getByRole('button', { name: 'Remove quote' }).last().click()
  await shot('01-questions')
  await win.locator('#composer').click()
  await win.locator('#composer').press('Enter')
  await win.locator('.quotes.sent').waitFor()
  await win.waitForTimeout(1200)
  check(await win.locator('.quotes.sent li').count() === 2 && await win.locator('.quotes.sent').getByText('Every night, or weekdays only?').count() === 1, 'both questions show on the sent message')
  check(await win.locator('.quotes:not(.sent)').count() === 0, 'and the box is empty again')
  await shot('02-sent')
  await win.locator('.quotes.sent').getByRole('button').nth(1).click()
  check(await win.locator('.assistant-reply .quoted').getByText('It charges').count() === 1, 'a quote leads back to its place')

  await win.locator('#composer').fill('ACTIVITY_TEST HOLD_3000 Check the dashboard')
  await win.locator('#composer').press('Enter')
  const steps = win.locator('.activity-log .steps-toggle').last()
  await win.locator('.activity-log .timeline').last().waitFor()
  await steps.click()
  await steps.click()
  check(await steps.getAttribute('aria-expanded') === 'true', 'steps are open while it works, and opened by hand')
  await win.waitForFunction(() => !document.querySelector('[aria-label="Stop"]'), undefined, { timeout: 15000 })
  await win.waitForTimeout(300)
  check(await steps.getAttribute('aria-expanded') === 'false', 'they fold when the answer arrives')
  await steps.click()
  check(await steps.getAttribute('aria-expanded') === 'true', 'and open again on a press')
  await steps.click()

  const drag = async (name: string, dx: number) => {
    const bar = win.getByRole('separator', { name })
    const width = async () => Number(await bar.getAttribute('aria-valuenow'))
    const from = await width()
    const b = (await bar.boundingBox())!
    await win.mouse.move(b.x + b.width / 2, 400)
    await win.mouse.down()
    await win.mouse.move(b.x + b.width / 2 + dx, 420, { steps: 6 })
    await win.mouse.up()
    return Math.round(await width() - from)
  }
  check(Math.abs(await drag('Resize sidebar', 120) - 120) < 4, 'the left panel drags wider')
  check(Math.abs(await drag('Resize sidebar', -100) + 100) < 4, 'and narrower')
  check(await drag('Resize right panel', -60) > 40, 'the right panel drags wider')
  await shot('03-dragged')
  await win.getByRole('button', { name: 'Files', exact: true }).click()
  check(Math.abs(await drag('Resize files', -80) - 80) < 4, 'files drag')
  await win.getByRole('button', { name: 'Open browser' }).click()
  await win.getByRole('separator', { name: 'Resize browser' }).waitFor()
  check(Math.abs(await drag('Resize browser', 90) + 90) < 4, 'the browser drags')
  const row = win.locator('.composer-card .ctl-row')
  check((await row.boundingBox())!.height < 40, 'the message box keeps one row beside the browser')
  check(await win.locator('.resizer.on').count() === 0, 'no edge stays lit')
  await shot('04-browser')
  await win.getByRole('button', { name: 'Close browser' }).click()
  await quote('The flat plan')
  await win.locator('#composer').fill('How sure is that?')
  await win.getByRole('button', { name: 'Ask in the background' }).click()
  await win.locator('.quotes:not(.sent)').waitFor({ state: 'detached' })
  await win.waitForTimeout(1500)
} catch (e) { check(false, (e as Error).message); await shot('99-failed') }
check(!errors.length, `no page errors ${errors.join(' | ')}`)
await app.close()
const after = new RelayDb(join(data, 'relay.db'))
const side = after.listSessions({ parentId: s.id })[0]
check(!!side && after.listMessages(side.id).some((m) => String((m.meta as { quote?: string })?.quote).startsWith('The flat plan would cost')), 'a background question keeps its quote')
after.close()
