/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import axe from 'axe-core'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'thunder-a11y-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ theme: 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
db.addProject(home, 'sample-project')
db.close()
const app = await electron.launch({ args: ['-r', resolve('test/e2e/helpers/quiet.cjs'), '.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile'), FAKE_DIA: '1' } })
await app.evaluate(() => {
  const request = globalThis.fetch
  globalThis.fetch = async (input, options) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('http://127.0.0.1:11434')) return request(input, options)
    return Response.json(url.endsWith('/api/tags') ? { models: [{ name: 'test-model:3b', size: 2e9, capabilities: ['completion'] }] } : { models: [] })
  }
})
const w = await app.firstWindow()
w.setDefaultTimeout(5500)
const shots = process.env.SHOTS ?? home
mkdirSync(shots, { recursive: true })
const errors: string[] = []
w.on('pageerror', e => errors.push(e.message))
const click = (name: string) => w.getByRole('button', { name, exact: true }).first().click()
async function scan(name: string) {
  // Measure words once they have arrived. Endless animations are left running.
  await w.evaluate(async () => {
    for (let still = 0, tries = 0; still < 3 && tries < 40; tries++) {
      await new Promise((r) => setTimeout(r, 50))
      still = document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity) ? 0 : still + 1
    }
  })
  await w.waitForTimeout(260)
  const results = await w.evaluate(async () => {
    const report = await (window as unknown as Window & { axe: typeof axe }).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] } })
    return report.violations.map(v => [v.id, v.nodes.map(n => [n.target.join(' '), n.failureSummary, n.html.slice(0,140)])] as const)
  })
  await w.screenshot({ path: join(shots, name + '.png'), animations:'disabled' })
  console.log(name, results.map(([id, nodes]) => id + ':' + nodes.length).join(' '))
  for (const [id, nodes] of results) errors.push(name + ' ' + id + ' ' + JSON.stringify(nodes))
}
console.log('Shots',shots)
try {
  await w.setViewportSize({width:1280,height:800})
  await w.getByText('Welcome to Thunder').waitFor()
  await w.evaluate(axe.source)
  await scan('welcome')
  await click('Start')
  await w.locator('#composer').waitFor()
  await scan('chat')
  const composer = w.locator('#composer')
  await composer.focus()
  const outline = () => composer.evaluate((input) => {
    const ring = getComputedStyle(input.closest('.composer-card')!, '::after')
    return { background: ring.backgroundImage, animation: ring.animationName }
  })
  assert.match((await outline()).background, /linear-gradient/)
  assert.equal((await outline()).animation, 'composer-heartbeat')
  await w.screenshot({ path: join(shots, 'composer-focus.png'), animations: 'disabled' })
  await w.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal((await outline()).animation, 'none')
  await w.emulateMedia({ reducedMotion: 'no-preference' })
  await w.keyboard.press('Shift+Tab')
  assert(!await composer.evaluate(e => e === document.activeElement), 'Shift+Tab should leave the composer')
  await w.getByRole('radio', { checked: true }).first().press('ArrowRight')
  await w.getByRole('radio', { name: 'On', checked: true }).waitFor()
  await w.getByRole('radio', { name: 'Off' }).click()
  await composer.fill('TABLE')
  await composer.press('Enter')
  await w.locator('table').first().waitFor()
  await scan('reply')
  await w.getByTitle(/Chat model|Planner and chat model/).first().click()
  await scan('models')
  await w.keyboard.press('ArrowDown')
  assert(await w.locator('[role=menuitemradio]:focus').count())
  await w.keyboard.press('Escape')
  await click('Search')
  await scan('search')
  await w.keyboard.press('Tab')
  assert(await w.locator('dialog :focus').count())
  await w.keyboard.press('Escape')
  await click('Open browser')
  await scan('browser')
  await click('Close browser')
  await w.getByRole('button',{name:/account and settings/}).click()
  await w.getByRole('menuitem',{name:'Settings'}).click()
  const settings = w.getByRole('dialog',{name:'Settings',exact:true})
  for (const item of await settings.locator('nav button').allTextContents()) {
    await settings.getByRole('button',{name:item,exact:true}).first().click()
    await scan('settings-'+item)
    if (item === 'Models') {
      await settings.getByRole('button',{name:/Starts with/}).first().click()
      await scan('model-options')
      await w.keyboard.press('Escape')
    }
    if (item === 'You') {
      await settings.getByRole('button', {name:'Open',exact:true}).click()
      await scan('memory')
      await w.keyboard.press('Escape')
      await settings.getByRole('button', {name:'Open',exact:true}).waitFor()
      assert.equal(await w.locator('dialog[open]').count(), 1)
    }
    if (item === 'Appearance') {
      await settings.getByRole('button',{name:'teal',exact:true}).click()
      await w.locator('.app.accent-teal').waitFor()
      assert.equal(await w.locator('.app').evaluate((el) => getComputedStyle(el).accentColor), 'rgb(129, 216, 214)')
      const size = settings.getByRole('slider',{name:'Size of everything'})
      await size.focus()
      await w.keyboard.press('ArrowRight')
      await w.waitForFunction(() => (document.body.style as unknown as { zoom: string }).zoom === '1.05')
      assert(await size.evaluate(e => e === document.activeElement), 'the slider keeps the keyboard')
      await w.keyboard.press('ArrowLeft')
      await w.waitForFunction(() => ['', '1'].includes((document.body.style as unknown as { zoom: string }).zoom))
    }
  }
  await w.keyboard.press('Escape')
  assert(await w.getByRole('button',{name:/account and settings/}).evaluate(e => e === document.activeElement))
  await w.getByText('sample-project',{exact:true}).first().click()
  await scan('project')
  await w.getByRole('button',{name:'Brief, files and instructions'}).click()
  await scan('project-brief')
  await w.getByRole('button', { name: 'Open full chat' }).click()
  await w.getByRole('tab',{name:'Context'}).click()
  await scan('context')
  await w.getByRole('tab',{name:'Context'}).press('End')
  await w.getByRole('tab',{name:'Logs',selected:true}).waitFor()
  await scan('logs')
  await w.getByRole('tab',{name:'Review'}).click()
  await scan('review-pane')
  await click('Project settings')
  await scan('project-settings')
  await w.keyboard.press('Escape')
  await w.setViewportSize({width:960,height:620})
  for (const page of ['Projects','Code review','Dia','My Assistant','Taxila']) {
    await click(page)
    await scan(page)
  }
  for (const name of await w.getByRole('tab').allTextContents()) {
    await w.getByRole('tab',{name,exact:true}).first().click()
    await scan(name)
    if (name === 'Artifacts') {
      await click('Sort: Newest first')
      await scan('artifact-sort')
      await w.keyboard.press('Escape')
    }
  }
  await w.getByRole('button',{name:/account and settings/}).click(); await w.getByRole('menuitem',{name:'Light mode'}).click()
  await w.locator('.lt').waitFor()
  assert.equal(await w.locator('.app').evaluate((el) => getComputedStyle(el).accentColor), 'rgb(23, 108, 112)')
  await w.getByTitle('New chat ⌘N').click()
  await scan('light-home')
  await w.getByRole('textbox', { name: 'Message', exact: true }).fill('hello')
  await w.getByRole('textbox', { name: 'Message', exact: true }).press('Enter')
  await w.getByText(/echo\[.*hello/).first().waitFor()
  await scan('light-chat')
  await click('Shared memory')
  await scan('shared-memory')
  await click('Close memory')
  await w.keyboard.press('Meta+,')
  for (const item of ['Permissions','Dia','Models','Plans','Local models','Connectors','You','This Mac']) {
    await settings.getByRole('button',{name:item,exact:true}).first().click()
    await scan('light-settings-'+item)
  }
  await settings.getByRole('button',{name:'Appearance',exact:true}).click()
  await settings.getByRole('slider',{name:'Size of everything'}).press('End')
  await w.waitForFunction(() => (document.body.style as unknown as { zoom: string }).zoom === '1.5')
  await scan('zoom-settings')
  await w.keyboard.press('Escape')
  await scan('zoom-chat')
  await click('Toggle sidebar')
  await scan('zoom-no-sidebar')
  await w.getByRole('button',{name:/^Show sidebar/}).click()
  for (const page of ['Projects','Code review','Dia','My Assistant','Taxila']) {
    await click(page)
    await scan('zoom-'+page)
  }
  await click('My Assistant')
  const sun = w.locator('.day-sun')
  for (const zoom of ['1.5', '1']) {
    await w.evaluate((z) => { document.body.style.setProperty('zoom', z) }, zoom)
    await sun.focus()
    for (let i = 0; i < 60; i++) await w.keyboard.press('ArrowLeft')
    const hidden: string[] = []
    for (let i = 0; i < 60; i++) {
      await w.waitForTimeout(40)
      const bad = await sun.evaluate((el) => {
        const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
        return [[0, 0], [0, -14], [0, 14], [-14, 0], [14, 0]].some(([a, b]) => document.elementFromPoint(x + a!, y + b!) !== el) ? el.getAttribute('aria-valuetext') : null
      })
      if (bad) hidden.push(bad)
      await w.keyboard.press('ArrowRight')
    }
    if (hidden.length) errors.push(`The sun is covered at zoom ${zoom}: ${hidden.join(', ')}`)
  }
} finally {
  await app.close()
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  }
}
