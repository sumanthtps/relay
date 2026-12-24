// The Settings window with fake providers: every page, its picture, search, putting things back, and what each control saves.
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'settings-'))
const shots = process.env.SHOTS || join(data, 'shots')
for (const dir of [shots, join(data, '.claude'), join(data, '.codex')]) mkdirSync(dir, { recursive: true })
const db = new RelayDb(join(data, 'relay.db'))
const now = Date.now()
db.saveSettings({ onboarded: true, theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.addLimitSnapshot('codex', '5-hour', 30, now + 3 * 3_600_000, true)
db.db.prepare('UPDATE limit_snapshot SET read_at = ?').run(now - 30 * 60_000)
db.close()
const learnt = () => {
  const d = new RelayDb(join(data, 'relay.db'))
  for (const [model, usd] of [['sonnet', 0.1], ['gpt-6.2-sol', 0.04]] as const) for (let i = 0; i < 12; i++) d.addOutcome(`p${i}/s1`, { group: 'edits', model, ok: true, usd })
  d.close()
}
learnt()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, FAKE_CODEX_USED: '70', HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud') } })
const w = await app.firstWindow(), errors: string[] = []
w.on('pageerror', (e) => errors.push(String(e)))
w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
w.setDefaultTimeout(8000)
await w.setViewportSize({ width: 1320, height: 880 })
const call = (name: string, ...args: unknown[]) => w.evaluate(([n, a]) => (window as any).relay.call(n, ...(a as unknown[])), [name, args] as const)
const settings = async () => ((await call('state')) as any).settings
const dia = async () => ((await call('diaState')) as any).settings
const until = async (test: () => Promise<boolean>, what: string) => { for (let i = 0; i < 60; i++) { if (await test()) return; await new Promise((r) => setTimeout(r, 50)) } throw Error(`Never happened: ${what}`) }
const set = w.getByRole('dialog', { name: 'Settings', exact: true })
const row = (name: string) => set.getByRole('group', { name, exact: true }).first()
const page = async (name: string) => { await set.locator('.st-nav').getByRole('button', { name, exact: true }).click(); await set.getByRole('region', { name, exact: true }).first().waitFor() }
const title = set.locator('.st-say h2')
const shot = async (name: string) => { await w.waitForTimeout(350); await w.screenshot({ path: join(shots, `${name}.png`) }) }
const PAGES = ['Permissions', 'Dia', 'Models', 'Plans', 'Local models', 'Connectors', 'You', 'Appearance', 'This Mac']

try {
  await w.getByRole('button', { name: /^New chat/ }).first().waitFor()
  await call('addMemory', 'Prefers TypeScript over JavaScript')
  await w.keyboard.press('Meta+,')
  await set.waitFor()

  await row('New chats start in').getByRole('button', { name: 'Full', exact: true }).click()
  await set.getByRole('heading', { name: 'Doesn’t ask' }).waitFor()
  const gate = set.locator('.st-gate li', { hasText: 'Push a secret' })
  await gate.getByText('Goes ahead').waitFor()
  await set.getByText('with no check for secrets').waitFor()
  await row('New chats start in').getByRole('button', { name: 'Auto', exact: true }).click()
  await gate.getByText('Asks, and waits').waitFor()
  await set.locator('.st-gate li', { hasText: 'Send a message' }).getByText('Asks, 30 s in a chat').waitFor()
  await w.waitForTimeout(400); await w.screenshot({ path: join(process.env.SHOTS ?? tmpdir(), 'permissions.png') })
  await row('An app can have its own rule').getByRole('button', { name: 'Open' }).click()
  await set.getByRole('tab', { name: 'Checkup' }).waitFor()
  await page('Permissions')
  await row('Work started by GitHub always asks').getByRole('button', { name: 'Rules' }).click()
  await w.getByRole('button', { name: 'Open a project first' }).waitFor()
  await w.screenshot({ path: join(process.env.SHOTS ?? tmpdir(), 'rules.png') })
  await w.keyboard.press('Meta+,'); await set.waitFor()
  await page('Permissions')
  await row('Start by themselves').getByRole('button', { name: 'After 30 s' }).click()
  await until(async () => (await settings()).autoApproveDelaySec === 30, 'the wait is saved')
  await row('Start by themselves').getByRole('button', { name: 'Never' }).click()
  await until(async () => (await settings()).autoApprove === false, 'never start is saved')

  // Dia asks before risky steps, unless the user turns it off and means it.
  await page('Dia')
  const risk = set.getByRole('checkbox', { name: 'Dia asks before risky steps' })
  assert.equal(await risk.isChecked(), true)
  await row('Asks before risky steps').locator('.sw').click()
  await set.getByText('She could send, pay or delete before you see it.').waitFor()
  assert.equal((await dia()).risk, true, 'nothing changes before the second press')
  await set.getByRole('button', { name: 'Keep on' }).click()
  await row('Asks before risky steps').locator('.sw').click()
  await set.getByRole('button', { name: 'Turn off', exact: true }).click()
  await until(async () => (await dia()).risk === false, 'asking is off')
  await row('Asks before risky steps').locator('.sw').click()
  await until(async () => (await dia()).risk === true, 'asking is on again')
  await row('Her model').getByRole('button', { name: /Sonnet/ }).click()
  await set.getByRole('heading', { name: /^Dia thinks with .*Sonnet/ }).waitFor()
  assert.equal((await dia()).model, 'sonnet')
  await row('If that plan runs out').getByRole('button', { name: /^Use .*Luna/ }).waitFor()
  const brief = set.getByRole('slider', { name: 'Brief' })
  await brief.press('ArrowRight')
  await until(async () => (await dia()).morning === '08:45', 'arrow keys move the brief')
  const box = (await brief.boundingBox())!
  await w.mouse.move(box.x + 22, box.y + 22); await w.mouse.down(); await w.mouse.move(box.x + 82, box.y + 22, { steps: 5 }); await w.mouse.up()
  await until(async () => (await dia()).morning > '09:00', 'dragging moves the brief')

  await page('Models')
  await set.getByRole('button', { name: 'Everyday edits' }).click()
  await set.getByRole('heading', { name: 'Which model for everyday edits?' }).waitFor()
  await set.locator('.st-node.r', { hasText: 'Luna' }).click()
  await until(async () => ((await call('jobModels')) as any[]).find((j) => j.id === 'edits').model === 'gpt-6-luna', 'edits go to Luna')
  await set.getByRole('button', { name: 'Everyday edits' }).click()
  await set.getByRole('button', { name: 'Let Thunder choose' }).click()
  await until(async () => ((await call('jobModels')) as any[]).every((j) => !j.yours), 'the choice goes back to Thunder')

  // Auto has compared two models. Nothing changes before the press, and it can be undone or forgotten.
  const model = async () => ((await call('jobModels')) as any[]).find((j) => j.id === 'edits').model
  assert.equal(await model(), 'sonnet')
  await set.getByText(/finished 12 of 12, for about 60% less than Sonnet/).waitFor()
  await set.getByText(/finished 12 of 12, for about/).scrollIntoViewIfNeeded()
  await shot('learn')
  await set.getByRole('button', { name: /^Use .*Sol/ }).click()
  await until(async () => (await model()) === 'gpt-6.2-sol', 'edits go to Sol after a yes')
  await set.getByRole('button', { name: 'Undo: Everyday edits' }).click()
  await until(async () => (await model()) === 'sonnet', 'undone')
  await row('Start learning again').getByRole('button', { name: 'Reset' }).click()
  await set.getByRole('button', { name: 'Forget', exact: true }).click()
  await set.getByText(/^From work done on this Mac/).waitFor()

  await page('Plans')
  await set.getByRole('heading', { name: /Codex runs out at/ }).waitFor()
  const low = set.getByRole('slider', { name: 'Drag the low line' })
  await low.press('ArrowUp')
  await until(async () => (await settings()).nearLimitPercent === 75, 'the low line moves')
  const wait = row('Carry on after a limit resets')
  assert.equal(await wait.getByRole('checkbox').isChecked(), true)
  await w.screenshot({ path: join(process.env.SHOTS ?? tmpdir(), 'plans.png') })
  await wait.locator('.sw').click()
  await until(async () => (await settings()).waitForReset === false, 'waiting for the reset is off')
  await wait.locator('.sw').click()
  await until(async () => (await settings()).waitForReset === true, 'and on again')
  const cap = set.getByRole('slider', { name: 'Claude credits, up to' })
  await cap.press('ArrowRight')
  await until(async () => (await settings()).creditCap.claude === 6, 'the credit limit is saved')
  assert.equal((await settings()).creditCap.codex, 100)

  await page('You')
  const instructions = set.getByRole('textbox', { name: 'Instructions' })
  await instructions.fill('Keep answers short.')
  await instructions.blur()
  await set.locator('.st-paper').getByText('Keep answers short.').waitFor()
  for (const file of ['.claude/CLAUDE.md', '.codex/AGENTS.md']) await until(async () => existsSync(join(data, file)) && readFileSync(join(data, file), 'utf8').includes('Keep answers short.'), `${file} has the instructions`)
  await set.getByRole('button', { name: 'Import', exact: true }).click()
  const bring = w.getByRole('dialog', { name: 'Import memory' })
  await bring.getByPlaceholder('Paste here').fill('- Likes tea')
  await bring.getByRole('button', { name: 'Import', exact: true }).click()
  await set.getByRole('button', { name: 'Forget: Likes tea' }).click()
  await set.getByRole('button', { name: 'Forget: Prefers TypeScript over JavaScript' }).click()
  await until(async () => !((await call('memories')) as any[]).length, 'forgotten')

  await page('Appearance')
  await set.getByRole('button', { name: 'teal' }).click()
  await w.locator('.app.accent-teal').waitFor()
  await row('Font').getByRole('button', { name: 'Serif' }).click()
  await until(async () => { const s = await settings(); return s.interfaceFont === 'serif' && s.responseFont === 'match' }, 'one font everywhere')
  await row('Font').getByRole('button', { name: 'System' }).click()

  await page('This Mac')
  await set.getByRole('heading', { name: 'The Mac stays awake until the work is done' }).waitFor()
  await row('Keep it awake while Thunder works').getByRole('button', { name: 'Never' }).click()
  await set.getByRole('heading', { name: 'The Mac sleeps, and the work stops' }).waitFor()
  await shot('mac-bar')
  await row('Thunder in the menu bar').getByRole('button', { name: 'Icon and % left' }).click()
  await until(async () => (await settings()).menuBar === 'number', 'the number beside the icon')
  await set.getByRole('button', { name: 'Delete', exact: true }).click()
  await set.getByText('Delete every chat, plan, memory and setting?').waitFor()
  await set.getByRole('button', { name: 'Keep', exact: true }).click()

  // Own words find a control, and it works right there.
  const find = set.getByRole('textbox', { name: 'Search settings' })
  for (const [words, name] of [['make it bigger', 'Size of everything'], ['stop my mac going to sleep', 'Keep it awake while Thunder works'], ['quiet hours', 'Quiet hours start'], ['gemma', 'Get a model for this Mac'], ['credits', 'Claude credits, up to']]) {
    await find.fill(words)
    await row(name).waitFor()
  }
  await find.fill('stop asking')
  await row('New chats start in').waitFor()
  await shot('search')
  await find.fill('zzqx')
  await set.getByRole('heading', { name: 'Nothing found' }).waitFor()
  await find.press('Escape')
  assert.equal(await find.inputValue(), '', 'Escape clears the search and leaves Settings open')

  await set.getByRole('button', { name: /changed by you$/ }).click()
  await set.getByRole('heading', { name: 'What you’ve changed' }).waitFor()
  await shot('changed')
  const backs = set.getByRole('button', { name: /^Put back:/ })
  for (let n = await backs.count(); n; n = await backs.count()) { await backs.first().click(); await until(async () => (await backs.count()) < n, 'one fewer') }
  await set.getByRole('heading', { name: 'Everything is as it came' }).waitFor()
  assert.equal((await dia()).morning, '08:30')
  assert.equal((await settings()).creditCap.claude, 5)

  for (const theme of ['dark', 'light']) {
    await call('saveSettings', { theme })
    await w.locator(`.app.${theme === 'dark' ? 'dk' : 'lt'}`).waitFor()
    for (const name of PAGES) {
      await page(name)
      if (name === 'Connectors') await set.getByRole('article').first().waitFor({ timeout: 20000 })
      if (name === 'Permissions') await w.waitForTimeout(1600)
      if (name === 'This Mac') await w.waitForTimeout(2400)
      const wide = await set.locator('.settings-body').evaluate((e) => e.scrollWidth - e.clientWidth)
      assert(wide <= 0, `${name} spills ${wide}px sideways`)
      await shot(`${theme}-${name.toLowerCase().replaceAll(' ', '-')}`)
    }
  }
  await w.setViewportSize({ width: 900, height: 720 })
  for (const name of PAGES) {
    await page(name)
    const wide = await set.locator('.settings-body').evaluate((e) => e.scrollWidth - e.clientWidth)
    assert(wide <= 0, `${name} spills ${wide}px sideways in a small window`)
  }
  await page('Plans'); await shot('small-plans')
  await page('Dia'); await shot('small-dia')
  // The same question in the chat whose work brought it.
  await w.setViewportSize({ width: 1320, height: 880 })
  await call('saveSettings', { theme: 'dark', autoApprove: true, autoApproveDelaySec: 0 })
  await w.keyboard.press('Escape')
  await set.waitFor({ state: 'detached' })
  learnt()
  await w.getByRole('button', { name: /^New chat/ }).first().click()
  await homeMode(w, 'on')
  await w.locator('#composer').fill('fix REL-1')
  await w.locator('#composer').press('Enter')
  const card = w.getByRole('region', { name: 'Model suggestion' })
  for (let i = 0; i < 100 && !(await card.count()); i++) { const ok = w.getByRole('button', { name: /^Allow once/ }).first(); if (await ok.count()) await ok.click({ timeout: 500 }).catch(() => undefined); await w.waitForTimeout(100) }
  await card.waitFor()
  await shot('learn-card')
  await card.getByRole('button', { name: /^Keep/ }).click()
  await card.waitFor({ state: 'detached' })
  assert.equal(await model(), 'sonnet')
  assert.deepEqual(errors, [])
  console.log('Settings: nine pages, pictures, risk switch, jobs, run-out times, credit limits, search and putting back all work')
} catch (error) {
  await w.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined)
  console.log(errors.slice(0, 5))
  throw error
} finally {
  await app.close()
  if (!process.env.SHOTS) rmSync(data, { recursive: true, force: true })
}
