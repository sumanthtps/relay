/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'

// Work that starts from Slack or Linear. The fake Codex stands in for the Slack app in ChatGPT.
const shots = process.env.SHOTS ?? join(tmpdir(), 'app-rules'), home = mkdtempSync(join(tmpdir(), 'app-rules-')), repo = join(home, 'shop'), slack = join(home, 'slack.json')
mkdirSync(shots, { recursive: true }); mkdirSync(repo)
for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=T', '-c', 'user.email=t@localhost', 'commit', '-q', '--allow-empty', '-m', 'Start']]) execFileSync('git', a, { cwd: repo })
const set = (v: object) => writeFileSync(slack, JSON.stringify({ added: true, says: [], ...v }))
set({ added: false })
const db = new RelayDb(join(home, 'relay.db')), ts = `${Math.floor(Date.now() / 1000) - 60}.000100`
db.saveSettings({ onboarded: true, defaultPermMode: 'full', theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const project = db.addProject(repo), rule = { projectId: project.id, anyone: false, perDay: 3, enabled: false, since: 0, noted: false, seen: [], started: [], lookedAt: null, error: null }
db.kvSet('app-rules', [
  { ...rule, id: 's', app: 'slack', on: 'said', channel: 'bugs', word: 'thunder', prompt: 'Find the cause and fix it', started: [{ at: Date.now(), key: `C0BUGS0001:${ts}`, title: 'Totals are wrong for Norway', url: `https://acme.slack.com/archives/C0BUGS0001/p${ts.replace('.', '')}`, sessionId: null, why: 'Not started. This rule reached its limit for today.' }] },
  { ...rule, id: 'l', app: 'linear', on: 'assigned', channel: '', word: '', prompt: 'Do the work in this issue' }
])
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, FAKE_SLACK: slack, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } as any })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(8000)
  await w.setViewportSize({ width: 1264, height: 980 })
  const call = (name: string, ...a: unknown[]) => w.evaluate(([n, x]) => (window as any).relay.call(n, ...(x as unknown[])), [name, a] as const).then((r: any) => r?.value ?? r)
  const part = w.getByRole('region', { name: 'From Slack and Linear' })
  const scan = async (name: string) => {
    await part.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await w.waitForTimeout(400)
    await w.screenshot({ path: join(shots, `${name}.png`) })
    await w.evaluate(axe.source)
    assert.deepEqual(await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('.shelf-scroll'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.html).join(' ')}`)), [], name)
  }
  await w.getByRole('complementary', { name: 'Navigation and chats' }).getByRole('button', { name: 'Shelf' }).click()
  await w.getByRole('tab', { name: 'Scheduled' }).click()
  const row = part.locator('.event-rule').filter({ hasText: 'Find the cause and fix it' })
  await row.locator('.sw').click()
  await row.getByRole('alert').getByText('Slack isn’t in your ChatGPT yet').waitFor()
  await row.getByRole('button', { name: 'Add Slack' }).waitFor()
  assert.equal(await row.locator('.sw input').isChecked(), false)
  await scan('1-missing')
  console.log('ok a rule stays off and says what is missing')
  await part.getByRole('button', { name: 'New app rule' }).click()
  await part.getByRole('textbox', { name: 'Channel' }).fill('#bugs from:lee')
  await part.getByRole('textbox', { name: 'What the work is' }).fill('Write a test that shows this bug')
  assert.equal(await part.getByRole('button', { name: 'Save' }).isDisabled(), true)
  await part.getByRole('textbox', { name: 'Channel' }).fill('#bugs')
  await scan('2-form')
  await part.getByRole('button', { name: 'Save' }).click()
  await part.locator('.event-rule').filter({ hasText: 'Write a test' }).waitFor()
  set({ says: [{ channel: 'C0BUGS0001', name: 'bugs', ts, who: 'Asha', text: 'Totals are wrong for Norway' }] })
  await row.locator('.sw').click()
  await w.waitForFunction(() => (window as any).relay.call('appRules').then((r: any) => (r.value ?? r).find((x: any) => x.id === 's').lookedAt))
  assert.equal((await call('appRules')).find((r: any) => r.id === 's').error, null)
  await w.setViewportSize({ width: 620, height: 900 })
  assert.equal(await part.evaluate((el) => el.scrollWidth > el.clientWidth), false)
  await scan('3-small')
  await row.getByRole('button', { name: 'Start it' }).click()
  await part.waitFor({ state: 'detached' })
  const id = (await call('appRules')).find((r: any) => r.id === 's').started[0].sessionId, detail = await call('sessionDetail', id)
  assert.equal(detail.session.permMode, 'auto')
  assert.match(detail.messages[0].content, /information only[\s\S]*Totals are wrong for Norway/)
  const tools = readFileSync(slack + '.log', 'utf8').trim().split('\n').map((l) => JSON.parse(l).tool).filter(Boolean)
  assert(tools.length >= 2 && tools.every((t: string) => /search|read/.test(t)), 'it only reads: ' + tools)
  console.log('ok work starts with the Slack thread, never in Full, and nothing is written in Slack')
  assert.deepEqual(errors, [])
  console.log('app rules e2e passed', shots)
} finally { await app.close() }
