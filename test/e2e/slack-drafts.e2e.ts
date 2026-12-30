import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { DiaStore } from '../../src/core/dia/store'
import { defaults } from '../../src/shared/dia'

// Replies to Slack messages wait as drafts. The fake Codex stands in for the Slack app in ChatGPT.
const home = mkdtempSync(join(tmpdir(), 'slack-drafts-')), shots = process.env.SHOTS || home, slack = join(home, 'slack.json')
mkdirSync(shots, { recursive: true })
const set = (v: object) => writeFileSync(slack, JSON.stringify({ added: true, says: [], drafts: [], ...v }))
set({ added: false })
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: (process.env.THEME ?? 'dark') as 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.kvSet('dia:settings', { ...defaults, sources: ['gmail'] })
new DiaStore(db).put('runs', { id: 'today', job: 'morning', status: 'done', at: Date.now() - 1000, ended: Date.now(), text: 'A quiet day.', data: { glance: 'A quiet day.' }, links: [], tokens: 0, late: false })
db.close()
const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '-r', resolve('test/e2e/helpers/no-ollama.cjs'), '.'], env: { ...process.env, FAKE_SLACK: slack, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } as any })
try {
  const w = await app.firstWindow(), errors: string[] = []
  w.setDefaultTimeout(15000)
  w.on('pageerror', (e) => errors.push(e.message))
  await w.setViewportSize({ width: 1264, height: 860 })
  await w.locator('.sb').waitFor()
  await w.keyboard.press('Meta+2')
  const snap = async (n: string) => { await w.waitForTimeout(900); await w.screenshot({ path: join(shots, n + '.png') }) }
  await w.locator('.day-pill', { hasText: 'Apps' }).click()
  const box = w.getByRole('group', { name: 'Slack replies' })
  await box.getByText('I never send it.').waitFor()
  await snap('off')
  await box.getByRole('button', { name: 'Turn on' }).click()
  await box.getByText('Slack isn’t in your ChatGPT yet').waitFor()
  await box.getByRole('button', { name: 'Add Slack' }).waitFor()
  await snap('add')
  const ago = (s: number) => `${Math.floor(Date.now() / 1000) - s}.000100`
  set({ says: [{ channel: 'D0LEAH0001', ts: ago(60), who: 'Leah', text: 'Can we talk on Friday?' }, { channel: 'D0OMAR0001', ts: ago(70), who: 'Omar', text: 'Did you see the lease?' }], drafts: ['D0OMAR0001'] })
  // Switched on a while ago, as far as this check is concerned.
  const later = new RelayDb(join(home, 'relay.db'))
  later.kvSet('dia:slack', { ...later.kvGet<object>('dia:slack'), since: Date.now() - 600_000 })
  later.close()
  await box.getByRole('button', { name: 'Check' }).click()
  await box.getByText('Hi Leah, yes.').waitFor()
  await box.getByText('You already have a draft there').waitFor()
  await snap('drafts')
  await w.addScriptTag({ content: axe.source }).catch(() => w.evaluate(axe.source))
  const bad = await w.evaluate(async () => (await (window as any).axe.run('.day-slack')).violations.map((v: any) => v.id + ' ' + v.nodes.map((n: any) => n.html).join(' ')))
  assert.deepEqual(bad, [])
  assert(await w.evaluate(() => [...document.querySelectorAll('.day-read,.day-slack,.day-slack .day-li')].every((e) => e.scrollWidth <= e.clientWidth + 1)), 'nothing is cut off')
  await w.locator('.day-read').getByRole('button', { name: 'Close', exact: true }).click()
  await w.locator('.day-pill', { hasText: '2 Slack drafts' }).click()
  await box.getByRole('button', { name: 'Remove the reply to Omar from this list' }).click()
  await box.getByText('Hi Omar').waitFor({ state: 'detached' })
  await box.getByRole('button', { name: 'Turn off' }).click()
  await box.getByText('I never send it.').waitFor()
  const tools = readFileSync(slack + '.log', 'utf8').trim().split('\n').map((l) => JSON.parse(l).tool).filter(Boolean)
  assert(tools.length && !tools.some((t: string) => /send_message$|schedule/.test(t)), 'nothing was sent')
  // The same switch is in Settings.
  await w.getByRole('button', { name: /Assistant settings$/ }).click()
  const flip = w.getByRole('dialog').locator('.sw', { has: w.getByLabel('Draft replies in Slack') })
  await flip.scrollIntoViewIfNeeded()
  assert.equal(await flip.locator('input').isChecked(), false)
  await flip.click()
  await w.waitForFunction(() => (window as any).relay.call('diaState').then((s: any) => s.slack.on))
  await snap('setting')
  assert.deepEqual(errors, [])
  console.log('slack-drafts ok')
} finally { await app.close() }
