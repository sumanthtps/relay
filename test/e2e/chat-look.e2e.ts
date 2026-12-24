/// <reference lib="dom" />
import { _electron as electron, type Page } from 'playwright'
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import axe from 'axe-core'
import { RelayDb } from '../../src/core/db'

// The look of a chat: the strand of light, clean answers, the plan, the side, in dark and light.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-look-shots')
mkdirSync(shots, { recursive: true })
const data = realpathSync(mkdtempSync(join(tmpdir(), 'relay-look-')))
const work = join(data, 'Home papers')
mkdirSync(work)
writeFileSync(join(work, 'bills.csv'), 'month,units,rupees\n'.padEnd(400, 'dec,600,4500\n'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet' })
const now = Date.now()
const chat = (title: string, mode = 'auto') => {
  const s = db.createSession({ title, projectId: null, engine: 'claude', model: 'sonnet', mode, effort: 'high' } as never)
  db.updateSession(s.id, { permMode: 'auto' })
  db.kvSet(`cwd:session:${s.id}`, work)
  return s
}
const bill = chat('Electricity bill')
let t = now - 600_000
const asked = (content: string, meta = {}) => db.addMessage({ sessionId: bill.id, role: 'user', content, meta, createdAt: t += 1000 } as never)
const step = (kind: string, payload: object) => db.addEvent({ id: crypto.randomUUID(), sessionId: bill.id, subtaskId: null, kind, at: t += 1300, payload } as never)
asked('My electricity bill went from ₹2,940 to ₹4,500. A year of bills is in this file. What changed?', { files: [join(work, 'bills.csv')] })
const first = t += 500
for (const [id, tool, input] of [['a', 'Read', { file_path: 'bills.csv' }], ['b', 'Bash', { command: 'python3 compare.py' }], ['c', 'Bash', { command: 'python3 rates.py' }]] as const) {
  step('tool_call', { id, tool, input })
  step('tool_result', { id, content: 'ok' })
}
db.addMessage({ sessionId: bill.id, role: 'assistant', createdAt: first, content: 'Your bill rose by ₹1,560: **₹1,260 because you used more**, and ₹300 because of the higher rate above 500 units.\n\nYou used 600 units this time and 420 the time before, which is 43% more. The first 500 units cost ₹7 each, and the other 100 cost ₹10.\n\nLast December was much the same, at 585 units. So this looks like winter heating, not a faulty meter.', meta: { path: 'direct', engine: 'claude', model: 'sonnet', effort: 'high', endedAt: t } } as never)
const checked = chat('Second look')
db.addMessage({ sessionId: checked.id, role: 'user', content: 'How much more did I use?', meta: {} })
db.addMessage({ sessionId: checked.id, role: 'assistant', content: 'You used 600 units this time and 420 the time before, which is 43% more.', meta: { path: 'direct', engine: 'claude', model: 'sonnet', effort: 'high', second: { engine: 'codex', model: 'gpt-5.5', state: 'done', verdict: 'partly', summary: 'The units are right. The comparison is not like for like.', differences: ['“43% more” This bill covers 31 days and the last one 28. Per day, you used 29% more.'] } } })
const long = chat('Cheaper house')
db.addMessage({ sessionId: long.id, role: 'user', content: 'Find me a cheaper way to run the house. Compare solar, a heater timer and other plans.', meta: {} })
db.addMessage({ sessionId: long.id, role: 'assistant', content: '', meta: { kind: 'plan', planId: 'house' } })
const est = { claude: { low: 0, high: 1, confidence: 'high' }, codex: { low: 0, high: 1, confidence: 'high' } }
const row = (id: string, title: string, engine: string, model: string, effort: string, status: string, dependsOn: string[] = []) => ({ id, title, status, dependsOn, attempts: 1, resultSummary: '', assignment: { engine, model, effort }, estimate: est })
const plan = { id: 'house', sessionId: long.id, version: 1, title: 'A cheaper house', status: 'done', planningUsage: null, withinBudget: true, autoApprove: false, createdAt: now, rows: [
  row('a', 'Cost of solar panels', 'codex', 'gpt-5.5', 'low', 'done'), row('b', 'What a heater timer saves', 'claude', 'haiku', 'low', 'done'), row('c', 'Other electricity plans', 'codex', 'gpt-5.5', 'medium', 'done'), row('d', 'Compare them and write it up', 'claude', 'sonnet', 'medium', 'done', ['a', 'b', 'c'])] }
db.savePlan(plan as never)
chat('Names for the app', 'off')
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '-r', './test/e2e/helpers/no-ollama.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data } })
const win: Page = await app.firstWindow()
win.setDefaultTimeout(9000)
const errors: string[] = []
win.on('pageerror', (e) => errors.push(e.message))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const shot = async (n: string) => { await win.waitForTimeout(500); await win.screenshot({ path: join(shots, `look-${n}.png`) }) }
const open = async (name: string) => { await win.getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await win.locator('#composer').waitFor(); await win.waitForTimeout(250) }
const emit = (type: string, body: unknown) => app.evaluate(({ BrowserWindow }, m) => BrowserWindow.getAllWindows()[0]!.webContents.send('relay:event', m), { type, data: body })
const theme = async (v: string) => { await win.evaluate((x) => window.relay.call('saveSettings', { theme: x as never }), v); await win.waitForTimeout(350) }
// How many lit dots the strand has in the margin, and the colour of its bead.
const light = () => win.evaluate(() => {
  const cv = document.querySelector<HTMLCanvasElement>('.strand-light')!
  const col = document.querySelector('.strand')!.getBoundingClientRect()
  const k = cv.width / innerWidth
  const { data, width, height } = cv.getContext('2d')!.getImageData(Math.round((col.left) * k), 0, Math.round(50 * k), cv.height)
  let lit = 0, blue = 0, green = 0, warm = 0
  for (let i = 0; i < width * height; i++) {
    const [r, g, b, a] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, data[i * 4 + 3]!]
    if (a > 20) lit++
    if (a > 200 && b > r + 60 && b > g + 20) blue++
    if (a > 200 && g > r + 60) green++
    if (a > 200 && r > b + 60) warm++
  }
  return { lit, blue, green, warm }
})
const scan = async (name: string) => {
  await win.evaluate((source) => { if (!('axe' in window)) (0, eval)(source) }, axe.source)
  const bad = await win.evaluate(`axe.run('.app>main', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] }).then((r) => r.violations.map((v) => v.id + ': ' + v.nodes.slice(0, 3).map((n) => n.target + ' ' + (n.any[0]?.message ?? '')).join(' | ')))`) as string[]
  check(!bad.length, `${name}: easy to read ${bad.join(' ')}`)
}
try {
  await win.setViewportSize({ width: 1440, height: 880 })
  await win.getByText('Max + Plus').first().waitFor()
  await open('Electricity bill')
  check(await win.getByRole('button', { name: 'Read 1 file and ran 2 commands' }).count() === 1, 'the steps are one plain line')
  check(await win.locator('.answer-header').innerText().then((x) => !/Claude/.test(x) && /Sonnet/.test(x)), 'the answer names only its model')
  check(await win.locator('.pane').getByRole('tab').count() === 0, 'the side has no tabs')
  for (const h of ['Outputs', 'Can use', 'Knows']) check(await win.locator('.pane').getByRole('heading', { name: h }).isVisible(), `the side shows ${h}`)
  await win.waitForTimeout(900)
  const ready = await light()
  check(ready.lit > 400 && ready.green > 5, `the strand is lit and green when ready ${JSON.stringify(ready)}`)
  await shot('01-chat-dark'); await scan('dark')
  await theme('light'); await shot('02-chat-light'); await scan('light'); await theme('dark')

  // Ask about a phrase in a side chat.
  await win.evaluate(() => {
    const p = document.querySelector('.assistant-reply .md p')!
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let n: Text | null = null
    while (walk.nextNode()) if ((walk.currentNode as Text).data.includes('higher rate')) n = walk.currentNode as Text
    const r = document.createRange()
    r.setStart(n!, n!.data.indexOf('higher rate')); r.setEnd(n!, n!.data.indexOf(' units') + 6)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r)
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await win.getByRole('button', { name: 'Ask in side chat' }).click()
  await win.locator('.pane .quotes li').waitFor()
  check(await win.evaluate(() => CSS.highlights.has('side-words')), 'the phrase is marked in the answer')
  await win.waitForTimeout(700)
  await shot('03-side-dark')
  const sideBox = win.locator('.pane textarea')
  await sideBox.fill('Why is there a higher rate?'); await sideBox.press('Enter')
  await win.locator('.pane .md').waitFor()
  await win.waitForTimeout(600)
  await shot('04-side-answered'); await theme('light'); await shot('05-side-light'); await theme('dark')
  await win.getByRole('button', { name: 'Back to the panel' }).click()
  check(await win.locator('.pane').getByRole('button', { name: 'Side chat' }).isVisible(), 'back leaves the side chat one press away')
  for (const [name, seen] of [['Review', '.pane'], ['Logs', '.pane'], ['Usage', '.pane']] as const) {
    await win.locator('.pane').getByRole('button', { name: new RegExp(`^${name}`) }).click()
    check(await win.locator(`${seen} header b`).first().innerText() === name, `${name} opens in the side`)
    await win.getByRole('button', { name: 'Back to the panel' }).click()
  }

  await open('Second look')
  check(await win.evaluate(() => CSS.highlights.has('second-words')), 'only the words it disagrees with are marked')
  await shot('06-second-dark')
  await win.getByRole('button', { name: 'Leave it' }).click()
  check(!await win.evaluate(() => CSS.highlights.has('second-words')), 'leaving it clears the mark')

  await open('Cheaper house')
  await emit('plan', { ...plan, status: 'running', rows: plan.rows.map((r, i) => ({ ...r, status: ['running', 'running', 'pending', 'pending'][i] })) })
  await win.getByText('Three run together, then one.').waitFor()
  check(await win.locator('.ps[data-lane]').count() === 3, 'three steps have a line each')
  await win.waitForTimeout(700)
  check((await light()).blue > 5, 'running steps are blue')
  check((await light()).green === 0, 'the bead is not green while steps run')
  await shot('07-plan-dark'); await theme('light'); await shot('08-plan-light'); await theme('dark')
  await win.getByRole('button', { name: 'Four steps' }).click()
  check(await win.locator('.pane header b').innerText() === 'Task', 'the plan opens in the side')
  await win.getByRole('button', { name: 'Back to the panel' }).click()

  await open('Names for the app')
  const box = win.locator('#composer')
  await box.fill('ACTIVITY_TEST SLOW_3000 Pick a name'); await box.press('Enter')
  await win.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await win.waitForTimeout(900)
  check((await light()).blue > 5, 'the bead is blue while it works')
  await shot('09-working-dark')
  await win.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached' })
  await win.getByRole('button', { name: 'Steps: Direct' }).click()
  await shot('10-steps-menu')
  await win.getByRole('menuitemradio', { name: 'Auto' }).click()
  check(await win.getByRole('button', { name: 'Steps: Auto' }).isVisible(), 'the plan setting is one word')
  await win.getByRole('button', { name: 'Add images' }).click()
  await win.getByRole('menuitem', { name: 'Work until it’s done' }).click()
  check(await win.getByRole('dialog', { name: 'Finish line' }).waitFor().then(() => true, () => false), 'a goal starts from the + menu')
  await win.keyboard.press('Escape')
  await box.fill('And another'); await box.press('Enter')
  await win.waitForTimeout(500)
  await win.getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'detached' })
  await win.keyboard.press('Meta+e'); await win.locator('.folded li').first().waitFor(); await shot('11-fold-dark'); await win.keyboard.press('Meta+e')

  await win.getByRole('button', { name: /^New chat/ }).first().click()
  await win.locator('.home-box').waitFor()
  const home = win.locator('.home-box')
  check(await home.getByRole('radio').count() === 0 && await home.locator('.meter,.used-ring').count() === 0, 'Home keeps only what a first message needs')
  await home.getByTitle(/chat model/i).click()
  await home.getByRole('menuitemradio', { name: 'Medium', exact: true }).click()
  check(/Medium/.test(await home.getByTitle(/chat model/i).innerText()), 'effort is inside the model menu')
  await shot('13-home-model')
  await win.keyboard.press('Escape')
  await home.getByRole('button', { name: 'Add images' }).click()
  await shot('14-home-plus')
  await home.getByRole('menuitem', { name: /^Permissions:/ }).click()
  await home.getByRole('menuitemradio', { name: 'Ask' }).click()
  await home.getByRole('button', { name: 'Add images' }).click()
  check(await home.getByRole('menuitem', { name: 'Permissions: Ask' }).isVisible(), 'permissions are in the + menu')
  await win.keyboard.press('Escape')
  await shot('15-home')
  await open('Names for the app')

  await win.evaluate(() => window.relay.call('saveSettings', { motion: 'reduce' as never })); await win.waitForTimeout(500)
  check((await light()).lit > 100, 'the strand stays with less motion')
  await open('Electricity bill')
  await win.setViewportSize({ width: 1000, height: 760 }); await win.waitForTimeout(300)
  if (await win.getByRole('button', { name: 'Close pane' }).isVisible()) await win.getByRole('button', { name: 'Close pane' }).click()
  await shot('12-narrow')
  check(await win.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'nothing runs off the side')
} catch (e) {
  check(false, (e as Error).message.split('\n').slice(0, 3).join(' '))
  await shot('99-failed').catch(() => {})
}
check(!errors.length, `no page errors ${errors.slice(0, 3).join(' | ')}`)
await app.close()
