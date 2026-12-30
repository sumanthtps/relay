/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

// Waiting for a limit, a finish line, rewinding, and pasting several copied files.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-keepgoing-shots')
mkdirSync(shots, { recursive: true })
const data = realpathSync(mkdtempSync(join(tmpdir(), 'relay-keep-')))
const work = join(data, 'shop')
mkdirSync(work)
execFileSync('git', ['init', '-q', work])
writeFileSync(join(work, 'total.ts'), 'export const total = 1\n')
writeFileSync(join(work, 'notes.md'), 'Keep me\n')
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet', failover: false })
const make = (title: string) => {
  const s = db.createSession({ title, projectId: null, engine: 'claude', model: 'sonnet', mode: 'off', effort: 'medium' } as never)
  db.updateSession(s.id, { permMode: 'full' })
  db.kvSet(`cwd:session:${s.id}`, work)
  return s
}
const held = make('Night plan')
make('Fix the total')
make('Finish line')
make('Paste files')
const project = db.addProject(work)
const main = db.createSession({ title: 'Shop', projectId: project.id, engine: 'claude', model: 'sonnet', mode: 'off', effort: 'medium' } as never)
db.updateSession(main.id, { permMode: 'full' })
db.close()
const board = `thunder-keep-${process.pid}`
const start = () => electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '-r', './test/e2e/helpers/no-ollama.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), RELAY_PASTEBOARD: board, FAKE_ROUND_MS: '1500', HOME: data } })
let app = await start()
let win: Page = await app.firstWindow()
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
try {
  await ready()
  await open('Fix the total')
  await say('Make the total right EDIT_FILE total.ts=two')
  await win.locator('.assistant-reply').first().waitFor()
  await idle()
  await say('Now add tax EDIT_FILE total.ts=three EDIT_FILE tax.ts=new')
  await win.locator('.assistant-reply').nth(1).waitFor()
  await idle()
  await win.locator('.user-bubble-wrap').nth(1).hover()
  await win.getByRole('button', { name: 'Rewind to here' }).nth(1).click()
  const dialog = win.getByRole('dialog', { name: 'Rewind' })
  await dialog.locator('.rewind-files li').first().waitFor()
  check((await dialog.locator('.rewind-files li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join('|') === '− tax.ts −1|~ total.ts +1 −1', 'the dialog lists what changes')
  check(await dialog.getByText('Secrets such as .env').isVisible() || await dialog.getByText('Can’t be restored').isVisible(), 'and says what cannot be restored')
  await shot('rewind')
  await win.evaluate(() => window.relay.call('saveSettings', { theme: 'light' }))
  await dialog.getByText('Can’t be restored').click()
  await win.waitForTimeout(400)
  await shot('rewind-light')
  await win.evaluate(() => window.relay.call('saveSettings', { theme: 'dark' }))
  await dialog.getByRole('button', { name: 'Rewind', exact: true }).click()
  await win.getByText('Rewound 2 files and the chat').waitFor()
  check(readFileSync(join(work, 'total.ts'), 'utf8') === 'two\n' && !existsSync(join(work, 'tax.ts')), 'files go back')
  check(await win.locator('#composer').inputValue() === 'Now add tax EDIT_FILE total.ts=three EDIT_FILE tax.ts=new', 'the message returns to the box')
  check(await win.locator('.user-bubble-wrap').count() === 1, 'the chat goes back')
  await shot('rewound')
  await win.getByRole('button', { name: 'Undo', exact: true }).click()
  await win.locator('.user-bubble-wrap').nth(1).waitFor()
  check(readFileSync(join(work, 'total.ts'), 'utf8') === 'three\n' && existsSync(join(work, 'tax.ts')), 'undo brings everything forward again')
  check(await win.locator('#composer').inputValue() === '', 'and clears the box')

  await open('Finish line')
  await win.getByRole('button', { name: 'Add images' }).click()
  await win.getByRole('menuitem', { name: 'Work until it’s done' }).click()
  await win.getByLabel('Done when').fill('All tests pass')
  await win.getByLabel('Check with a command').fill('sleep 1; test -f passed')
  await win.waitForTimeout(400)
  await shot('goal-set')
  await win.getByRole('button', { name: 'Set', exact: true }).click()
  await say('SLOW_600 Fix the failing tests')
  const card = win.locator('.keep.goal')
  await card.getByText(/^Round 2/).waitFor()
  await shot('goal-working')
  await card.getByRole('button', { name: 'Pause' }).click()
  await card.getByText(/^Pause/).waitFor()
  await shot('goal-paused')
  writeFileSync(join(work, 'passed'), '')
  await win.waitForTimeout(1500)
  await card.getByRole('button', { name: 'Continue' }).click()
  await card.getByText(/^Done in/).waitFor()
  check(await win.locator('.user-bubble-wrap').count() === 1, 'it works on by itself, and stops when the check passes')
  check(!(await win.locator('body').innerText()).includes('<goal>'), 'its notes to Thunder stay hidden')
  await shot('goal-done')
  await card.getByRole('button', { name: 'Close' }).click()
  await card.waitFor({ state: 'detached' })

  await open('Paste files')
  for (const n of ['a.pdf', 'b c.csv']) writeFileSync(join(work, n), 'x')
  mkdirSync(join(work, 'folder'))
  const paths = ['a.pdf', 'b c.csv', 'folder'].map((n) => join(work, n))
  execFileSync('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); const b = $.NSPasteboard.pasteboardWithName('${board}'); b.clearContents; b.writeObjects($(${JSON.stringify(paths)}.map((p) => $.NSURL.fileURLWithPath(p))))`])
  await win.locator('#composer').evaluate((el) => {
    const d = new DataTransfer()
    d.setData('text/plain', 'a.pdf\rb c.csv\rfolder')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
  })
  await win.locator('.attachments').waitFor()
  await win.waitForTimeout(300)
  check(await win.locator('.attachments > *').count() === 3, 'all three copied files are attached')
  await shot('paste')

  await open('Night plan')
  await say('LIMIT Compare the night plans')
  await win.getByText(/Carries on at/).waitFor()
  await say('Then make a table')
  await win.getByRole('list', { name: 'Sends next' }).waitFor()
  await win.waitForTimeout(400)
  await shot('waiting')
  check(await win.locator('.user-bubble-wrap').count() === 1, 'later messages wait their turn')
  await app.close()
  const later = new RelayDb(join(data, 'relay.db'))
  const waits = later.kvGet<Record<string, { until: number; text: string }>>('waits')!
  waits[held.id] = { ...waits[held.id]!, until: Date.now() - 60_000, text: 'Compare the night plans' }
  const guessed = later.listSessions().find((x) => x.title === 'Finish line')!
  waits[guessed.id] = { ...waits[held.id]!, sessionId: guessed.id, messageId: undefined, about: true, text: 'Write the summary' } as never
  later.kvSet('waits', waits)
  later.close()
  app = await start()
  win = await app.firstWindow()
  await ready()
  await open('Night plan')
  await win.locator('.user-bubble-wrap').nth(1).waitFor({ timeout: 45_000 })
  await win.locator('.assistant-reply').last().waitFor()
  check(await win.getByText(/Carries on at/).count() === 0 && await win.locator('.user-bubble-wrap').count() === 2, 'after the reset it carries on, then sends what was lined up')
  await win.waitForTimeout(500)
  await shot('carried-on')
  await open('Finish line')
  await win.getByText('The limit may have reset').waitFor()
  await shot('guessed')
  await win.getByRole('button', { name: 'Go now' }).click()
  await win.getByText('The limit may have reset').waitFor({ state: 'detached' })
  await win.locator('.assistant-reply').last().getByText(/limit stopped you partway/).waitFor()
  check(true, 'when the reset time was a guess, it waits for a click')
  check(!errors.length, `no page errors ${errors.join(' ')}`)
} catch (e) {
  await shot('failed').catch(() => undefined)
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
}
