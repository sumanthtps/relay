import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
const out = '/private/tmp/claude-501/s/864470049447/scratchpad/dk3/'
const dataDir = mkdtempSync(join(tmpdir(), 'relay-dk-'))
const db = new RelayDb(join(dataDir, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true } as any)
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: dataDir, RELAY_USER_DATA: join(dataDir, 'ud'), HOME: dataDir } })
const w = await app.firstWindow()
await w.setViewportSize({ width: 1440, height: 900 })
const errors: string[] = []
w.on('pageerror', (e) => errors.push(e.message))
await w.getByRole('button', { name: 'Dia', exact: true }).first().click()
await w.getByLabel('New background task').fill('Summarise my unread mail from today')
await w.getByRole('button', { name: 'Start', exact: true }).click()
await w.locator('.dl-task').first().waitFor()
await w.waitForTimeout(600)
await w.screenshot({ path: out + 'tasks-running.png' })
await w.locator('.dl-task-state.ok').first().waitFor({ timeout: 60000 }).catch(() => {})
console.log('state', await w.locator('.dl-task-state').first().innerText(), 'errors', errors)
await w.screenshot({ path: out + 'tasks-done.png' })
await w.locator('.dl-task-title').first().click()
await w.waitForTimeout(1000)
console.log('opened', await w.locator('header').first().innerText().catch(() => ''))
await w.screenshot({ path: out + 'task-chat.png' })
await app.close()
