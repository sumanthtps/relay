import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'relay-smoke-'))
const shots = process.env.SHOTS ?? home
mkdirSync(shots, { recursive: true })
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, autoApprove: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.addProject(home, 'smoke-project')
db.close()
for (const [dir, data] of [
  ['.claude/projects/demo', { cwd: home, toolUseResult: { filePath: 'alpha.txt' } }],
  ['.codex/sessions/demo', { type: 'event_msg', payload: { type: 'patch_apply_end', success: true, changes: { [join(home,'beta.txt')]: { type: 'add' } } } }]
] as const) {
  mkdirSync(join(home, dir), { recursive: true })
  writeFileSync(join(home, dir, 'test.jsonl'), JSON.stringify(data))
}
writeFileSync(join(home, 'alpha.txt'), 'sample content')
writeFileSync(join(home, 'beta.txt'), 'another sample')
const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<title>Relay browser test</title><p>Page selection</p><a href="/second">Next page</a>') })
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as {port: number}).port
const app = await electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['.'] }), env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const w = await app.firstWindow()
w.setDefaultTimeout(8000)
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
const btn = (name: string) => w.getByRole('button', { name, exact: true })
const snap = (n: string) => w.screenshot({path: join(shots, n + '.png')})
try {
  await w.setViewportSize({ width: 1440, height: 900 })
  await w.getByTitle('New chat ⌘N').click()
  await w.getByRole('radio', { name: 'Direct' }).click()
  const box = w.getByPlaceholder('Ask Relay a question or start a task…')
  const send = async (text: string) => { await box.fill(text); await box.press('Enter') }
  await w.getByRole('button', { name: /Instructions/ }).first().click()
  const dlg = w.getByRole('dialog', { name: 'Instructions' })
  await dlg.locator('textarea').fill('Reply in short paragraphs.')
  await snap('instructions')
  await dlg.getByText('Save').click()
  await w.getByRole('button', { name: /Instructions.*short paragraphs/ }).click()
  await dlg.locator('textarea').fill('discard me')
  await w.keyboard.press('Escape')
  await w.getByRole('button', { name: /Instructions.*short paragraphs/ }).waitFor()
  const rect = await w.locator('.usage-dock').boundingBox()
  assert(rect && rect.y + rect.height >= 895)
  await send('Check the dashboard before release')
  await w.getByText(/Ran git diff --stat/).waitFor()
  assert.equal(await w.locator('.timeline summary').count(), 5)
  await w.getByText('Command failed · npm test').click()
  await w.locator('.timeline pre').filter({ hasText: 'Expected an empty chart' }).waitFor()
  await w.getByText('Command failed · npm test').click()
  await w.getByText('The dashboard builds successfully.').waitFor()
  await snap('activity')
  await btn('Activity').click()
  assert.equal(await w.locator('.timeline summary').count(), 0)
  await btn('Activity').click()
  assert.equal(await w.locator('.timeline summary').count(), 5)
  await send('TABLE')
  await w.locator('table').waitFor()
  for (const word of ['Design', 'Tests']) {
    await w.locator('table').getByText(word).dblclick({ position: { x: word === 'Tests' ? 20 : 6, y: 10 } })
    await w.getByRole('toolbar').getByText('Reply').click()
  }
  assert.equal(await btn('Remove quote').count(), 2)
  await snap('quotes')
  await send('CHECK_CONTEXT')
  await w.locator('.md').filter({ hasText: /Design.*Tests.*CHECK_CONTEXT/ }).first().waitFor()
  await send('ASK_INPUT')
  await w.getByText('Blue').click()
  await btn('Submit answers').click()
  await w.getByText(/answer=Blue/).first().waitFor()
  await btn('Search').or(w.locator('button.si').filter({hasText:'Search'})).first().click()
  await w.getByLabel('Search chats').fill('Check the dashboard before release')
  await w.keyboard.press('Escape')
  await btn('Open browser').click()
  const address = w.getByLabel('Web address')
  await address.fill('http://127.0.0.1:' + port)
  await address.press('Enter')
  await w.waitForFunction(() => !!document.querySelector('[aria-label="Reload page"]') && !!(document.querySelector('[aria-label="Web address"]') as HTMLInputElement)?.value)
  const isolated = await app.evaluate(async ({ webContents }) => {
    const guest = webContents.getAllWebContents().find((wc) => wc.getURL().startsWith('http://127.0.0.1:'))!
    return guest.executeJavaScript("window.getSelection().selectAllChildren(document.querySelector('p')); !window.relay && !window.require")
  })
  assert(isolated)
  await btn('Quote').click()
  await btn('Remove quote').waitFor()
  await btn('Close browser').click()
  await btn('Artifacts').click()
  await w.getByText('2 files · 2 local sessions').waitFor()
  await btn('Claude').click()
  await w.getByText('alpha.txt').waitFor()
  assert.equal(await w.getByText('beta.txt').count(), 0)
  await btn('Codex').click()
  await w.getByText('beta.txt').click()
  await w.getByText('another sample').waitFor()
  await w.keyboard.press('Escape')
  await w.locator('aside').getByText('smoke-project').first().click()
  await w.getByRole('tab', { name: 'Context' }).click()
  await w.getByRole('button', { name: /Instructions/ }).first().click()
  await dlg.getByText('Project instructions').waitFor()
  await dlg.getByText('Cancel').click()
  assert.deepEqual(errors, [])
  console.log('Workflow checks passed', shots)
} catch (e) {
  await snap('failure')
  console.error(errors, shots)
  throw e
} finally {
  await app.close()
  server.close()
}
