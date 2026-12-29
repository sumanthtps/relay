/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

// Before and after pictures of a thread's change.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-keepgoing-shots')
mkdirSync(shots, { recursive: true })
const data = realpathSync(mkdtempSync(join(tmpdir(), 'relay-keep-')))
const work = join(data, 'shop')
mkdirSync(work)
execFileSync('git', ['init', '-q', work])
writeFileSync(join(work, 'total.ts'), 'export const total = 1\n')
writeFileSync(join(work, 'index.html'), '<style>body{font:44px system-ui;text-align:center;margin:220px;background:#f6f3ec}</style><title>Till</title><h1>10.00</h1>')
execFileSync('git', ['-C', work, 'add', '.'])
execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start'])
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'light', defaultModel: 'sonnet', failover: false })
const project = db.addProject(work)
const main = db.createSession({ title: 'Shop', projectId: project.id, engine: 'claude', model: 'sonnet', mode: 'auto', effort: 'medium' } as never)
db.updateSession(main.id, { permMode: 'full' })
db.close()
const board = `thunder-keep-${process.pid}`
const start = () => electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '-r', './test/e2e/helpers/no-ollama.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), RELAY_PASTEBOARD: board, FAKE_ROUND_MS: '1500', HOME: data } })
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
const idle = async () => { await win.waitForTimeout(250); await win.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached' }) }
const say = async (text: string) => { await win.locator('#composer').fill(text); await win.keyboard.press('Enter') }
try {
  await ready()
  await win.getByRole('button', { name: /^shop/i }).first().click()
  await win.locator('#composer').waitFor()
  await say('Fix the failing tax tests EDIT_FILE index.html=<style>body{font:44px;text-align:center;margin:220px;background:#f6f3ec}button{font:inherit;padding:12px}</style><title>Till</title><h1>10.00</h1><button/onclick=document.querySelector("h1").textContent="12.00">Tax</button> TRY[open_page {"url":"APP/"}] TRY[press {"ref":"@Tax"}] TRY[look {}]')
  const thread = win.locator('.thread')
  await win.waitForTimeout(500)
  if (!await thread.count()) await win.getByText('Fix the failing tax tests').first().click()
  await thread.getByRole('button', { name: 'Run', exact: true }).click()
  await thread.getByRole('button', { name: 'Show me it works' }).click()
  await thread.getByRole('button', { name: 'Show me', exact: true }).click()
  await thread.getByText('It works', { exact: true }).waitFor({ timeout: 40_000 })
  await win.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.pair img')].filter((i) => i.naturalWidth > 300).length === 2)
  check(readFileSync(join(work, 'index.html'), 'utf8').includes('12.00') === false, 'a thread shows its change without touching the project')
  await win.waitForTimeout(400)
  await shot('show-thread')
  await win.evaluate(() => window.relay.call('saveSettings', { theme: 'dark' }))
  await win.setViewportSize({ width: 900, height: 700 })
  await win.waitForTimeout(400)
  await shot('show-thread-narrow')
  // Two repositories, and the change is in the other one.
  const admin = join(data, 'admin')
  mkdirSync(admin)
  execFileSync('git', ['init', '-q', admin])
  writeFileSync(join(admin, 'index.html'), '<title>Admin</title><h1>Old name</h1>')
  execFileSync('git', ['-C', admin, 'add', '.'])
  execFileSync('git', ['-C', admin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start'])
  const call = (name: string, ...args: unknown[]): Promise<any> => win.evaluate(([n, a]) => (window as any).relay.call(n, ...a as unknown[]), [name, args] as const).then((r: any) => r?.value ?? r)
  const plans = async () => (await call('sessionDetail', main.id)).plans as { id: string; status: string; diff?: { files: { path: string }[] } }[]
  const until = async <T>(what: string, f: () => Promise<T | undefined | false>): Promise<T> => { for (let i = 0; i < 200; i++) { const v = await f(); if (v) return v; await win.waitForTimeout(200) } throw new Error('Timed out: ' + what) }
  await call('addRepo', project.id, admin)
  const had = new Set((await plans()).map((p) => p.id))
  void call('send', main.id, 'Rename it EDIT_FILE @admin/index.html=<title>Admin</title><h1>New_name</h1> TRY[open_page {"url":"APP/"}] TRY[look {}]', [], undefined, null, [], { newThread: true })
  const made = await until('the thread', async () => (await plans()).find((p) => !had.has(p.id)))
  if (made.status === 'draft') void call('approvePlan', made.id)
  await until('the change', async () => (await plans()).find((p) => p.id === made.id)?.status === 'done')
  await call('showWorks', main.id, made.id, { command: 'Open index.html' })
  const shown = await until('the pictures', async () => { const x = (await call('sessionDetail', main.id)).shown[made.id]; return ['done', 'failed'].includes(x?.state) && x })
  check(shown.state === 'done' && shown.shots.length > 0 && !!shown.shots[0].before, `a change in another repository shows that repository’s app: ${shown.note || shown.summary}`)
  const [was, is] = ['before', 'after'].map((k) => readFileSync(shown.shots[0][k]))
  check(!was!.equals(is!), 'and the two pictures differ')
  writeFileSync(join(shots, 'other-before.png'), was!); writeFileSync(join(shots, 'other-after.png'), is!)
  check(readFileSync(join(admin, 'index.html'), 'utf8').includes('Old name'), 'and leaves that repository alone')
  check(!errors.length, `no page errors ${errors.join(' ')}`)
} catch (e) {
  await shot('failed').catch(() => undefined)
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
}
