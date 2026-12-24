/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-rv-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-rv-'))
const repo = join(data, 'cartlib')
mkdirSync(join(repo, 'src'), { recursive: true })
writeFileSync(join(repo, 'src/money.js'), 'export function toCents(amount) {\n  return Math.round(amount * 100)\n}\n')
writeFileSync(join(repo, 'src/cart.js'), "import { toCents } from './money.js'\n\nexport function total(items) {\n  return items.reduce((s, it) => s + toCents(it.price) * it.qty, 0) / 100\n}\n")
const g = (...a: string[]) => execFileSync('git', a, { cwd: repo })
g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.email=t@x', '-c', 'user.name=t', 'commit', '-qm', 'init')
writeFileSync(join(repo, 'src/money.js'), 'export function toCents(amount) {\n  return Math.round(amount * 10)\n}\n')
writeFileSync(join(repo, 'src/discount.js'), "export function discount(total, pct) {\n  return total - total * pct / 10\n}\n")
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', ...(process.env.REAL ? {} : { claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') }) })
if (!process.env.REAL) {
  db.kvSet('cr:index', ['snapshot'])
  db.kvSet('cr:snapshot', {
    id: 'snapshot', local: { cwd: g('rev-parse', '--show-toplevel').toString().trim() }, pr: { owner: '', repo: 'cartlib', number: 0, title: 'Last commit on main', url: '', additions: 1, deletions: 1, changedFiles: 1 },
    mode: { scope: 'commit' }, status: 'done', createdAt: Date.now(), reviewers: [], comments: [], summary: 'Saved snapshot'
  })
  db.kvSet('cr:diff:snapshot', 'diff --git a/saved.js b/saved.js\n--- a/saved.js\n+++ b/saved.js\n@@ -1 +1 @@\n-old\n+new')
}
db.close()
const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), ...(process.env.REAL ? {} : { HOME: data }) }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env } : { args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1500, height: 920 })
const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const check = (ok: boolean, m: string) => (ok ? console.log('ok', m) : fail(m))
await win.getByRole('button', { name: /^New/ }).first().click()
// The first message turns Home into a chat, with its side pane.
await win.locator('#composer').fill('hello')
await win.locator('#composer').press('Enter')
await win.locator('.home').waitFor({ state: 'detached' })
await win.locator('.assistant-reply').first().waitFor()
await app.evaluate(({ dialog }, p) => { (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, repo)
// The pane is already open when the folder changes, so it has to catch up by itself.
await win.getByRole('button', { name: 'Review', exact: true }).click()
await win.getByText("This folder isn't a git repository.").waitFor()
// Thunder refuses to move a chat while its reply is still finishing.
const move = () => win.evaluate(async () => {
  const { relay } = window as any, [chat] = await relay.call('sessions', {})
  return relay.call('pickChatFolder', chat.id).then(() => true, (e: Error) => { if (/Stop active tasks/.test(e.message)) return false; throw e })
})
for (let i = 0; !(await move()); i++) { if (i > 60) throw new Error('the chat never became free'); await win.waitForTimeout(300) }
await win.locator('.rv-file').first().waitFor({ timeout: 20000 })
const heads = await win.locator('.rv-fhead').allInnerTexts()
check(heads.length === 2, `changed files listed (${heads.map((h) => h.replace(/\s+/g, ' ')).join(' | ')})`)
check((await win.locator('.rv-branch').innerText()).includes('main'), 'branch shown')
await win.screenshot({ path: join(shots, 'rv-diff.png') })
if (process.env.REAL) {
  await win.getByRole('button', { name: /^Review$/ }).click()
  await win.locator('.rv-crow').first().waitFor({ timeout: 300000 }).then(() => check(true, 'review comments appear inline under the diff'), () => fail('no inline comments'))
  console.log('comments:', await win.locator('.rv-crow').count())
  await win.locator('.rv-crow').first().scrollIntoViewIfNeeded()
  await win.screenshot({ path: join(shots, 'rv-review.png') })
} else {
  await win.getByRole('button', { name: 'Open review', exact: true }).click({ timeout: 8000 })
  await win.getByRole('button', { name: 'Read it', exact: true }).click({ timeout: 8000 })
  await win.locator('.isle-file[data-file="saved.js"]').waitFor({ timeout: 6000 })
  check(await win.locator('.isle-file[data-file]').count() === 1, 'opens reviewed snapshot independently of working tree')
}
await app.close()
console.log(process.exitCode ? 'reviewpane e2e FAILED' : 'reviewpane e2e passed')
