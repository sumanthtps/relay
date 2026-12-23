import { _electron as electron } from 'playwright'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

// Run the built app with synthetic speech in place of microphone input.
const home = mkdtempSync(join(tmpdir(), 'dia-wake-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({
  onboarded: true,
  codexPathOverride: resolve('test/fakes/fake-codex.mjs'),
  claudePathOverride: resolve('test/fakes/fake-claude.mjs')
})
db.close()
const clip = join(home, 'hey.aiff')
execFileSync('say', ['-o', clip, 'Hey Dia, open Calculator.'])
writeFileSync(join(home, 'package.json'), JSON.stringify({ type: 'module', main: 'out/main/index.js' }))
symlinkSync(resolve('node_modules'), join(home, 'node_modules'))
symlinkSync(resolve('build'), join(home, 'build'))
mkdirSync(join(home, 'out'))
for (const dir of ['main', 'renderer', 'preload']) cpSync(resolve('out', dir), join(home, 'out', dir), { recursive: true })
mkdirSync(join(home, 'out', 'native'))
const helper = resolve('out/native/dia-listen')
writeFileSync(
  join(home, 'out', 'native/dia-listen'),
  `#!/bin/sh
if [ "$1" != "0" ]; then exec "${helper}" "$@"; fi
echo READY
if [ ! -e "${home}/used" ]; then
  touch "${home}/used"
  "${helper}" clip "${clip}" | sed 's/^Clip: /You: /'
fi
read stop
`,
  { mode: 0o755 }
)
const app = await electron.launch({ args: [home, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
try {
  const w = await app.firstWindow({ timeout: 9000 })
  await app.evaluate(({ ipcMain, systemPreferences }) => {
    systemPreferences.getMediaAccessStatus = () => 'granted'
    ipcMain.removeHandler('relay:diaLiveStart')
    ipcMain.handle('relay:diaLiveStart', () => ({ ok: false, error: 'No calls in tests' }))
  })
  // Leave Thunder on another page: she listens from anywhere.
  const opened = app.waitForEvent('window', { timeout: 20000 })
  await w.evaluate(() => (window as any).relay.call('diaSetPrefs', { wake: true }))
  const light = await opened
  await light.locator('#tag').waitFor()
  assert.match(light.url(), /light\.html/)
  const heard = () => w.evaluate(async () => (await (window as any).relay.call('diaLightState')).task as string)
  for (let i = 0; i < 40 && !(await heard()); i++) await light.waitForTimeout(150)
  assert.match(await heard(), /open calculator/i)
  const listening = () => w.evaluate(async () => (await (window as any).relay.call('diaPrefs')).listening as boolean)
  assert.equal(await listening(), false, 'the wake word stops while she is open')
  const closed = light.waitForEvent('close')
  await w.evaluate(() => (window as any).relay.call('diaLightClose'))
  await closed
  for (let i = 0; i < 40 && !(await listening()); i++) await w.waitForTimeout(150)
  assert.equal(await listening(), true, 'and starts again once she is gone')
  await w.evaluate(() => (window as any).relay.call('diaSetPrefs', { wake: false }))
  for (let i = 0; i < 40 && (await listening()); i++) await w.waitForTimeout(150)
  assert.equal(await listening(), false)
  console.log('“Hey Dia, open Calculator” opened the light from another page')
} finally {
  await app.close()
}
