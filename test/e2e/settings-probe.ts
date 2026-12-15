import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const fakeHome = mkdtempSync(join(tmpdir(), 'relay-home-'))
mkdirSync(join(fakeHome, '.claude'))
mkdirSync(join(fakeHome, '.codex'))
const shots = '/private/tmp/claude-501/s/864470049447/scratchpad/settings-probe'
const app = await electron.launch({ ...(process.env.APP ? { executablePath: process.env.APP } : { args: ['.'] }), env: { ...process.env, HOME: fakeHome, RELAY_DATA_DIR: process.env.DATA ?? mkdtempSync(join(tmpdir(), 'relay-sdata-')) } })
const win = await app.firstWindow()
const errs: string[] = []
win.on('pageerror', (e) => errs.push('PAGEERROR ' + String(e)))
win.on('console', (m) => { if (m.type() === 'error') errs.push(m.type() + ' ' + m.text()) })
await win.setViewportSize({ width: 1440, height: 900 })
await win.waitForTimeout(3000)
console.log('main text:', (await win.locator('main').innerText()).slice(0, 200).replace(/\n/g, ' | '))
const r = async (label: string, fn: () => Promise<void>) => { try { await fn(); console.log('OK  ', label) } catch (e) { console.log('FAIL', label, (e as Error).message.split('\n')[0]); await win.screenshot({ path: `${shots}-fail-${label.replace(/\W+/g, '-')}.png` }) } }
const val = (v: string) => win.evaluate((v) => getComputedStyle(document.querySelector('.app')!).getPropertyValue(v), v)
await win.getByRole('button', { name: 'Settings', exact: true }).click()
const dlg = win.getByRole('dialog', { name: 'Settings' })
await r('interface font dropdown', async () => { await dlg.getByRole('button', { name: /Interface font/ }).click(); await win.getByRole('option', { name: 'Serif' }).click(); if (!(await val('--font')).includes('serif')) throw new Error('font var ' + (await val('--font'))) })
await r('zoom', async () => { await dlg.getByRole('button', { name: /Zoom/ }).click(); await win.getByRole('option', { name: '110%' }).click(); const z = await win.evaluate(() => (document.body.style as any).zoom); if (z !== '1.1') throw new Error('zoom ' + z) })
await r('theme light', async () => { await dlg.getByRole('button', { name: 'Light', exact: true }).click(); if (!(await win.locator('.app.lt').count())) throw new Error('no lt') })
await r('code font size', async () => { await dlg.getByRole('button', { name: /Code font size/ }).scrollIntoViewIfNeeded(); await dlg.getByRole('button', { name: /Code font size/ }).click(); await win.getByRole('option', { name: '15 px' }).click(); if ((await val('--cfs')).trim() !== '15px') throw new Error('cfs ' + (await val('--cfs'))) })
await r('orchestrator default model', async () => { await dlg.getByRole('button', { name: 'Orchestrator', exact: true }).click(); await dlg.getByRole('button', { name: /Default model/ }).click(); await win.getByRole('option', { name: /Opus/ }).first().click(); await dlg.getByText('Opus 5.5').first().waitFor({ timeout: 2000 }) })
await r('default permissions', async () => { await dlg.getByRole('button', { name: /Default permissions/ }).click(); await win.getByRole('option', { name: 'Ask' }).click(); await dlg.getByRole('button', { name: /Default permissions: Ask/ }).waitFor({ timeout: 2000 }) })
await r('budget input', async () => { const i = dlg.locator('input[type=number]').nth(1); await i.fill('40'); await win.waitForTimeout(300); if ((await i.inputValue()) !== '40') throw new Error('value ' + (await i.inputValue())) })
await r('instructions save', async () => { await dlg.getByRole('button', { name: 'Instructions and memory', exact: true }).click(); await dlg.getByPlaceholder(/keep explanations brief/).fill('Be brief.'); await dlg.getByRole('button', { name: 'Save', exact: true }).click(); await win.getByText(/Saved/).first().waitFor({ timeout: 3000 }) })
await r('memory add', async () => { await dlg.getByPlaceholder('Add something to remember').fill('Probe memory'); await dlg.getByPlaceholder('Add something to remember').press('Enter'); await dlg.getByText('Probe memory').waitFor({ timeout: 3000 }) })
await r('profile name', async () => { await dlg.getByRole('button', { name: 'Profile and accounts', exact: true }).click(); const i = dlg.locator('input').first(); await i.fill('Sumanth T'); await i.blur(); await win.waitForTimeout(400); await win.getByText('Sumanth T').first().waitFor({ timeout: 3000 }) })
await r('close with x', async () => { await dlg.getByRole('button', { name: 'Close settings' }).click(); if (await dlg.count()) throw new Error('still open') })
await r('reopen keeps settings', async () => { await win.getByRole('button', { name: 'Settings', exact: true }).click(); await dlg.getByRole('button', { name: 'Orchestrator', exact: true }).click(); await dlg.getByText('Opus 5.5').first().waitFor({ timeout: 2000 }) })
console.log(errs.join('\n'))
await app.close()
