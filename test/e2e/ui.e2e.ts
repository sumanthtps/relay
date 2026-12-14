import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-shots')
mkdirSync(shots, { recursive: true })
const dataDir = mkdtempSync(join(tmpdir(), 'relay-ui-'))
const projectDir = mkdtempSync(join(tmpdir(), 'relay-proj-'))
writeFileSync(join(projectDir, 'CLAUDE.md'), '# Rules\nSmall PRs.')
const real = process.env.REAL === '1'
const db = new RelayDb(join(dataDir, 'relay.db'))
if (!real) db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), autoApproveDelaySec: 2 })
db.addProject(projectDir, 'demo-app')
db.close()

const fail = (m: string) => { console.error('FAIL', m); process.exitCode = 1 }
const app = await electron.launch(process.env.APP ? { executablePath: process.env.APP, args: [], env: { ...process.env, RELAY_DATA_DIR: dataDir } } : { args: ['.'], env: { ...process.env, RELAY_DATA_DIR: dataDir } })
const win = await app.firstWindow()
const errors: string[] = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.setViewportSize({ width: 1440, height: 900 })
await win.getByText('Welcome to Relay').waitFor({ timeout: 20000 })
await win.getByText('Ready').first().waitFor({ timeout: 20000 })
await win.screenshot({ path: join(shots, '01-onboarding.png') })
await win.getByRole('button', { name: 'Start' }).click()
await win.getByPlaceholder('Ask Relay a question or start a task…').waitFor()
await win.screenshot({ path: join(shots, '02-empty-chat.png') })

const box = win.getByPlaceholder('Ask Relay a question or start a task…')
await win.getByRole('radio', { name: 'Off' }).click()
await box.fill('hello there')
await box.press('Enter')
await win.getByText(real ? /./ : 'echo[sonnet/medium]: hello there').first().waitFor({ timeout: 60000 })
await win.screenshot({ path: join(shots, '03-direct.png') })

await win.getByTitle('Reasoning effort').click()
await win.getByRole('menuitemradio', { name: 'High', exact: true }).click()
await win.getByTitle('Planner and chat model').or(win.getByTitle('Chat model')).first().click()
await win.getByRole('menuitemradio', { name: /Opus/ }).click()
await win.getByRole('radio', { name: 'Plan' }).click()
await box.fill('Fix REL-1 and then post in #eng')
await box.press('Enter')
await win.getByText(/Run the plan for|Starting in/).first().waitFor({ timeout: 60000 })
await win.screenshot({ path: join(shots, '04-plan-card.png') })
await win.getByText(/^Done$/).first().waitFor({ timeout: 90000 })
await win.waitForTimeout(800)
await win.screenshot({ path: join(shots, '05-plan-done.png') })

await win.getByRole('radio', { name: 'Off' }).click()
await box.fill('USE_BASH now')
await box.press('Enter')
await win.getByRole('group', { name: 'Permission request' }).waitFor({ timeout: 30000 })
await win.screenshot({ path: join(shots, '06-approval.png') })
await win.getByRole('button', { name: 'Deny', exact: true }).click()
await win.getByText(/approval=deny/).first().waitFor({ timeout: 30000 })

await win.getByRole('tab', { name: /Context/ }).click()
await win.getByText('CLAUDE.md').first().waitFor()
await win.screenshot({ path: join(shots, '07-context.png') })
await win.getByTitle('Settings ⌘,').click()
await win.getByText('Routing rules').first().waitFor()
await win.screenshot({ path: join(shots, '08-settings.png') })
await win.getByTitle('Extensions').click()
await win.getByText('Not active').waitFor()
await win.screenshot({ path: join(shots, '09-extensions.png') })
await win.getByTitle('Toggle theme').click()
await win.waitForTimeout(300)
await win.screenshot({ path: join(shots, '10-light.png') })
await win.setViewportSize({ width: 1000, height: 700 })
await win.getByRole('button', { name: 'Usage' }).click()
await win.waitForTimeout(300)
await win.screenshot({ path: join(shots, '11-usage-narrow.png') })

if (errors.length) fail(`renderer errors:\n${errors.join('\n')}`)
await app.close()
console.log(process.exitCode ? 'UI E2E FAILED' : 'UI E2E PASSED', shots)
