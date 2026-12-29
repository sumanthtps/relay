import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { rewriteHome, withoutKeys } from '../shared/backup'
import type { BackupInfo } from '../shared/backup'
import type { RelayDb } from './db'

const run = promisify(execFile)
const FORMAT = 1
// Everything else in the data folder is a cache, a working copy of a project, or a sign-in.
const FOLDERS = ['project-files', 'workspaces', 'outputs', 'dia/transcripts']
const PARTS = ['relay.db', 'relay.db-wal', 'relay.db-shm', ...FOLDERS]
const NEXT = 'restore-next', BEFORE = 'before-restore'
export const AUTO_NAME = /^Thunder auto \d{4}-\d{2}-\d{2} \d{4}\.thunderbackup$/
const KEEP = 5

interface Manifest extends BackupInfo { app: 'thunder'; format: number; home: string; mac: string }

const pad = (n: number) => String(n).padStart(2, '0')
export const stamp = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}` }

let mac: string | undefined
// Tells one Mac from another without writing down its serial number.
export function thisMac(): string {
  if (mac) return mac
  let id = homedir()
  try { id = /IOPlatformUUID" = "([^"]+)/.exec(execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 }))?.[1] ?? id } catch { }
  return mac = createHash('sha256').update(`thunder:${id}`).digest('hex').slice(0, 16)
}

function clean(file: string): { chats: number; projects: number } {
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode = DELETE')
    for (const { key, value } of db.prepare('SELECT key, value FROM kv').all() as { key: string; value: string }[]) {
      const next = withoutKeys(key, value)
      if (next === null) db.prepare('DELETE FROM kv WHERE key = ?').run(key)
      else if (next !== value) db.prepare('UPDATE kv SET value = ? WHERE key = ?').run(next, key)
    }
    // What was deleted would otherwise still be readable in the file's empty pages.
    db.exec('VACUUM')
    return count(db)
  } finally { db.close() }
}
const count = (db: DatabaseSync) => ({
  chats: Number((db.prepare('SELECT count(*) AS n FROM session WHERE parent_id IS NULL AND EXISTS (SELECT 1 FROM message WHERE message.session_id = session.id)').get() as { n: number }).n),
  projects: Number((db.prepare('SELECT count(*) AS n FROM project').get() as { n: number }).n)
})

export async function makeBackup(db: RelayDb, dataDir: string, file: string, version: string, now = Date.now(), pastes: string | null = null): Promise<BackupInfo> {
  const dir = mkdtempSync(join(tmpdir(), 'thunder-backup-')), partial = `${file}.partial`
  try {
    // A whole copy at one moment, while Thunder goes on working.
    db.db.prepare('VACUUM INTO ?').run(join(dir, 'relay.db'))
    const info: Manifest = { app: 'thunder', format: FORMAT, version, at: now, home: homedir(), mac: thisMac(), ...clean(join(dir, 'relay.db')) }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(info))
    const folders = FOLDERS.filter((f) => existsSync(join(dataDir, f)))
    await run('/usr/bin/tar', ['-czf', partial, '-C', dir, 'manifest.json', 'relay.db', ...(folders.length ? ['-C', dataDir, ...folders] : []), ...(pastes && existsSync(pastes) ? ['-C', dirname(pastes), basename(pastes)] : [])], { env: { ...process.env, COPYFILE_DISABLE: '1' }, maxBuffer: 16e6 })
    renameSync(partial, file)
    return { version, at: now, chats: info.chats, projects: info.projects }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(partial, { force: true })
  }
}

// Removes only the copies Thunder made by itself.
export function pruneBackups(folder: string): void {
  for (const name of readdirSync(folder).filter((n) => AUTO_NAME.test(n)).sort().slice(0, -KEEP)) rmSync(join(folder, name), { force: true })
}

const NOT_ONE = 'This is not a Thunder backup, or it is damaged.'

// Unpacks a backup beside the data and checks it. Nothing in use changes yet.
export async function openBackup(dataDir: string, file: string): Promise<BackupInfo & { sameMac: boolean }> {
  const next = join(dataDir, NEXT)
  rmSync(next, { recursive: true, force: true })
  try {
    let names: string[]
    try { names = (await run('/usr/bin/tar', ['-tzf', file], { maxBuffer: 256e6 })).stdout.split('\n').filter(Boolean) } catch { throw new Error(NOT_ONE) }
    const known = (n: string) => ['manifest.json', 'relay.db'].includes(n) || [...FOLDERS, 'pastes'].some((f) => n.startsWith(`${f}/`))
    if (!names.includes('manifest.json') || !names.includes('relay.db') || names.some((n) => !known(n) || n.split('/').includes('..'))) throw new Error(NOT_ONE)
    mkdirSync(next, { recursive: true, mode: 0o700 })
    await run('/usr/bin/tar', ['-xzf', file, '-C', next], { maxBuffer: 16e6 }).catch(() => { throw new Error(NOT_ONE) })
    let info: Manifest
    try { info = JSON.parse(readFileSync(join(next, 'manifest.json'), 'utf8')) as Manifest } catch { throw new Error(NOT_ONE) }
    if (info.app !== 'thunder' || !Number.isFinite(info.at)) throw new Error(NOT_ONE)
    if (info.format > FORMAT) throw new Error('This backup was made by a newer Thunder. Update Thunder first.')
    let sizes: { chats: number; projects: number }
    try {
      const db = new DatabaseSync(join(next, 'relay.db'), { readOnly: true })
      try {
        if ((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check !== 'ok') throw new Error()
        sizes = count(db)
      } finally { db.close() }
    } catch { throw new Error(NOT_ONE) }
    return { version: String(info.version), at: info.at, ...sizes, sameMac: info.mac === thisMac() }
  } catch (e) {
    rmSync(next, { recursive: true, force: true })
    throw e
  }
}

// The opened backup takes over at the next start. What is here now is kept beside it.
export function acceptBackup(dataDir: string, home = homedir()): void {
  const next = join(dataDir, NEXT)
  if (!existsSync(join(next, 'relay.db')) || !existsSync(join(next, 'manifest.json'))) throw new Error('Choose the backup again.')
  const from = JSON.parse(readFileSync(join(next, 'manifest.json'), 'utf8')) as Manifest
  if (from.mac !== thisMac()) settleIn(join(next, 'relay.db'), String(from.home), home)
  rmSync(join(dataDir, BEFORE), { recursive: true, force: true })
  writeFileSync(join(next, 'state'), 'out')
}

export const canUndo = (dataDir: string) => existsSync(join(dataDir, BEFORE, 'relay.db'))
export function undoRestore(dataDir: string): void {
  if (!canUndo(dataDir)) throw new Error('There is nothing to go back to.')
  rmSync(join(dataDir, NEXT), { recursive: true, force: true })
  renameSync(join(dataDir, BEFORE), join(dataDir, NEXT))
  writeFileSync(join(dataDir, NEXT, 'state'), 'out')
}

// On another Mac the providers' own records are not there, folders sit under another name, and work must not start by itself on both.
function settleIn(file: string, oldHome: string, home: string): void {
  const db = new DatabaseSync(file)
  try {
    db.exec("BEGIN; UPDATE session SET native_session_id = NULL, orchestrator_session_id = NULL; DELETE FROM engine_session; DELETE FROM kv WHERE key LIKE 'fork:%' OR key = 'waits'")
    if (oldHome.length > 1) for (const [table, key] of [['project', 'id'], ['pinned_item', 'id']] as const)
      for (const r of db.prepare(`SELECT ${key} AS id, path FROM ${table}`).all() as { id: string; path: string }[]) db.prepare(`UPDATE OR IGNORE ${table} SET path = ? WHERE ${key} = ?`).run(rewriteHome(r.path, oldHome, home), r.id)
    // Files named in messages, and a project's other repositories.
    if (oldHome.length > 1) {
      const text = (path: string) => JSON.stringify(`${path}/`).slice(0, -1)
      db.prepare('UPDATE message SET meta = replace(meta, ?, ?) WHERE meta IS NOT NULL').run(text(oldHome), text(home))
      db.prepare("UPDATE kv SET value = replace(value, ?, ?) WHERE key LIKE 'project:meta:%'").run(text(oldHome), text(home))
    }
    const edit = (key: string, change: (v: any) => unknown) => {
      const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
      if (row) db.prepare('UPDATE kv SET value = ? WHERE key = ?').run(JSON.stringify(change(JSON.parse(row.value))), key)
    }
    for (const r of db.prepare("SELECT key FROM kv WHERE key LIKE 'cwd:%' OR key LIKE 'output:%'").all() as { key: string }[]) edit(r.key, (v) => typeof v === 'string' ? rewriteHome(v, oldHome, home) : v)
    edit('settings', (s) => ({ ...s, claudePathOverride: null, codexPathOverride: null, backupFolder: null, backupEvery: 'off' }))
    edit('schedules', (list) => list.map((t: object) => ({ ...t, enabled: false, nextRun: null, pausedReason: 'Restored on another Mac. Turn it on here if you want it here too.' })))
    edit('event-rules', (list) => list.map((r: object) => ({ ...r, enabled: false })))
    edit('care', (all) => Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { ...v as object, on: false }])))
    db.exec('COMMIT')
  } finally { db.close() }
}

// Runs before the data is opened. Every move can be repeated, so a crash half way carries on at the next start.
export function finishRestore(dataDir: string, pastes: string | null = null): boolean {
  const next = join(dataDir, NEXT), before = join(dataDir, BEFORE), state = join(next, 'state')
  if (!existsSync(state)) { rmSync(next, { recursive: true, force: true }); return false }
  const move = (from: string, to: string) => { mkdirSync(dirname(to), { recursive: true }); renameSync(from, to) }
  if (readFileSync(state, 'utf8') === 'out') {
    for (const p of PARTS) if (existsSync(join(dataDir, p)) && !existsSync(join(before, p))) move(join(dataDir, p), join(before, p))
    if (existsSync(before)) writeFileSync(join(before, 'manifest.json'), JSON.stringify({ app: 'thunder', format: FORMAT, version: '', at: Date.now(), home: homedir(), mac: thisMac() }))
    writeFileSync(state, 'in')
  }
  // Pictures pasted into chats are added to the ones here, never put in their place.
  if (pastes && existsSync(join(next, 'pastes'))) cpSync(join(next, 'pastes'), pastes, { recursive: true, force: false })
  for (const p of PARTS) if (existsSync(join(next, p))) { rmSync(join(dataDir, p), { recursive: true, force: true }); move(join(next, p), join(dataDir, p)) }
  rmSync(next, { recursive: true, force: true })
  return true
}
