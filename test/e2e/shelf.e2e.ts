/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import axe from 'axe-core'
import { _electron as electron } from 'playwright'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'shelf-')), shots = process.env.SHOTS ?? home
mkdirSync(shots, { recursive: true })
const shop = join(home, 'shop'), garden = join(home, 'garden'), out = join(home, 'copies')
for (const d of [shop, garden, out]) mkdirSync(d)
const DAY = 86400e3, now = Date.now()
const fixture = (name: string) => resolve('test/fixtures/viewer', name)
// name, project folder, days ago, which tool
const made: [string, string, number, 'claude' | 'codex', string | null][] = [
  ['launch-plan.md', shop, 0, 'claude', '# Launch plan\n\n1. Freeze the prices on Monday\n2. Send the newsletter\n3. Turn on the new checkout\n\nThe marmalade offer ends on Friday.\n'],
  ['pricing-notes.md', shop, 1, 'claude', '# Pricing notes\n\nNorway needs its own rate.\n\n- Shipping is included\n- Round to whole numbers\n'],
  ['interview-questions.md', garden, 3, 'codex', '# Interview questions\n\nWhat did you grow last year?\nWhat went wrong?\n'],
  ['report.pdf', shop, 2, 'codex', null],
  ['quarter-review.pptx', shop, 1, 'claude', null],
  ['orders.csv', shop, 0, 'codex', 'order,total,country\n1,40,NO\n2,55,SE\n3,12,DK\n4,80,NO\n'],
  ['plants.csv', garden, 6, 'claude', 'plant,week,height\nbean,1,4\nbean,2,9\n'],
  ['sales-chart.png', shop, 0, 'claude', null],
  ['landing.html', shop, 4, 'claude', '<!doctype html><title>Summer sale</title><h1>Summer sale</h1><p>Everything must grow.</p>'],
  ['planner.html', garden, 9, 'codex', '<!doctype html><title>Bed planner</title><h1>Bed planner</h1>'],
  ['checkout.ts', shop, 0, 'claude', "export function total(items: Item[]) {\n  // marmalade is taxed as food\n  return items.reduce((sum, i) => sum + i.price, 0)\n}\n"],
  ['rates.py', shop, 5, 'codex', 'RATES = {"NO": 0.25, "SE": 0.25}\n\ndef rate(country):\n    return RATES[country]\n'],
  ['.env', shop, 0, 'claude', 'SHOP_WORD=marmalade\n']
]
const claude: string[] = [], codex: string[] = []
for (const [name, dir, ago, tool, text] of made) {
  const path = join(dir, name), at = new Date(now - ago * DAY - 60e3).toISOString()
  if (text !== null) writeFileSync(path, text)
  else copyFileSync(fixture(name.endsWith('.png') ? 'chart.png' : `sample.${name.split('.').pop()}`), path)
  if (tool === 'claude') claude.push(JSON.stringify({ timestamp: at, cwd: dir, sessionId: `c-${dir.split('/').pop()}`, toolUseResult: { filePath: path } }))
  else codex.push(JSON.stringify({ timestamp: at, type: 'event_msg', payload: { type: 'patch_apply_end', success: true, changes: { [path]: { type: 'add', unified_diff: '+ first line' } } } }))
}
// The plan was also worked on in Codex, and one file is gone since.
codex.push(JSON.stringify({ timestamp: new Date(now - 2 * DAY).toISOString(), type: 'event_msg', payload: { type: 'patch_apply_end', success: true, changes: { [join(shop, 'launch-plan.md')]: { type: 'update', unified_diff: '-2. Send a letter\n+2. Send the newsletter' } } } }))
claude.push(JSON.stringify({ timestamp: new Date(now - DAY).toISOString(), cwd: shop, sessionId: 'c-shop', toolUseResult: { filePath: join(shop, 'old-draft.md') } }))
mkdirSync(join(home, '.claude/projects/demo'), { recursive: true }); mkdirSync(join(home, '.codex/sessions/demo'), { recursive: true })
writeFileSync(join(home, '.claude/projects/demo/a.jsonl'), claude.join('\n'))
writeFileSync(join(home, '.codex/sessions/demo/b.jsonl'), [JSON.stringify({ type: 'session_meta', payload: { id: 'x-shop', cwd: shop } }), ...codex].join('\n'))

const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as any)
const project = db.addProject(shop, 'Shop'); db.addProject(garden, 'Garden')
const chat = (title: string, engine: 'claude' | 'codex', projectId: string | null) => db.createSession({ title, projectId, mode: 'off', model: engine === 'claude' ? 'haiku' : 'gpt', engine, effort: 'medium' } as any)
chat('Plan the summer launch', 'claude', project.id); chat('Why is the Norway total wrong?', 'codex', project.id); chat('Names for a small bakery', 'claude', null)
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
const errors: string[] = []
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(10000)
  w.on('pageerror', (e) => errors.push(e.message))
  w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  w.on('dialog', (d) => void d.accept())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setPosition(-6000, 60))
  await w.setViewportSize({ width: 1440, height: 900 })
  const call = (name: string, ...args: unknown[]) => w.evaluate(([n, a]) => (window as any).relay.call(n, ...(a as unknown[])), [name, args] as const)
  const btn = (name: string | RegExp) => w.getByRole('button', { name, exact: typeof name === 'string' })
  const shot = async (name: string) => { await w.waitForTimeout(700); await w.screenshot({ path: join(shots, `${name}.png`) }) }
  const names = () => w.locator('.shelf-name').allTextContents()
  const theme = async (t: string) => { await call('saveSettings', { theme: t }); await w.waitForTimeout(400) }
  const scan = async (name: string) => {
    await w.evaluate(axe.source)
    const found = await w.evaluate(async () => (await (window as any).axe.run(document.querySelector('dialog[open]') ?? document.querySelector('.shelf'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.slice(0, 3).map((n: any) => n.target + ' ' + n.failureSummary).join(' | ')}`))
    assert.deepEqual(found, [], name)
  }
  const both = async (name: string) => { for (const t of ['light', 'dark']) { await theme(t); await shot(`${name}-${t}`); await scan(`${name} ${t}`) } }
  const step = async (name: string, run: () => Promise<void>) => { try { await run(); console.log('ok', name) } catch (e) { await w.screenshot({ path: join(shots, 'failure.png') }); console.error('FAILED', name); throw e } }

  await w.getByRole('complementary', { name: 'Navigation and chats' }).getByRole('button', { name: 'Shelf', exact: true }).click()
  await step('Recent holds chats and finished files', async () => {
    await w.getByRole('heading', { name: 'Shelf' }).waitFor()
    await w.locator('.shelf-name', { hasText: 'launch-plan.md' }).waitFor()
    assert((await names()).includes('Plan the summer launch'))
    assert(!(await names()).includes('checkout.ts'))
    await both('recent')
  })
  await step('Files stand on a shelf for each kind', async () => {
    await w.getByRole('tab', { name: 'Files' }).click()
    for (const name of ['Documents', 'Slides', 'Sheets', 'Images', 'Websites']) await w.getByRole('region', { name, exact: true }).waitFor()
    assert.match(await w.locator('.shelf-status').innerText(), /^10 files .* 1 moved or deleted, hidden$/)
    assert.equal((await names()).filter((n) => n === 'launch-plan.md').length, 1)
    await both('files')
  })
  await step('a search reads inside files, and never one that holds keys', async () => {
    const box = w.getByRole('searchbox', { name: 'Search Shelf' })
    await box.fill('marmalade')
    await w.locator('.shelf-line', { hasText: 'The marmalade offer ends on Friday.' }).waitFor()
    assert.deepEqual((await names()).toSorted(), ['checkout.ts', 'launch-plan.md'])
    await both('search')
    await btn('Reset filters').click()
  })
  await step('a day can be picked', async () => {
    await w.getByRole('radio', { name: /^Today/ }).click()
    assert.deepEqual((await names()).toSorted(), ['launch-plan.md', 'orders.csv', 'sales-chart.png'])
    await w.keyboard.press('ArrowLeft')
    await w.getByRole('radio', { name: /^Yesterday/, checked: true }).waitFor()
    assert.deepEqual((await names()).toSorted(), ['pricing-notes.md', 'quarter-review.pptx'])
    await btn('Reset filters').click()
  })
  await step('a file opens large, with its history', async () => {
    await btn(/^launch-plan\.md/).click()
    const peek = w.getByRole('dialog', { name: 'launch-plan.md' })
    await peek.getByText('Freeze the prices on Monday').waitFor()
    assert.equal(await peek.locator('.peek-story li').count(), 2)
    await both('peek')
    await peek.getByRole('button', { name: 'Show last change' }).click()
    await peek.getByText('Send a letter').waitFor()
    await w.keyboard.press('ArrowRight')
    await w.getByRole('dialog', { name: 'pricing-notes.md' }).getByText('Norway needs its own rate.').waitFor()
    await w.getByRole('button', { name: 'Keep at the top' }).click()
    await w.keyboard.press('Escape')
    await w.getByRole('dialog').waitFor({ state: 'detached' })
    await w.getByRole('region', { name: 'Kept' }).getByText('pricing-notes.md').waitFor()
  })
  await step('a shelf of your own is made, filled and kept', async () => {
    await btn('New shelf').click()
    await w.getByRole('textbox', { name: 'Name of the new shelf' }).fill('Launch')
    await w.keyboard.press('Enter')
    await w.getByText('This shelf is empty.', { exact: false }).waitFor()
    await btn(/^Launch/).click()
    for (const name of ['launch-plan.md', 'sales-chart.png', 'orders.csv']) await btn(new RegExp(`^${name.replace('.', '\\.')}`)).first().click({ modifiers: ['Meta'] })
    await w.getByText('3 chosen').waitFor()
    await shot('chosen')
    await w.getByRole('button', { name: /^Put on a shelf/ }).click()
    await w.getByRole('option', { name: 'Launch' }).click()
    await btn(/^Launch/).click()
    assert.equal((await names()).length, 3)
    assert.equal((await call('shelf') as any).shelves[0].paths.length, 3)
    await shot('own-shelf')
    await btn(/^Launch/).click()
  })
  await step('chosen files are copied without writing over anything', async () => {
    writeFileSync(join(out, 'orders.csv'), 'mine')
    await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, out)
    await btn(/^orders\.csv/).first().click({ modifiers: ['Meta'] })
    await btn('Copy to a folder').click()
    await w.getByText('Copied 1 file').waitFor()
    assert.deepEqual(readdirSync(out).sort(), ['orders 2.csv', 'orders.csv'])
  })
  await step('a cover can be dragged out', async () => {
    await app.evaluate(({ webContents }) => { for (const c of webContents.getAllWebContents()) c.startDrag = (item) => { (globalThis as any).dragged = item.files } })
    await w.locator('.cover').filter({ hasText: 'orders.csv' }).first().dispatchEvent('dragstart')
    for (let i = 0; i < 30 && !await app.evaluate(() => (globalThis as any).dragged); i++) await w.waitForTimeout(100)
    assert.deepEqual(await app.evaluate(() => (globalThis as any).dragged), [join(shop, 'orders.csv')])
  })
  await step('the list, small windows and arrow keys', async () => {
    await btn(/^launch-plan\.md/).first().focus()
    await w.keyboard.press('ArrowRight')
    assert.match(await w.evaluate(() => document.activeElement!.textContent!), /pricing-notes/)
    await w.getByRole('radio', { name: 'List' }).click()
    await both('list')
    await w.getByRole('radio', { name: 'Covers' }).click()
    await w.setViewportSize({ width: 760, height: 800 })
    await shot('small')
    assert.equal(await w.evaluate(() => { const e = document.querySelector('.shelf')!; return e.scrollWidth > e.clientWidth }), false)
    await w.setViewportSize({ width: 1440, height: 900 })
  })
  await step('Code is grouped by project', async () => {
    await w.getByRole('tab', { name: 'Code' }).click()
    await w.getByRole('region', { name: 'Shop' }).getByText('checkout.ts').waitFor()
    await both('code')
  })
  await step('a weekly task starts from an idea', async () => {
    await w.getByRole('tab', { name: 'Scheduled' }).click()
    await shot('scheduled-empty')
    await btn(/^Weekly review/).click()
    await btn('Day: Friday').waitFor()
    await btn('Save').click()
    await w.getByText(/^Fridays at 17:00/).waitFor()
    const [t] = await call('schedules') as any[]
    assert.equal(new Date(t.nextRun).getDay(), 5)
    await btn(/^Morning catch-up/).click(); await btn('How often: Weekdays').click(); await w.getByRole('option', { name: 'Every day' }).click(); await btn('Save').click()
    await w.locator('.ahead b').getByText('Morning catch-up').waitFor()
    await both('scheduled')
  })
  await step('asking about a file starts a chat with it attached', async () => {
    await w.getByRole('tab', { name: 'Files' }).click()
    await btn(/^orders\.csv/).first().click()
    await w.getByRole('dialog').getByRole('button', { name: 'Ask about this' }).click()
    await w.getByRole('button', { name: 'Remove orders.csv' }).waitFor()
    await shot('ask')
  })
  assert(existsSync(join(shop, 'orders.csv')))
  assert.deepEqual(errors, [])
  console.log('Shelf e2e passed', shots)
} finally { await app.close() }
