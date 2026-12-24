/// <reference lib="dom" />
import assert from 'node:assert/strict'
import axe from 'axe-core'
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const data = mkdtempSync(join(tmpdir(), 'thunder-connectors-'))
const skill = (tool: string, name: string, about: string, body = 'Steps.') => {
  mkdirSync(join(data, tool, 'skills', name), { recursive: true })
  writeFileSync(join(data, tool, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${about}\n---\n\n${body}\n`)
}
for (const tool of ['.claude', '.agents']) skill(tool, 'tidy-notes', 'Turn rough notes into a clean page.')
skill('.claude', 'house-voice', 'How the team writes.', 'Write short.\nUse plain words.')
skill('.agents', 'house-voice', 'How the team writes.', 'Write short.\nUse British spelling.')
skill('.claude', 'release-check', 'Go through the list before a release.')
mkdirSync(join(data, '.claude/commands'), { recursive: true })
writeFileSync(join(data, '.claude/commands/standup.md'), '---\ndescription: Write the standup.\n---\nWrite it.')
const wiki = join(data, 'wiki.mjs')
writeFileSync(wiki, `import readline from 'node:readline'
for await (const line of readline.createInterface({ input: process.stdin })) {
  const m = JSON.parse(line)
  if (m.id === undefined) continue
  console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'wiki', version: '1' } } : { tools: [{ name: 'find' }, { name: 'read' }, { name: 'write' }] } }))
}`)
const folder = join(data, 'demo-site')
mkdirSync(folder)
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ onboarded: true, defaultModel: 'sonnet', defaultEngine: 'claude', theme: 'light', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') } as Parameters<RelayDb['saveSettings']>[0])
db.addProject(folder, 'Demo site')
const old = db.createSession({ projectId: null, title: 'Older chat', mode: 'off', model: 'sonnet', engine: 'claude', effort: 'low' } as Parameters<RelayDb['createSession']>[0])
const day = 86_400_000
const put = (kind: string, at: number, payload: object) => db.addEvent({ id: crypto.randomUUID(), sessionId: old.id, subtaskId: null, kind, at, payload } as Parameters<RelayDb['addEvent']>[0])
put('tool_call', Date.now() - 45 * day, { id: 'a', tool: 'Read', input: {} })
put('tool_call', Date.now() - 2 * day, { id: 'b', tool: 'mcp__claude_ai_Notion__search', input: {} })
put('tool_result', Date.now() - 2 * day, { id: 'b', content: 'x', chars: 40_000, isError: false })
put('tool_call', Date.now() - day, { id: 'c', tool: 'Skill', input: { skill: 'tidy-notes' } })
db.close()

const read = (file: string) => existsSync(join(data, file)) ? readFileSync(join(data, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
const app = await electron.launch({
  args: ['-r', './test/e2e/helpers/quiet.cjs', '.'],
  env: { ...process.env, HOME: data, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'profile'), FAKE_CONNECTORS: '1', FAKE_SKILLS: '1', FAKE_MCP_LOG: join(data, 'mcp.log'), FAKE_ARGS_LOG: join(data, 'args.log') }
})
try {
  // The browser, Finder and the Bin stay out of this.
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { opened: string[]; binned: string[] }
    g.opened = []; g.binned = []
    shell.openExternal = async (url) => { g.opened.push(url) }
    shell.showItemInFolder = () => {}
    shell.trashItem = async (path) => { g.binned.push(path); process.getBuiltinModule('node:fs').rmSync(path, { recursive: true, force: true }) }
  })
  const win = await app.firstWindow()
  const errors: string[] = []
  win.on('pageerror', (e) => errors.push(e.message))
  win.setDefaultTimeout(8000)
  await win.setViewportSize({ width: 1440, height: 1000 })
  const settings = win.getByRole('dialog', { name: 'Settings', exact: true })
  const openPage = async () => {
    await win.getByRole('complementary', { name: 'Navigation and chats' }).waitFor()
    await win.keyboard.press('Meta+,')
    await settings.getByRole('button', { name: 'Connectors', exact: true }).click()
  }
  const row = (name: string) => settings.getByRole('article', { name, exact: true })
  const via = (name: string, tool: string) => row(name).getByRole('button', { name: new RegExp(`^${name} in ${tool} `) })
  const state = async (name: string, tool: string, want: string) => {
    for (let i = 0; i < 100 && await via(name, tool).getAttribute('data-s') !== want; i++) await win.waitForTimeout(50)
    assert.equal(await via(name, tool).getAttribute('data-s'), want, `${name} in ${tool}`)
  }
  const says = (text: string | RegExp) => win.locator('.toast').getByText(text).waitFor()
  const step = (n: string) => console.log('ok', n)
  const shot = async (n: string) => { await win.waitForTimeout(900); await win.screenshot({ path: join(data, `${n}.png`) }) }
  const audit = async (where: string) => {
    await win.waitForTimeout(700)
    const bad = await win.evaluate(async () => {
      const report = await (window as unknown as { axe: typeof axe }).axe.run('.cn', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
      return report.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.failureSummary}`).join(' | ')}`)
    })
    assert.deepEqual(bad, [], where)
    assert.equal(await win.evaluate(() => { const c = document.querySelector('.cn')!.closest('.settings-body')!; return c.scrollWidth - c.clientWidth }), 0, `${where} is too wide`)
  }
  const tab = (name: string) => settings.getByRole('tab', { name: new RegExp(`^${name}`) }).click()

  await openPage()
  await state('Slack', 'Claude', 'on')
  await state('Slack', 'Codex', 'on')
  await state('docs-server', 'Claude', 'auth')
  await win.evaluate(axe.source)
  await audit('Apps, light')
  await shot('apps-light')
  step('apps')

  await via('Slack', 'Claude').click()
  await state('Slack', 'Claude', 'off')
  await says('Slack is off in Claude')
  await win.getByRole('button', { name: 'Undo', exact: true }).click()
  await state('Slack', 'Claude', 'on')
  await via('Notion', 'Claude').click()
  await state('Notion', 'Claude', 'off')
  step('off and undo')

  // Signing in, connecting one tool after the other, and coming back from the web.
  await row('docs-server').getByRole('button', { name: 'Sign in', exact: true }).click()
  await says(/docs-server/)
  assert.deepEqual(read('mcp.log').at(-1), ['claude', 'mcp', 'login', 'docs-server'])
  await row('GitHub').getByRole('button', { name: 'Connect GitHub', exact: true }).click()
  await row('GitHub').getByText(/for Codex on the page that opened/).waitFor()
  const urls = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  assert.deepEqual(await urls(), ['https://chatgpt.com/plugins'])
  assert(read('mcp.log').some((c) => c.join(' ').includes('mcp add-json') && c.join(' ').includes('github')))
  await shot('connecting')
  await row('GitHub').getByRole('button', { name: 'Cancel', exact: true }).click()
  await row('GitHub').getByRole('button', { name: 'Connect GitHub', exact: true }).waitFor()
  await row('Stripe').getByText('Not confirmed for Codex yet.').waitFor()
  step('connect')

  await row('docs-server').getByRole('button', { name: /^docs-server(?! in)/ }).click()
  await row('docs-server').getByRole('button', { name: 'Remove', exact: true }).click()
  await row('docs-server').getByText(/Remove docs-server from Claude\?/).waitFor()
  await row('docs-server').getByRole('button', { name: 'Remove', exact: true }).click()
  await says('docs-server is removed')
  assert.deepEqual(read('mcp.log').at(-1), ['claude', 'mcp', 'remove', '--scope', 'user', 'docs-server'])
  step('remove')

  await settings.getByRole('button', { name: 'Add MCP server', exact: true }).click()
  const form = settings.getByRole('form', { name: 'Add MCP server' })
  await form.getByLabel('Address or command').fill('http://plain.example.org')
  await form.getByRole('button', { name: 'Check it first' }).click()
  await form.getByRole('alert').getByText(/https:/).waitFor()
  await form.getByLabel('Address or command').fill(`node ${wiki}`)
  await form.getByLabel('Name', { exact: true }).fill('team-wiki')
  const before = read('mcp.log').length
  await form.getByRole('button', { name: 'Check it first' }).click()
  await form.getByText('It answers. 3 tools.').waitFor()
  assert.equal(read('mcp.log').length, before)
  await audit('Add MCP server')
  await shot('add-server')
  await form.getByRole('button', { name: 'Add it', exact: true }).click()
  await says('team-wiki is added')
  assert.deepEqual(read('mcp.log').slice(before).map((c) => c[0]), ['claude', 'codex'])
  step('add a server')

  await row('Slack').getByRole('button', { name: /^Slack(?! in)/ }).click()
  await row('Slack').getByRole('radio', { name: 'Always ask first' }).click()
  await says('Slack always asks first')
  await row('Slack').getByRole('button', { name: /^Model that uses it:/ }).click()
  await row('Slack').getByRole('option', { name: /6\.2.*Sol/i }).click()
  await row('Slack').getByRole('checkbox', { name: 'Demo site' }).click()
  await row('Slack').getByText('Off in Demo site').waitFor()
  await audit('an open app')
  await shot('app-open')
  step('rules, model and projects')

  // Drag Slack from Both to the Claude side.
  const tile = settings.locator('.cn-tile', { hasText: 'Slack' })
  await tile.scrollIntoViewIfNeeded()
  await win.waitForTimeout(900)
  const box = (await tile.boundingBox())!
  const stage = (await settings.locator('.cn-stage').boundingBox())!
  await win.mouse.move(box.x + box.width / 2, box.y + 15)
  await win.mouse.down()
  await win.mouse.move(stage.x + stage.width * 0.3, stage.y + 100, { steps: 6 })
  await win.mouse.move(stage.x + stage.width * 0.1, stage.y + 100, { steps: 6 })
  await win.mouse.up()
  await state('Slack', 'Codex', 'off')
  await says('Slack works only in Claude')
  await win.getByRole('button', { name: 'Undo', exact: true }).click()
  await state('Slack', 'Codex', 'on')
  step('drag')

  await tab('Skills')
  await row('tidy-notes').waitFor()
  await row('house-voice').getByRole('button', { name: 'Choose' }).click()
  await row('house-voice').getByText('Use British spelling.').waitFor()
  await audit('Skills, light')
  await shot('skills-light')
  await row('house-voice').getByRole('button', { name: 'Use this one in both' }).last().click()
  await says(/Both now use Codex’s copy/)
  assert.match(readFileSync(join(data, '.claude/skills/house-voice/SKILL.md'), 'utf8'), /British/)
  await via('release-check', 'Codex').click()
  await says('release-check works in both')
  assert(existsSync(join(data, '.agents/skills/release-check/SKILL.md')))
  await row('tidy-notes').getByRole('button', { name: /^tidy-notes(?! in)/ }).click()
  await row('tidy-notes').getByRole('radio', { name: 'Only when I ask' }).click()
  await says('Claude waits until you type /tidy-notes')
  await row('tidy-notes').getByRole('button', { name: 'Read it' }).click()
  await row('tidy-notes').getByText(/Turn rough notes/).last().waitFor()
  await settings.getByRole('button', { name: 'Make your own' }).click()
  const maker = settings.getByRole('form', { name: 'Make your own' })
  await maker.getByRole('button', { name: 'Write it', exact: true }).click()
  await maker.getByRole('alert').getByText('Say what it should do.').waitFor()
  await maker.getByLabel('What should it do?').fill('Turn my week into three lines')
  await audit('Make your own')
  await shot('make')
  await maker.getByRole('button', { name: 'Write it', exact: true }).click()
  await maker.getByLabel('Instructions').waitFor()
  assert.match(await maker.getByLabel('Instructions').inputValue(), /three lines/)
  assert(!existsSync(join(data, '.agents/skills/week-in-three')), 'nothing is saved before it is read')
  await audit('Read it first')
  await shot('make-read')
  await maker.getByLabel('Name', { exact: true }).fill('tidy-notes')
  await maker.getByRole('button', { name: 'Save', exact: true }).click()
  await maker.getByRole('alert').getByText(/already have a skill/).waitFor()
  await maker.getByLabel('Name', { exact: true }).fill('week-in-three')
  await maker.getByRole('button', { name: 'Save', exact: true }).click()
  await says('week-in-three is ready')
  await state('week-in-three', 'Claude', 'on')
  await state('week-in-three', 'Codex', 'on')
  await settings.getByRole('button', { name: 'Make your own' }).click()
  await maker.getByRole('radio', { name: 'Command' }).click()
  await maker.getByLabel('What should it do?').fill('Turn my week into three lines')
  await maker.getByRole('button', { name: 'Write it', exact: true }).click()
  await maker.getByLabel('Name', { exact: true }).fill('my-week')
  await maker.getByRole('button', { name: 'Save', exact: true }).click()
  await says('my-week is ready')
  assert(existsSync(join(data, '.claude/commands/my-week.md')) && existsSync(join(data, '.codex/prompts/my-week.md')))

  // One search box, no refresh button. Something added outside Thunder shows up by itself on coming back.
  assert.equal(await settings.locator('.cn').getByRole('searchbox').count(), 1)
  assert.equal(await settings.locator('.cn').getByRole('button', { name: /check again|refresh|check for updates/i }).count(), 0)
  skill('.claude', 'from-outside', 'Added in a terminal.')
  await win.evaluate(() => { const real = Date.now; Date.now = () => real() + 60_000; window.dispatchEvent(new Event('focus')); Date.now = real })
  await row('from-outside').waitFor()
  step('skills')

  await tab('Checkup')
  await settings.getByRole('heading', { name: /Not used in 30 days/ }).waitFor()
  await audit('Checkup, light')
  await shot('checkup-light')
  const sw = settings.getByRole('switch', { name: 'release-check', exact: true })
  assert.equal(await sw.getAttribute('aria-checked'), 'true')
  await settings.getByRole('button', { name: /^Turn off (all \d+|it)$/ }).click()
  await says(/turned off/)
  await settings.locator('.cn-sw[aria-label="release-check"][aria-checked=false]').waitFor()
  await settings.getByText('Nothing is wasted. Everything that is on gets used.').waitFor()
  step('checkup')

  await win.evaluate(() => { document.querySelector('.app')!.classList.replace('lt', 'dk') })
  await audit('Checkup, dark')
  await shot('checkup-dark')
  await tab('Skills'); await audit('Skills, dark'); await shot('skills-dark')
  await settings.getByRole('button', { name: 'Make your own' }).click(); await audit('Make your own, dark'); await shot('make-dark')
  await tab('Apps'); await audit('Apps, dark'); await shot('apps-dark')
  await win.setViewportSize({ width: 620, height: 900 })
  await audit('Apps, narrow'); await shot('apps-narrow')
  await tab('Skills'); await audit('Skills, narrow'); await shot('skills-narrow')
  await settings.getByRole('button', { name: 'Make your own' }).click(); await audit('Make your own, narrow'); await shot('make-narrow')
  await tab('Checkup'); await audit('Checkup, narrow'); await shot('checkup-narrow')
  await win.setViewportSize({ width: 1440, height: 1000 })
  step('dark and narrow')

  // Off means the tool never hears of it. Asking for it brings the offer.
  await win.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })
  await win.getByRole('button', { name: /^New/ }).first().click()
  await homeMode(win, 'off')
  const composer = win.locator('#composer')
  await composer.fill('Say hello')
  await composer.press('Enter')
  await win.getByText(/echo\[.*Say hello/).waitFor()
  const sent = read('args.log').filter((c) => c[0] === 'claude').at(-1).join(' ')
  assert.match(sent, /mcp__claude_ai_Notion/)
  assert.match(sent, /"release-check":"off"/)
  assert.match(sent, /"tidy-notes":"user-invocable-only"/)
  await composer.fill('Find the launch page in Notion')
  await composer.press('Enter')
  const offer = win.getByRole('region', { name: 'Notion is off' })
  await offer.waitFor()
  await shot('offer')
  await offer.getByRole('button', { name: 'Turn it on' }).click()
  await win.locator('.assistant-reply').getByText(/Find the launch page in Notion/).waitFor()
  await offer.waitFor({ state: 'hidden' })
  assert.equal(await win.getByText('Find the launch page in Notion', { exact: true }).count(), 1)
  assert.doesNotMatch(read('args.log').filter((c) => c[0] === 'claude').at(-1).join(' '), /disallowedTools \S*claude_ai_Notion/)
  assert.deepEqual(errors, [])
  console.log('Connectors page passed', data)
} catch (e) {
  await (await app.firstWindow()).screenshot({ path: join(data, 'failed.png') }).catch(() => {})
  console.log('FAILED, see', data)
  throw e
} finally {
  await app.close()
}
