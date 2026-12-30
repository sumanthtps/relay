import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { acceptBackup, canUndo, finishRestore, makeBackup, openBackup, pruneBackups, undoRestore } from '../src/core/backup'
import { Apis } from '../src/core/apis'
import { RelayDb } from '../src/core/db'
import { backupDue, rewriteHome, withoutKeys } from '../src/shared/backup'

const dir = () => mkdtempSync(join(tmpdir(), 'backup-'))
function filled() {
  const data = dir(), db = new RelayDb(join(data, 'relay.db'))
  const project = db.addProject('/Users/old/Code/shop', 'shop')
  const s = db.createSession({ projectId: project.id, title: 'Prices', engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'auto' } as never)
  db.updateSession(s.id, { nativeSessionId: 'native-1' })
  db.addMessage({ sessionId: s.id, role: 'user', content: 'What does it cost?', meta: { imagePaths: ['/Users/old/pastes/a.png'] } })
  db.saveSettings({ theme: 'light', backupFolder: '/Volumes/disk', backupEvery: 'day' })
  db.kvSet('schedules', [{ id: 'a', enabled: true, nextRun: 5 }])
  db.kvSet('connector:keys', { jira: 'SECRET-VALUE-ONE' })
  db.kvSet('connector:preferences', { jira: { apiKey: 'SECRET-VALUE-TWO', order: 2 } })
  db.kvSet('tokensPerPercent', { claude: 900 })
  mkdirSync(join(data, 'project-files', project.id), { recursive: true })
  writeFileSync(join(data, 'project-files', project.id, 'notes.txt'), 'hello')
  mkdirSync(join(data, 'mcp')); writeFileSync(join(data, 'mcp', 'config.json'), 'SECRET-VALUE-THREE')
  return { data, db, project, s }
}

it('keeps saved keys out and everything else in', async () => {
  const { data, db, project } = filled(), out = dir(), file = join(out, 'a.thunderbackup')
  expect(await makeBackup(db, data, file, '1.2.3')).toMatchObject({ chats: 1, projects: 1 })
  expect(readdirSync(out)).toEqual(['a.thunderbackup'])
  execFileSync('/usr/bin/tar', ['-xzf', file, '-C', out])
  expect(execFileSync('/usr/bin/tar', ['-tzf', file], { encoding: 'utf8' })).not.toContain('mcp')
  expect(readFileSync(join(out, 'relay.db')).includes('SECRET-VALUE')).toBe(false)
  expect(readFileSync(join(out, 'project-files', project.id, 'notes.txt'), 'utf8')).toBe('hello')
  const copy = new RelayDb(join(out, 'relay.db'))
  expect(copy.kvGet('connector:preferences')).toEqual({ jira: { order: 2 } })
  expect(copy.kvGet('tokensPerPercent')).toEqual({ claude: 900 })
  expect(db.kvGet('connector:keys')).toEqual({ jira: 'SECRET-VALUE-ONE' })
})

it('leaves out the key of a web API, which then asks for it again', async () => {
  const { data, db } = filled(), out = dir(), file = join(out, 'a.thunderbackup'), apis = new Apis(db)
  apis.vault = { lock: async (t) => `LOCKED-${t}`, open: async (t) => t.slice(7) }
  await apis.save({ label: 'Weather', base: 'https://api.example.com', signIn: 'bearer', field: '', headers: {}, about: 'Daily', example: '', key: 'abc' })
  await makeBackup(db, data, file, '1.2.3')
  execFileSync('/usr/bin/tar', ['-xzf', file, '-C', out])
  expect(readFileSync(join(out, 'relay.db')).includes('LOCKED-')).toBe(false)
  const copy = new Apis(new RelayDb(join(out, 'relay.db')))
  copy.vault = apis.vault
  expect(copy.list()).toMatchObject([{ id: 'weather', about: 'Daily', hasKey: false }])
  await expect(copy.call('weather', { method: 'GET', path: '' })).rejects.toThrow('Add it again')
  expect(apis.list()[0]!.hasKey).toBe(true)
})

it('comes back on another Mac, and the old data can come back too', async () => {
  const { data, db } = filled(), out = dir(), file = join(out, 'a.thunderbackup')
  const pastes = join(dir(), 'pastes'); mkdirSync(pastes); writeFileSync(join(pastes, 'a.png'), 'theirs'); writeFileSync(join(pastes, 'b.png'), 'b')
  const here = join(dir(), 'pastes'); mkdirSync(here); writeFileSync(join(here, 'a.png'), 'mine')
  await makeBackup(db, data, file, '1.2.3', Date.now(), pastes)
  const other = dir(), mine = new RelayDb(join(other, 'relay.db'))
  mine.kvSet('mark', 'mine'); mine.close()
  expect(await openBackup(other, file)).toMatchObject({ chats: 1, sameMac: true })
  const m = join(other, 'restore-next', 'manifest.json')
  writeFileSync(m, JSON.stringify({ ...JSON.parse(readFileSync(m, 'utf8')), mac: 'another', home: '/Users/old' }))
  acceptBackup(other, '/Users/new')
  expect(finishRestore(other, here)).toBe(true)
  expect([readFileSync(join(here, 'a.png'), 'utf8'), readFileSync(join(here, 'b.png'), 'utf8')]).toEqual(['mine', 'b'])
  let now = new RelayDb(join(other, 'relay.db'))
  expect(now.kvGet('mark')).toBeNull()
  expect(now.listProjects()[0]!.path).toBe('/Users/new/Code/shop')
  const s = now.listSessions()[0]!
  expect(s.nativeSessionId).toBeNull()
  expect(now.listMessages(s.id)[0]).toMatchObject({ content: 'What does it cost?', meta: { imagePaths: ['/Users/new/pastes/a.png'] } })
  expect(now.kvGet<{ enabled: boolean }[]>('schedules')![0]!.enabled).toBe(false)
  expect(now.getSettings()).toMatchObject({ theme: 'light', backupFolder: null, backupEvery: 'off' })
  now.close()
  expect(finishRestore(other)).toBe(false)
  expect(canUndo(other)).toBe(true)
  undoRestore(other); finishRestore(other)
  now = new RelayDb(join(other, 'relay.db'))
  expect(now.kvGet('mark')).toBe('mine')
  expect(canUndo(other)).toBe(true)
  now.close()
})

it('on the same Mac keeps schedules on and chats linked', async () => {
  const { data, db } = filled(), file = join(dir(), 'a.thunderbackup')
  await makeBackup(db, data, file, '1')
  db.kvSet('schedules', []); db.close()
  await openBackup(data, file); acceptBackup(data); finishRestore(data)
  const now = new RelayDb(join(data, 'relay.db'))
  expect(now.kvGet<{ enabled: boolean }[]>('schedules')![0]!.enabled).toBe(true)
  expect(now.listSessions()[0]!.nativeSessionId).toBe('native-1')
})

it('a crash half way through carries on, and an unaccepted backup is dropped', async () => {
  const { data, db } = filled(), file = join(dir(), 'a.thunderbackup')
  await makeBackup(db, data, file, '1'); db.kvSet('mark', 'later'); db.close()
  await openBackup(data, file)
  expect(finishRestore(data)).toBe(false)
  expect(existsSync(join(data, 'restore-next'))).toBe(false)
  await openBackup(data, file); acceptBackup(data)
  mkdirSync(join(data, 'before-restore'))
  execFileSync('/bin/mv', [join(data, 'relay.db'), join(data, 'before-restore', 'relay.db')])
  expect(finishRestore(data)).toBe(true)
  expect(new RelayDb(join(data, 'relay.db')).kvGet('mark')).toBeNull()
  expect(new RelayDb(join(data, 'before-restore', 'relay.db')).kvGet('mark')).toBe('later')
})

it('refuses files that are not a backup', async () => {
  const data = dir(), bad = join(dir(), 'x'), odd = dir()
  writeFileSync(bad, 'nothing')
  await expect(openBackup(data, bad)).rejects.toThrow('not a Thunder backup')
  for (const n of ['manifest.json', 'relay.db', 'extra.sh']) writeFileSync(join(odd, n), '{}')
  execFileSync('/usr/bin/tar', ['-czf', bad, '-C', odd, 'manifest.json', 'relay.db', 'extra.sh'])
  await expect(openBackup(data, bad)).rejects.toThrow('not a Thunder backup')
  execFileSync('/usr/bin/tar', ['-czf', bad, '-C', odd, 'manifest.json', 'relay.db'])
  await expect(openBackup(data, bad)).rejects.toThrow('not a Thunder backup')
  expect(existsSync(join(data, 'restore-next'))).toBe(false)
})

it('deletes only its own old copies', () => {
  const f = dir()
  for (let i = 1; i <= 7; i++) writeFileSync(join(f, `Thunder auto 2026-12-0${i} 0900.thunderbackup`), '')
  writeFileSync(join(f, 'Thunder 2026-01-01 0900.thunderbackup'), ''); writeFileSync(join(f, 'tax.pdf'), '')
  pruneBackups(f)
  expect(readdirSync(f).sort()).toEqual(['Thunder 2026-01-01 0900.thunderbackup', ...[3, 4, 5, 6, 7].map((i) => `Thunder auto 2026-12-0${i} 0900.thunderbackup`), 'tax.pdf'].sort())
})

it('small rules', () => {
  expect(rewriteHome('/Users/oldest/x', '/Users/old', '/Users/new')).toBe('/Users/oldest/x')
  expect(withoutKeys('service:token', '"x"')).toBeNull()
  expect(withoutKeys('settings', '{"singleKey":true,"theme":"dark"}')).toBe('{"singleKey":true,"theme":"dark"}')
  const day = 86_400_000
  expect([backupDue('off', null), backupDue('day', null, 0), backupDue('week', 0, 3 * day), backupDue('day', 0, day)]).toEqual([false, true, false, true])
})
