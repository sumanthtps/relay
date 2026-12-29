// What a reply shows beside its words: a drawing for mermaid code, and a line when the provider says another model answered. Also the new version notice.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'replies-')), shots = process.env.SHOTS || join(data, 'shots')
for (const d of [shots, join(data, '.claude'), join(data, '.codex')]) mkdirSync(d, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
const made = (engine: string, model: string) => db.createSession({ projectId: null, title: `${engine} chat`, engine, model, effort: 'medium', mode: 'off' } as never)
const a = made('claude', 'sonnet'), b = made('codex', 'gpt-6.2-sol')
db.close()
const server = createServer((_q, r) => r.end(JSON.stringify({ tag_name: 'v9.0.0' })))
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), RELAY_RELEASES_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } as Record<string, string> })
const w = await app.firstWindow(), errors: string[] = []
w.on('pageerror', (e) => errors.push(String(e)))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
w.setDefaultTimeout(15_000)
await w.setViewportSize({ width: 1320, height: 880 })
const send = (id: string, text: string) => w.evaluate(([s, t]) => window.relay.call('send', s, t), [id, text] as const)
const shot = async (name: string) => { await w.waitForTimeout(400); await w.screenshot({ path: join(shots, `${name}.png`) }) }
try {
  await w.getByText('Thunder 9.0.0 is out').waitFor()
  await w.getByRole('button', { name: /claude chat/ }).first().click()
  await send(a.id, 'MAKE_DRAWING SWAPPED')
  const drawing = w.getByRole('img', { name: /Flowchart/ })
  await drawing.waitFor()
  assert.equal(await drawing.count(), 1)
  await drawing.getByText('Refund asked').waitFor()
  await w.locator('pre', { hasText: 'A[[[' }).waitFor()
  await w.getByText(/Claude says Haiku 4\.5 answered, not Sonnet/).waitFor()
  await shot('drawing-dark')
  await w.getByRole('button', { name: 'Show code' }).click()
  await w.locator('pre', { hasText: 'Refund asked' }).waitFor()
  await w.getByRole('button', { name: 'Show drawing' }).click()
  await w.getByRole('button', { name: 'Larger' }).click()
  await w.getByRole('dialog', { name: 'Flowchart' }).getByText('Refund asked').waitFor()
  await shot('drawing-large')
  await w.keyboard.press('Escape')
  await w.evaluate(() => window.relay.call('saveSettings', { theme: 'light' }))
  await w.waitForTimeout(800); await shot('drawing-light')
  await w.getByRole('button', { name: /codex chat/ }).first().click()
  await send(b.id, 'REROUTE please')
  await w.getByText(/Codex says GPT-6 Luna answered, not GPT-6\.2 Sol, because/).waitFor()
  await shot('swap')
  await w.getByRole('button', { name: 'Hide this version' }).click()
  await w.getByText('Thunder 9.0.0 is out').waitFor({ state: 'detached' })
  await w.keyboard.press('Meta+,')
  const set = w.getByRole('dialog', { name: 'Settings', exact: true })
  await set.locator('.st-nav').getByRole('button', { name: 'This Mac', exact: true }).click()
  await set.getByRole('button', { name: 'Check now' }).click()
  await set.getByText('Thunder 9.0.0 is out.').waitFor()
  await w.locator('.sb-version').waitFor({ state: 'attached' })
  assert.deepEqual(errors, [])
  console.log('replies: ok')
} finally {
  await w.screenshot({ path: join(shots, 'end.png') }).catch(() => undefined)
  await app.close().catch(() => undefined)
  server.close()
  rmSync(data, { recursive: true, force: true })
}
