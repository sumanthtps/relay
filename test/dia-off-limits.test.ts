import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { bundleId, installedApps } from '../src/core/dia/apps'
import { isBlocked } from '../src/shared/dia-light'

const make = (root: string, name: string, id: string) => {
  const dir = join(root, name + '.app', 'Contents')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`)
}

it('lists the apps on a Mac by the name macOS knows them by', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dia-apps-'))
  make(root, 'Bank', 'example.bank')
  make(root, 'Suite/Writer', 'example.writer')
  make(root, 'Copy of Bank', 'example.bank')
  mkdirSync(join(root, 'Broken.app'))
  expect((await installedApps([root, join(root, 'missing')])).map((a) => a.id).sort()).toEqual(['example.bank', 'example.writer'])
  expect(await bundleId(join(root, 'Bank.app'))).toBe('example.bank')
  expect(await bundleId(join(root, 'Broken.app'))).toBe('')
})

it('covers an app and its own helpers, not others with a similar name', () => {
  const list = [{ id: 'example.bank', name: 'Bank' }]
  expect(isBlocked(list, 'Example.Bank')).toBe(true)
  expect(isBlocked(list, 'example.bank.helper')).toBe(true)
  expect(isBlocked(list, 'example.banking')).toBe(false)
  expect(isBlocked([], 'example.bank')).toBe(false)
})
