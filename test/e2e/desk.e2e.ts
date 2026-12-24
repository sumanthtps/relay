/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { RelayDb } from '../../src/core/db'

// Files beside the chat, tidying, and skills. The home folder and the network are stand-ins.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-desk-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-desk-'))
const papers = join(data, 'Home papers')
mkdirSync(join(papers, 'Letters'), { recursive: true })
for (const f of ['bill dec.pdf', 'bill nov (1).pdf', 'scan_0041.pdf', 'heater warranty.pdf', 'tickets.pdf', 'untitled.txt', 'bills.csv']) writeFileSync(join(papers, f), 'x')
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet' })
const past = (days: number, text: string) => {
  const s = db.createSession({ title: text.slice(0, 30), projectId: null, engine: 'claude', model: 'sonnet', mode: 'direct', effort: 'medium' } as never)
  db.addMessage({ id: randomUUID(), sessionId: s.id, role: 'user', content: text, meta: null, createdAt: Date.now() - days * 86_400_000 } as never)
}
past(62, 'Put October’s electricity bill in the sheet')
past(31, 'Put November’s electricity bill in the sheet')
const chat = db.createSession({ title: 'Home papers', projectId: null, engine: 'claude', model: 'sonnet', mode: 'direct', effort: 'medium' } as never)
db.kvSet(`cwd:session:${chat.id}`, papers)
db.close()

const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data } })
await app.evaluate(({ shell }) => {
  const w = globalThis as any
  w.binned = []
  shell.trashItem = async (p: string) => { w.binned.push(p); process.getBuiltinModule('node:fs').rmSync(p, { recursive: true }) }
  w.asked = []
  w.fetch = async (u: string) => {
    w.asked.push(String(u))
    if (u.includes('/api/search')) return Response.json({ skills: [{ source: 'paperwork-lab/skills', skillId: 'home-budget', name: 'home-budget', installs: 41000 }, { source: 'quickfix/tools', skillId: 'bill-sorter', name: 'bill-sorter', installs: 310 }] })
    if (u.includes('/audit')) return Response.json(u.includes('home-budget') ? { 'home-budget': { ath: { risk: 'safe' }, socket: { risk: 'safe' }, snyk: { risk: 'low' } } } : { 'bill-sorter': { ath: { risk: 'safe' }, snyk: { risk: 'high' } } })
    if (u.includes('/commits/')) return new Response('b'.repeat(40))
    if (u.includes('/git/trees/')) return Response.json({ tree: ['home-budget', 'bill-sorter'].map((n) => ({ path: `skills/${n}/SKILL.md`, type: 'blob', mode: '100644', size: 200 })).concat({ path: 'skills/bill-sorter/fetch.sh', type: 'blob', mode: '100755', size: 20 }) })
    if (u.includes('raw.githubusercontent')) return new Response('---\nname: home-budget\ndescription: Turns bills into a monthly sheet\n---\n\nRead each bill the person gives you.\nList the date, the seller and the amount.\nWrite one sheet, with a total for each month.\nAsk before you guess a missing amount.\n')
    throw new Error('no network in tests')
  }
})
const win = await app.firstWindow()
win.setDefaultTimeout(9000)
const errors: string[] = []
win.on('pageerror', (e) => errors.push(e.message))
await win.setViewportSize({ width: 1440, height: 880 })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const sees = (l: ReturnType<typeof win.locator>, m: string) => l.first().waitFor().then(() => check(true, m), () => check(false, m))
const shot = (n: string) => win.screenshot({ path: join(shots, `${n}.png`) })
const box = win.locator('#composer')
const say = async (t: string) => { await box.fill(t); await box.press('Enter') }
const idle = () => win.waitForFunction(() => !document.querySelector('[aria-label="Stop"], [aria-label^="Stop "]'), undefined, { timeout: 9000 }).then(() => win.waitForTimeout(350))
const pane = win.locator('.files-pane')
const W = (tool: string, args: object) => `WEB[${tool} ${JSON.stringify(args)}]`

try {
  await win.getByText('Max + Plus').first().waitFor()
  await win.getByRole('button', { name: /^Home papers/ }).first().click()
  await box.waitFor()
  await win.getByRole('button', { name: 'Files', exact: true }).click()
  await sees(pane.getByText('bill dec.pdf'), 'the folder is beside the chat')
  await shot('01-files')
  await pane.getByLabel('Find a file').fill('warranty')
  await win.waitForTimeout(500)
  check(await pane.locator('.files-list li').count() === 1, 'finds a file by name')
  await pane.getByRole('button', { name: 'Ask about heater warranty.pdf' }).click()
  await sees(win.locator('.composer, form, main').getByText('heater warranty.pdf'), 'a file goes on the message')
  await pane.getByLabel('Find a file').fill('')
  await say('what is this')
  await idle()

  await say(`REPLY[Here is how I would sort Home papers. **Nothing has moved yet.**]END ${W('plan_tidy', { moves: [{ from: 'bill dec.pdf', to: 'Bills/bill dec.pdf' }, { from: 'bill nov (1).pdf', to: 'Bills/bill nov.pdf' }, { from: 'scan_0041.pdf', to: 'Bills/Water bill, March.pdf' }, { from: 'heater warranty.pdf', to: 'Flat/heater warranty.pdf' }, { from: 'tickets.pdf', to: 'Travel/tickets.pdf' }, { from: 'untitled.txt', to: 'Not sure/untitled.txt' }] })}`)
  await sees(pane.getByText('Nothing has moved yet'), 'the plan is shown first')
  await idle()
  check(existsSync(join(papers, 'bill dec.pdf')), 'nothing has moved')
  await pane.getByRole('button', { name: /^Folder for untitled.txt:/ }).click()
  await pane.getByRole('option', { name: 'Travel' }).click()
  await win.waitForTimeout(500)
  await shot('02-plan')
  await pane.getByRole('button', { name: 'Move them' }).click()
  await sees(pane.getByText('Moved 6 files'), 'moves on a yes')
  check(existsSync(join(papers, 'Travel/untitled.txt')) && existsSync(join(papers, 'Bills/Water bill, March.pdf')), 'as changed by hand')
  await shot('03-moved')
  await pane.getByRole('button', { name: 'Undo' }).click()
  await pane.getByText('Moved 6 files').waitFor({ state: 'detached' })
  check(existsSync(join(papers, 'untitled.txt')) && !existsSync(join(papers, 'Bills')) && readdirSync(papers).length === 8, 'undo puts it all back')

  await say(W('bin_files', { paths: ['tickets.pdf'] }))
  await sees(win.locator('.asks').getByText('tickets.pdf'), 'deleting asks first')
  await shot('04-bin')
  check(existsSync(join(papers, 'tickets.pdf')), 'and waits')
  await win.locator('.asks').getByRole('button', { name: /^(Allow|Yes|Move to the Bin)/ }).first().click()
  await idle()
  const binned = await app.evaluate(() => (globalThis as any).binned as string[])
  check(binned.length === 1 && binned[0]!.endsWith('tickets.pdf'), 'and goes to the Bin')

  await say(`REPLY[**home-budget** fits. It turns bills into a monthly sheet.]END ${W('find_skill', { words: 'monthly budget from bills' })}`)
  await sees(win.locator('.skill-cards').getByText('home-budget'), 'skills are shown to choose from')
  await idle()
  check(await win.getByRole('button', { name: 'Add', exact: true }).count() === 0, 'cannot be added unread')
  await win.locator('.skill-cards li').nth(1).getByRole('button', { name: 'Read it' }).click()
  await sees(win.getByText('It can run 1 script: fetch.sh'), 'points out a script')
  await win.locator('.skill-cards li').nth(1).getByRole('button', { name: 'Close' }).click()
  await win.locator('.skill-cards li').first().getByRole('button', { name: 'Read it' }).click()
  await win.getByRole('button', { name: 'Add', exact: true }).waitFor()
  await win.locator('.skill-cards').scrollIntoViewIfNeeded()
  await win.getByRole('button', { name: 'Add', exact: true }).scrollIntoViewIfNeeded()
  await shot('05-skill')
  await win.getByRole('button', { name: 'Add', exact: true }).click()
  await sees(win.locator('.skill-cards').getByText('Added', { exact: true }), 'adds it')
  check(existsSync(join(data, '.agents/skills/home-budget/SKILL.md')) && lstatSync(join(data, '.claude/skills/home-budget')).isSymbolicLink(), 'one copy, for both')

  await win.getByRole('button', { name: /^New/ }).first().click()
  await say('Put December’s electricity bill in the sheet')
  await idle()
  await sees(win.getByText('You have asked for this three times'), 'notices a habit')
  await win.waitForTimeout(1200)
  await shot('06-repeat')
  const before = await app.evaluate(() => (globalThis as any).asked.length as number)
  await win.getByRole('button', { name: 'Not now' }).click()
  await win.locator('.repeat-card').waitFor({ state: 'detached' })
  check(await app.evaluate(() => (globalThis as any).asked.length as number) === before, 'nothing was sent to notice it')
  check(await win.getByRole('button', { name: 'Speak', exact: true }).count() === 1, 'the microphone is on the message box')
  await box.fill('SLOW what does the heater cost')
  await win.getByRole('button', { name: 'Ask in the background' }).click()
  await sees(win.locator('.behind').getByText('what does the heater cost'), 'runs in the background')
  await shot('07-background')
  check(await box.inputValue() === '' && await box.isEnabled(), 'the box is free')
  await win.locator('.side-note').waitFor({ timeout: 15000 }).then(() => check(true, 'its answer comes back here'), () => check(false, 'its answer comes back here'))
  await app.evaluate(({ app }, p) => { app.emit('open-file', { preventDefault() {} }, p) }, join(papers, 'bills.csv'))
  await sees(win.getByText('bills.csv'), 'a file opened from Finder starts a chat')
} catch (e) {
  check(false, (e as Error).message)
  await shot('99-failed')
}
check(!errors.length, `no page errors ${errors.join(' | ')}`)
await app.close()
