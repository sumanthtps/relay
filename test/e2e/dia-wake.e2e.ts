import { _electron as electron } from 'playwright'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { RelayDb } from '../../src/core/db'

// Run the built app with synthetic speech in place of microphone input.
const manual = process.env.DIA_COMMAND_TEST === '1'
const home = mkdtempSync(join(tmpdir(), 'dia-wake-'))
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({
  onboarded: true,
  codexPathOverride: resolve('test/fakes/fake-codex.mjs'),
  claudePathOverride: resolve('test/fakes/fake-claude.mjs')
})
db.close()
const clip = join(home, 'hey.aiff')
execFileSync('say', ['-o', clip, manual ? 'Open Calculator.' : 'Hey Dia, open Calculator.'])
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
const app = await electron.launch({ args: [home], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
try {
  const w = await app.firstWindow({ timeout: 9000 })
  await app.evaluate(({ ipcMain }, manual) => {
    ipcMain.removeHandler('relay:diaSetup')
    ipcMain.handle('relay:diaSetup', () => ({
      ok: true,
      value: { screen: 'granted', microphone: 'granted', accessibility: true, codex: 'ready', claude: 'ready' }
    }))
    if (manual) {
      ipcMain.removeHandler('relay:diaOpenApp')
      ipcMain.handle('relay:diaOpenApp', (_, name) => ({ ok: true, value: name.toLowerCase() === 'calculator' }))
    }
  }, manual)
  w.setDefaultTimeout(12000)
  await w.evaluate((manual) => localStorage.setItem('dia:wake', manual ? 'off' : 'on'), manual)
  await w.getByRole('button', { name: 'Dia', exact: true }).click()
  if (manual) await w.getByRole('button', { name: 'Speak a command', exact: true }).click()
  await w
    .getByText(manual ? 'Listening…' : /Listening for/)
    .first()
    .waitFor()
  if (manual) await w.getByRole('button', { name: 'Finish voice command', exact: true }).click()
  await w.getByText('Voice draft ready to review and send', { exact: true }).waitFor()
  const draft = w.getByRole('textbox', { name: 'Ask Dia' })
  assert.match(await draft.inputValue(), /open calculator/i)
  await draft.press('Enter')
  await w.getByText(/^Opened calculator$/i).waitFor()
  assert.equal(await w.getByRole('button', { name: 'Stop sharing' }).count(), 0)
  assert.equal(await w.locator('audio').count(), 0)
  console.log(manual ? 'Synthetic spoken command produced a text result' : 'Synthetic Hey Dia → Calculator passed')
} finally {
  await app.close()
}
