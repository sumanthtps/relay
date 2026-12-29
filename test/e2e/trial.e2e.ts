// Test on past tasks, with fake providers: the cost comes first, nothing runs before the press, and a second go may only read.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'trial-')), shots = process.env.SHOTS || join(data, 'shots'), log = join(data, 'args.log')
for (const d of [shots, join(data, '.claude'), join(data, '.codex')]) mkdirSync(d, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
for (const ask of ['How do refunds work when an order was paid in two parts?', 'Explain what a database index does, with one small example', 'USE_BASH Tell me which build folder is the oldest one']) {
  const s = db.createSession({ projectId: null, title: ask.slice(0, 24), engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'off' } as never)
  db.addMessage({ sessionId: s.id, role: 'user', content: ask, meta: null })
  db.addMessage({ sessionId: s.id, role: 'assistant', content: 'The **earlier** answer, in two short sentences. It named one example.', meta: { engine: 'claude', model: 'sonnet', path: 'direct', streaming: false, endedAt: Date.now() + 6000, usage: { inputTokens: 9000, outputTokens: 700, cacheReadTokens: 20000, cacheWriteTokens: 0 } } })
}
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), FAKE_ARGS_LOG: log } as Record<string, string> })
const w = await app.firstWindow(), errors: string[] = []
w.on('pageerror', (e) => errors.push(String(e)))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
w.setDefaultTimeout(12_000)
await w.setViewportSize({ width: 1320, height: 880 })
const ran = () => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /"-p"|thread\/start/.test(l)).length : 0
const shot = async (name: string) => { await w.waitForTimeout(350); await w.screenshot({ path: join(shots, `${name}.png`) }) }
try {
  await w.getByRole('button', { name: /^New chat/ }).first().waitFor()
  await w.keyboard.press('Meta+,')
  const set = w.getByRole('dialog', { name: 'Settings', exact: true })
  await set.locator('.st-nav').getByRole('button', { name: 'Models', exact: true }).click()
  await w.waitForTimeout(1500)
  const before = ran()
  await set.getByRole('button', { name: 'Set up a test' }).click()
  const box = w.getByRole('dialog', { name: 'Test on your past tasks' })
  await box.getByText('Choose a model to see what the test would use.').waitFor()
  assert.equal(await box.getByRole('checkbox', { checked: true }).count(), 3)
  assert(await box.getByRole('button', { name: 'Run', exact: true }).isDisabled())
  await box.getByRole('button', { name: 'Model to test' }).click()
  await w.getByRole('option', { name: /Opus/ }).first().click()
  await box.getByText(/This uses .*5-hour limits?\. A guess/).waitFor()
  await shot('trial-setup')
  assert.equal(ran(), before, readFileSync(log, 'utf8'))
  await box.getByRole('button', { name: 'Run 3 tests' }).click()
  await box.getByRole('button', { name: 'New test' }).waitFor({ timeout: 40_000 })
  assert.equal(await w.locator('.asks').count(), 0)
  await box.locator('summary', { hasText: 'USE_BASH' }).click()
  await box.getByText('approval=deny').waitFor()
  await box.locator('summary', { hasText: 'USE_BASH' }).click()
  await box.locator('summary', { hasText: 'refunds' }).click()
  await box.getByRole('button', { name: 'New is better' }).first().click()
  await box.getByText(/did better/).waitFor()
  await shot('trial-result')
  await w.evaluate(() => window.relay.call('saveSettings', { theme: 'light' }))
  await shot('trial-light')
  await box.getByRole('button', { name: 'New test' }).click()
  await box.getByText('Your past tasks', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('trial: ok')
} finally {
  await w.screenshot({ path: join(shots, 'end.png') }).catch(() => undefined)
  await app.close().catch(() => undefined)
  rmSync(data, { recursive: true, force: true })
}
