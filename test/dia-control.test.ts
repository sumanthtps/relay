import { it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { findApplication } from '../src/core/dia/apps'
import { requestedApp } from '../src/shared/dia-control'

it('routes standalone launches without treating multi-step tasks as app names', () => {
  expect(requestedApp('Please open Mail.')).toBe('Mail')
  expect(requestedApp('Launch the Google Chrome app')).toBe('Google Chrome')
  expect(requestedApp('open Calendar and add an event')).toBeUndefined()
  expect(requestedApp('Open https://example.org')).toBeUndefined()
  expect(requestedApp('Fill out this form')).toBeUndefined()
})
it('only resolves installed application directories by name', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dia-apps-'))
  const bundle = join(root, 'Google Chrome.app')
  mkdirSync(bundle)
  symlinkSync(bundle, join(root, 'Link.app'))
  expect(await findApplication('Chrome', [root])).toBe(bundle)
  expect(await findApplication('google chrome.app', [root])).toBe(bundle)
  for (const name of ['../Google Chrome', 'Link', 'file:///tmp', 'chrome --args', 'Unknown']) {
    expect(await findApplication(name, [root])).toBeUndefined()
  }
})

import { wakeCommand } from '../src/shared/dia-control'
it('keeps the actual command from on-device speech and handles split greetings', () => {
  expect(wakeCommand('Hey Daya, open calculator.')).toBe('open calculator.')
  expect(wakeCommand('Hey, Dia!')).toBe('')
  expect(wakeCommand('Diya, click Save', 'Hey.')).toBe('click Save')
  expect(wakeCommand('Hey dear, how are you?')).toBeUndefined()
  expect(wakeCommand('I said hey Dia earlier')).toBeUndefined()
})
