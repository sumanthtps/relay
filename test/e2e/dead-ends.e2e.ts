/// <reference lib="dom" />
// Every place that used to stop with nothing to press. Run one part, or all of them: tsx test/e2e/dead-ends.e2e.ts [windows|chats|empty|broken]
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const only = process.argv[2]
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }

function folder(o: { onboarded?: boolean; project?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'thunder-dead-ends-'))
  const db = new RelayDb(join(dir, 'relay.db'))
  db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: o.onboarded ?? true } as never)
  if (o.project) { const p = join(dir, 'demo'); mkdirSync(p); writeFileSync(join(p, 'README.md'), '# hi'); db.addProject(p, 'Demo') }
  const chat = (title: string) => db.createSession({ projectId: null, title, mode: 'off', model: 'haiku', engine: 'claude', effort: 'low' } as never)
  const ids = { kept: chat('Kept chat').id, gone: chat('Gone chat').id, old: chat('Old plans').id }
  db.updateSession(ids.old, { archived: true })
  db.close()
  return { dir, ids }
}

async function open(dir: string, more: Record<string, string> = {}): Promise<ElectronApplication> {
  const env: Record<string, string> = { ...process.env as Record<string, string>, HOME: dir, RELAY_DATA_DIR: dir, RELAY_USER_DATA: join(dir, 'ud'), ...more }
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'LINEAR_API_KEY']) delete env[k]
  return electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '-r', './test/e2e/helpers/no-ollama.cjs', '.'], env })
}
const close = (app: ElectronApplication) => Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 6000))])
const event = (app: ElectronApplication, type: string, data: unknown) => app.evaluate(({ BrowserWindow }, d) => BrowserWindow.getAllWindows()[0]!.webContents.send('relay:event', d), { type, data })
const answer = (app: ElectronApplication, name: string, reply: object) => app.evaluate(({ ipcMain }, a) => { ipcMain.removeHandler(`relay:${a.name}`); ipcMain.handle(`relay:${a.name}`, () => a.reply) }, { name, reply })
const press = (app: ElectronApplication, top: string, label: string) => app.evaluate(({ Menu }, a) => { Menu.getApplicationMenu()!.items.find((i) => i.label === a[0])!.submenu!.items.find((x) => x.label === a[1])!.click(undefined, undefined as never, undefined as never) }, [top, label])
const sees = (w: Page, text: string | RegExp, ms = 6000) => w.getByText(text).first().waitFor({ timeout: ms }).then(() => true, () => false)
const button = (w: Page, name: string | RegExp, ms = 6000) => w.getByRole('button', { name }).first().waitFor({ timeout: ms }).then(() => true, () => false)
const shot = async (w: Page, name: string) => { if (shots) await w.screenshot({ path: join(shots, `${name}.png`) }).catch(() => {}) }
const ready = async (app: ElectronApplication) => { const w = await app.firstWindow(); w.setDefaultTimeout(25000); await w.setViewportSize({ width: 1360, height: 860 }); await w.getByRole('button', { name: 'Taxila', exact: true }).first().waitFor({ timeout: 40000 }); return w }

const parts: Record<string, () => Promise<void>> = {
  async windows() {
    const { dir, ids } = folder()
    const app = await open(dir)
    try {
      const reopened = async (go: () => Promise<unknown>) => {
        await app.evaluate(async ({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.destroy() })
        const next = app.waitForEvent('window', { timeout: 8000 }).catch(() => null)
        await go().catch(() => {})
        const w = await next
        w?.setDefaultTimeout(6000)
        return w
      }
      await ready(app)
      let w = await reopened(() => press(app, 'Thunder', 'Settings…'))
      check(!!w && await w.locator('.settings-dlg').first().waitFor({ timeout: 15000 }).then(() => true, () => false), 'Settings opens a window when none is open')
      if (!w) await app.evaluate(({ app }) => { app.emit('activate') })
      w = await reopened(() => app.evaluate(({ app }, id) => { app.emit('open-url', { preventDefault() {} }, `thunder://chat/${id}`) }, ids.kept))
      check(!!w && await w.locator('#composer').waitFor({ timeout: 15000 }).then(() => sees(w!, 'Kept chat'), () => false), 'a chat link opens its chat when no window is open')
      if (!w) return
      await app.evaluate(({ app }) => { app.emit('open-url', { preventDefault() {} }, 'thunder://thread/nothere') })
      check(await sees(w, 'That thread was deleted.'), 'a link to a deleted thread says so')
      const second = app.waitForEvent('window', { timeout: 8000 })
      await press(app, 'File', 'New Window')
      const other = await second
      await other.getByRole('button', { name: 'Taxila', exact: true }).first().waitFor({ timeout: 20000 })
      await press(app, 'View', 'Search')
      await w.waitForTimeout(800)
      const open2 = await Promise.all([w, other].map((x) => x.getByRole('textbox', { name: 'Search chats' }).count()))
      check(open2[0]! + open2[1]! === 1, 'the menu acts in one window, not all of them')
    } finally { await close(app) }
  },

  async chats() {
    const { dir, ids } = folder({ project: true })
    const app = await open(dir)
    try {
      const w = await ready(app)
      await event(app, 'open-session', 'nothere')
      check(await sees(w, 'That chat was deleted.'), 'a deleted chat says so')
      await event(app, 'menu', 'search')
      await w.getByRole('textbox', { name: 'Search chats' }).fill('Old plans')
      const found = w.locator('[data-chat-result]').filter({ hasText: 'Old plans' })
      check(await found.waitFor().then(() => true, () => false), 'search finds an archived chat')
      if (await found.count()) {
        await shot(w, 'search-archived')
        await found.click()
        check(await button(w, 'Put back'), 'an archived chat offers to be put back')
        await shot(w, 'archived-chat')
        await w.getByRole('button', { name: 'Put back' }).click()
        await w.getByRole('button', { name: 'Put back' }).waitFor({ state: 'detached' })
        check(await w.locator('aside').first().getByText('Old plans').count() > 0, 'a chat that is put back is in the sidebar again')
      } else await w.keyboard.press('Escape')
      await event(app, 'menu', 'search')
      await w.getByRole('textbox', { name: 'Search chats' }).fill('zzqq')
      check(await button(w, /in a new chat/), 'a search with no match offers a new chat')
      await w.keyboard.press('Escape')
      await answer(app, 'sessionDetail', { ok: false, error: 'The disk is full' })
      await event(app, 'open-session', ids.kept)
      check(await sees(w, /Could not read this chat/) && await button(w, 'Try again'), 'a chat that cannot be read says so and can be tried again')
      await shot(w, 'chat-error')
      await w.getByRole('button', { name: 'Projects', exact: true }).first().click()
      await answer(app, 'sessionDetail', { ok: true, value: { session: null, events: [], plans: [] } })
      await w.locator('.river-row').first().click()
      await w.locator('.river-sheet').waitFor()
      await shot(w, 'project-chat')
      await w.evaluate(async () => { const r = (window as any).relay, chat = (await r.call('state')).sessions.find((x: any) => x.projectId); await r.call('updateSession', chat.id, { title: 'Only chat' }) })
      const row = w.locator('.sb .si').filter({ hasText: 'Only chat' }).last()
      await row.hover()
      await row.getByRole('button', { name: 'Chat actions' }).click()
      await shot(w, 'project-chat-menu')
      await w.getByRole('menuitem', { name: /^Archive/ }).click()
      await w.waitForTimeout(1200)
      check(await w.locator('.river-sheet').count() === 1, 'archiving a project’s only chat leaves the project usable')
    } finally { await close(app) }
  },

  async empty() {
    const { dir } = folder()
    const app = await open(dir)
    try {
      const w = await ready(app)
      const to = (name: string) => w.getByRole('button', { name, exact: true }).first().click()
      await to('Projects')
      check(await w.locator('.river-none button').waitFor({ timeout: 3000 }).then(() => true, () => false), 'an empty Projects page offers a new project')
      await shot(w, 'projects-empty')
      await to('Taxila')
      await w.getByRole('tab', { name: 'Code', exact: true }).click()
      check(await w.locator('.txl-scroll .empty button').waitFor().then(() => true, () => false), 'an empty Taxila tab has a next step')
      await shot(w, 'taxila-empty')
      await w.getByRole('tab', { name: 'Scheduled', exact: true }).click()
      check(await button(w, 'Open a project first', 3000), 'GitHub rules offer to open a project')
      await answer(app, 'usage', { ok: false, error: 'nope' })
      await w.getByRole('button', { name: /account and settings/ }).click()
      await w.getByRole('menuitem', { name: 'Usage' }).click()
      check(await button(w, 'Try again', 3000), 'usage that cannot be read can be tried again')
      await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('relay:diaRun'); ipcMain.handle('relay:diaRun', () => new Promise((r) => setTimeout(() => r({ ok: true, value: { id: 'one', status: 'ok', text: '' } }), 1500))) })
      await event(app, 'menu', 'settings')
      await w.locator('.settings-nav').getByRole('button', { name: 'Dia', exact: true }).click()
      const make = w.locator('.settings-body').getByRole('button', { name: 'Tech digest', exact: true })
      await make.click()
      check(await make.isDisabled(), 'a Dia job started in Settings shows it is at work')
      check(await w.locator('.settings-body button[title^="Open "]').first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'and then opens what it made')
      await shot(w, 'dia-ready')
      await w.locator('.settings-body button[title^="Open "]').first().click()
      await w.locator('.settings-dlg').waitFor({ state: 'detached' })
      const status = { models: [], loaded: [], download: null, error: null, ram: 16e9, used: 8e9, disk: 5e10, working: null, opensOllama: true }
      await answer(app, 'localModelsStatus', { ok: false, error: 'nope' })
      await event(app, 'menu', 'settings')
      await w.locator('.settings-nav').getByRole('button', { name: /^Local models/ }).click()
      check(await sees(w, 'Could not look at this Mac.', 4000) && await button(w, 'Try again', 1000), 'Local models says when it cannot look at this Mac')
      await shot(w, 'local-failed')
      await answer(app, 'localModelsStatus', { ok: true, value: status })
      await w.getByRole('button', { name: 'Try again' }).click().catch(() => {})
      check(await sees(w, 'No model is loaded', 2000), 'and Try again brings the page back')
      await answer(app, 'localModelsStatus', { ok: false, error: 'nope' })
      check(await sees(w, /This may be out of date/, 12000), 'and says when what it shows is old')
      await shot(w, 'local-old')
      await w.locator('.settings-dlg').getByRole('button', { name: /^Close/ }).first().click()
      await w.locator('.settings-dlg').waitFor({ state: 'detached' })
      const file = join(dir, 'note.md')
      writeFileSync(file, '# note')
      await event(app, 'open-file', file)
      await w.getByRole('button', { name: 'Open in default app' }).waitFor()
      const { rmSync } = await import('node:fs')
      rmSync(file)
      await w.getByRole('button', { name: 'Open in default app' }).click()
      check(await sees(w, 'note.md is no longer there.', 3000), 'opening a file that is gone says so')
    } finally { await close(app) }
    const first = folder({ onboarded: false })
    const fresh = await open(first.dir, { FAKE_SIGNED_OUT: '1' })
    try {
      const w = await fresh.firstWindow()
      const start = w.getByRole('button', { name: 'Start', exact: true })
      await start.waitFor({ timeout: 40000 })
      check(!!await start.getAttribute('title'), 'Start says why it is off')
      await w.waitForTimeout(1000)
      await event(fresh, 'menu', 'search')
      check(await sees(w, 'Sign in or choose local models first.', 3000), 'the menu answers during the welcome')
      await event(fresh, 'menu', 'settings')
      check(await w.locator('.settings-dlg').first().waitFor({ timeout: 4000 }).then(() => true, () => false), 'Settings opens during the welcome')
      await shot(w, 'welcome-settings')
    } finally { await close(fresh) }
  },

  async broken() {
    const { dir } = folder()
    const app = await open(dir)
    try {
      const w = await ready(app)
      await answer(app, 'state', { ok: false, error: 'The data file is damaged' })
      await w.reload()
      check(await sees(w, /The data file is damaged/) && await button(w, 'Try again', 2000), 'a start that fails says why and can be tried again')
      await shot(w, 'start-error')
      const next = app.waitForEvent('window', { timeout: 8000 })
      await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('relay:state') })
      await w.evaluate(() => (window as any).relay.call('openThreadWindow', 'nothere')).catch(() => {})
      const t = await next
      check(await button(t, 'Open Thunder', 15000), 'a thread window with no thread leads back to Thunder')
      await shot(t, 'thread-error')
    } finally { await close(app) }
    const bad = mkdtempSync(join(tmpdir(), 'thunder-dead-ends-'))
    writeFileSync(join(bad, 'relay.db'), 'this is not a database, and it is long enough to be read as one'.repeat(40))
    const asked = join(bad, 'asked.cjs')
    writeFileSync(asked, `const { dialog } = require('electron'); dialog.showMessageBox = async (...a) => { require('fs').writeFileSync(${JSON.stringify(join(bad, 'asked.txt'))}, JSON.stringify(a.at(-1))); return { response: 2 } }`)
    const env = { ...process.env as Record<string, string>, HOME: bad, RELAY_DATA_DIR: bad, RELAY_USER_DATA: join(bad, 'ud') }
    const { spawn } = await import('node:child_process')
    const { createRequire } = await import('node:module')
    const { existsSync, readFileSync } = await import('node:fs')
    const child = spawn(createRequire(import.meta.url)('electron') as unknown as string, ['-r', './test/e2e/helpers/quiet.cjs', '-r', asked, '.'], { env, stdio: 'ignore' })
    const ended = await Promise.race([new Promise<boolean>((r) => child.on('exit', () => r(true))), new Promise<boolean>((r) => setTimeout(() => r(false), 20000))])
    if (!ended) child.kill()
    const said = existsSync(join(bad, 'asked.txt')) ? readFileSync(join(bad, 'asked.txt'), 'utf8') : ''
    check(ended && said.includes('Try again'), 'data that cannot be opened says so, with a way to try again')
  }
}

for (const [name, run] of Object.entries(parts)) if (!only || only === name) {
  try { await run() } catch (e) { check(false, `${name} stopped: ${(e as Error).message.split('\n')[0]}`) }
}
console.log(process.exitCode ? 'dead ends FAILED' : 'dead ends passed')
process.exit()
