import type { RelayDb } from '../db'
import { defaults, type DiaSettings, type DiaItem, type DiaPlan, type DiaRun, type Meeting, type DigestItem } from '../../shared/dia'
import { at } from './scheduler'
import { rmSync } from 'node:fs'

interface Tables {
  runs: DiaRun
  items: DiaItem
  plans: DiaPlan
  meetings: Meeting
  digest: DigestItem
}
const tables = ['runs', 'items', 'plans', 'meetings', 'digest'] as const
export const day = 86400000
export class DiaStore {
  constructor(readonly db: RelayDb) {
    for (const t of tables) db.db.exec('CREATE TABLE IF NOT EXISTS dia_' + t + ' (id TEXT PRIMARY KEY, at INTEGER, body TEXT)')
    this.db.db.exec('CREATE INDEX IF NOT EXISTS dia_runs_at ON dia_runs(at)')
    for (const r of this.db.db
      .prepare("SELECT body FROM dia_runs WHERE json_extract(body,'$.status')='running'")
      .all()
      .map((x) => JSON.parse(String(x.body)) as DiaRun))
      this.put('runs', { ...r, status: 'failed', text: 'Interrupted by restart', ended: Date.now() })
  }
  get settings() {
    return { ...defaults, ...this.db.kvGet<DiaSettings>('dia:settings') }
  }
  all<K extends keyof Tables>(table: K): Tables[K][] {
    return this.db.db
      .prepare('SELECT body FROM dia_' + table + ' ORDER BY at DESC')
      .all()
      .map((x) => JSON.parse(String(x.body)))
  }
  get<K extends keyof Tables>(table: K, id: string): Tables[K] | undefined {
    const row = this.db.db.prepare('SELECT body FROM dia_' + table + ' WHERE id=?').get(id)
    return row ? JSON.parse(String(row.body)) : undefined
  }
  put<K extends keyof Tables>(table: K, row: Tables[K]) {
    this.db.db.prepare('INSERT OR REPLACE INTO dia_' + table + ' VALUES (?,?,?)').run(row.id, row.at, JSON.stringify(row))
  }
  putTaskStatuses(items: DiaItem[]) {
    const db = this.db.db
    db.exec('BEGIN')
    try {
      const statement = db.prepare('UPDATE dia_items SET at=?, body=? WHERE id=?')
      for (const item of items) statement.run(item.at, JSON.stringify(item), item.id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  remove(table: keyof Tables, id: string) {
    this.db.db.prepare('DELETE FROM dia_' + table + ' WHERE id=?').run(id)
  }
  hasRun(id: string) {
    return !!this.db.db.prepare('SELECT 1 FROM dia_runs WHERE id=?').get(id)
  }
  unsnooze(now: number) {
    let changed = false
    for (const i of this.all('items'))
      if (i.status === 'snoozed' && i.until! <= now) {
        this.put('items', { ...i, status: 'open', until: undefined })
        changed = true
      }
    return changed
  }
  prune(now: number) {
    for (const m of this.all('meetings'))
      if (m.end < now - 90 * day) {
        if (m.transcript) rmSync(m.transcript, { force: true })
        this.remove('meetings', m.id)
      }
    this.db.db.prepare("DELETE FROM dia_runs WHERE at<? AND json_extract(body,'$.pinned') IS NOT 1").run(now - 90 * day)
    this.db.db.prepare("DELETE FROM dia_digest WHERE at<? AND json_extract(body,'$.saved') IS NOT 1").run(now - 30 * day)
    for (const i of this.all('items')) {
      if (i.status === 'done' && (i.completedAt ?? i.at) < now - 30 * day) this.remove('items', i.id)
    }
    this.db.db.prepare("DELETE FROM kv WHERE key LIKE 'dia:fire:%' AND CAST(value AS INTEGER)<?").run(now - 90 * day)
  }
  state(now = new Date()) {
    const runs = this.db.db
      .prepare(
        "SELECT body FROM dia_runs WHERE json_extract(body,'$.job')!='calendar' OR json_extract(body,'$.status')!='done' ORDER BY at DESC LIMIT 150"
      )
      .all()
      .map((x) => JSON.parse(String(x.body)) as DiaRun)
    const recentIds = new Set(runs.map((run) => run.id))
    for (const row of this.db.db.prepare("SELECT body FROM dia_runs WHERE json_extract(body,'$.pinned')=1 ORDER BY at DESC").all()) {
      const run = JSON.parse(String(row.body)) as DiaRun
      if (!recentIds.has(run.id)) runs.push(run)
    }
    const usage = (since: number) =>
      Number(this.db.db.prepare("SELECT sum(json_extract(body,'$.tokens')) AS total FROM dia_runs WHERE at>=?").get(since)?.total || 0)
    return {
      settings: this.settings,
      runs,
      items: this.all('items'),
      meetings: this.all('meetings'),
      plans: this.all('plans'),
      digest: this.all('digest'),
      today: usage(at(now, '00:00')),
      week: usage(+now - 7 * day)
    }
  }
  clear() {
    for (const t of tables) this.db.db.exec('DELETE FROM dia_' + t)
    this.db.db.exec("DELETE FROM kv WHERE key LIKE 'dia:%'")
  }
}
