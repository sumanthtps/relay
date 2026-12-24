/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

// How full a chat is, the terminal beside it, sending a window to it, and before and after pictures.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-tools-shots')
mkdirSync(shots, { recursive: true })
const data = realpathSync(mkdtempSync(join(tmpdir(), 'relay-tools-')))
const work = join(data, 'shop')
mkdirSync(work)
execFileSync('git', ['init', '-q', work])
writeFileSync(join(work, 'total.ts'), 'export const total = 1\n')
writeFileSync(join(work, 'notes.md'), 'Keep me\n')
writeFileSync(join(data, '.zshrc'), "PS1='shop %% '\n")
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet', failover: false })
const make = (title: string) => {
  const s = db.createSession({ title, projectId: null, engine: 'claude', model: 'sonnet', mode: 'off', effort: 'medium' } as never)
  db.updateSession(s.id, { permMode: 'full' })
  db.kvSet(`cwd:session:${s.id}`, work)
  return s
}
make('Receipt work')
db.close()
const board = `thunder-tools-${process.pid}`
const start = () => electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '-r', './test/e2e/helpers/no-ollama.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), RELAY_PASTEBOARD: board, RELAY_FRONT_WINDOW: resolve('build/icon.png'), FAKE_ROUND_MS: '1500', HOME: data } })
const app = await start()
const win: Page = await app.firstWindow()
const errors: string[] = []
const ready = async () => {
  win.setDefaultTimeout(9000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.setViewportSize({ width: 1440, height: 880 })
  await win.getByText('Max + Plus').first().waitFor()
}
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const shot = (n: string) => win.screenshot({ path: join(shots, `${n}.png`) })
const open = async (name: string) => { await win.getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await win.locator('#composer').waitFor() }
const idle = async () => { await win.waitForTimeout(250); await win.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached' }) }
const say = async (text: string) => { await win.locator('#composer').fill(text); await win.keyboard.press('Enter') }
const theme = async (t: string) => { await win.evaluate((v) => window.relay.call('saveSettings', { theme: v as never }), t); await win.waitForTimeout(350) }
try {
  await ready()
  await open('Receipt work')
  check(await win.locator('.up-trigger.fill').count() === 0, 'an empty chat shows no meter')
  await say('FULL_41 Build the receipt page')
  await win.locator('.up-trigger.fill').waitFor()
  await idle()
  check(await win.getByRole('button', { name: 'Chat 41% full' }).isVisible(), 'the meter shows how full the chat is')
  await say('FULL_78 Now add tax and round to cents')
  await win.getByRole('button', { name: 'Chat 78% full' }).waitFor()
  await idle()
  await win.getByRole('button', { name: 'Chat 78% full' }).click()
  await win.getByRole('dialog', { name: 'How full this chat is' }).waitFor()
  await win.waitForTimeout(300)
  await shot('full')
  await theme('light')
  await shot('full-light')
  await theme('dark')
  await win.getByRole('button', { name: 'Shorten chat' }).click()
  await win.getByText('gets this brief next').waitFor()
  await win.getByText('gets this brief next').click()
  check((await win.getByLabel('Brief', { exact: true }).inputValue()).includes('Money is stored in cents'), 'the brief can be read and changed')
  await win.waitForTimeout(300)
  await shot('shortened')
  await win.locator('.handover').getByRole('button', { name: 'Undo' }).click()
  await win.getByRole('button', { name: 'Chat 78% full' }).waitFor()
  check(await win.getByText('gets this brief next').count() === 0, 'undo goes back to the full chat')
  await win.getByRole('button', { name: 'Chat 78% full' }).click()
  await win.getByRole('button', { name: 'Shorten chat' }).click()
  await win.getByText('gets this brief next').waitFor()
  await say('FULL_6 Carry on')
  await win.getByRole('button', { name: 'Chat 6% full' }).waitFor()
  check(await win.getByText('gets this brief next').count() === 0, 'the next message starts fresh from it')

  await win.getByRole('button', { name: 'Terminal', exact: true }).click()
  const pane = win.locator('.term-pane')
  await pane.locator('.xterm-rows').getByText('shop %').first().waitFor()
  await win.keyboard.type('ls; echo http://localhost:4173/receipt')
  await win.keyboard.press('Enter')
  await pane.locator('.xterm-rows').getByText('total.ts').first().waitFor()
  check(true, 'the terminal opens in the chat folder and runs what is typed')
  await win.waitForTimeout(400)
  await shot('terminal')
  await theme('light')
  await shot('terminal-light')
  await theme('dark')
  const row = (await pane.locator('.xterm-rows > div').filter({ hasText: 'total.ts' }).first().boundingBox())!
  await win.mouse.move(row.x + 2, row.y + row.height / 2)
  await win.mouse.dblclick(row.x + 12, row.y + row.height / 2)
  await win.getByRole('button', { name: 'Add to message' }).click()
  check(/^```\n\S+\n```/.test(await win.locator('#composer').inputValue()), 'picked text goes into the message')
  await win.locator('#composer').fill('')
  await pane.locator('.xterm').click()
  await win.keyboard.type('sleep 20')
  await win.keyboard.press('Enter')
  await pane.locator('.term-tabs .dot').waitFor()
  await win.getByRole('button', { name: 'Hide terminal' }).click()
  await win.getByRole('button', { name: 'Terminal', exact: true }).click()
  await pane.locator('.xterm-rows').getByText('sleep 20').first().waitFor()
  check(await pane.locator('.term-tabs .dot').isVisible(), 'it keeps running while hidden')
  await pane.getByRole('button', { name: 'New terminal' }).click()
  check(await pane.getByRole('tab').count() === 2, 'a chat can have several')
  await pane.getByRole('tab').first().click()
  await pane.getByRole('button', { name: 'Close terminal 1' }).click()
  check(await pane.getByRole('tab').count() === 2, 'closing a busy one asks for a second press')
  await pane.getByRole('button', { name: 'Close terminal 1' }).click()
  await win.waitForFunction(() => document.querySelectorAll('.term-pane [role=tab]').length === 1)
  await win.waitForTimeout(500)
  await win.keyboard.type('exit')
  await win.keyboard.press('Enter')
  await pane.waitFor({ state: 'detached' })
  check(true, 'exit closes the last one and the panel')

  const press = () => app.evaluate(() => (global as never as { shortcuts: Record<string, () => void> }).shortcuts['Control+Alt+W']?.())
  await press()
  await win.locator('.attach img[alt^="Notes window"]').waitFor()
  check(true, 'the shortcut puts the front window in the open chat')
  await shot('window')
  await say('What is this?')
  await win.locator('.sent-img').last().waitFor()
  await idle()
  check(true, 'and it is sent with the message')
  await win.getByRole('button', { name: 'Add images' }).click()
  await win.waitForTimeout(250)
  await shot('window-menu')
  await win.getByRole('menuitem', { name: 'The window behind this' }).click()
  await win.locator('.attach img[alt^="Notes window"]').waitFor()
  check(true, 'the plus menu does the same')
  await win.locator('.attach-x').click()
  await win.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await press()
  await win.locator('.attach img[alt^="Notes window"]').waitFor()
  check(true, 'from another page it starts a new message')
  await win.evaluate(() => window.relay.call('saveSettings', { windowKey: false }))
  check(!(await app.evaluate(() => Object.keys((global as never as { shortcuts: object }).shortcuts))).includes('Control+Alt+W'), 'it can be turned off')
  check(!errors.length, `no page errors ${errors.join(' ')}`)
} catch (e) {
  await shot('failed').catch(() => undefined)
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
}
