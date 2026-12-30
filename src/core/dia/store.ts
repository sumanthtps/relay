import type { RelayDb } from '../db'
import { dateKey, defaults, type Checklist, type Habit, type DiaSettings, type DiaItem, type DiaPlan, type DiaRun, type Meeting, type DiaSpend, type DigestItem, type Reads } from '../../shared/dia'
import { joinSpend, noSpend, type Spend } from '../../shared/prices'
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
    this.settle()
  }
  // Fifteen stories was a feed. Anyone still on that old default gets five; a number they chose stays.
  settle() {
    this.oneModel()
    if (this.db.kvGet('dia:five')) return
    const saved = this.db.kvGet<DiaSettings>('dia:settings')
    if (saved?.count === 15) this.db.kvSet('dia:settings', { ...saved, count: defaults.count })
    this.db.kvSet('dia:five', 1)
  }
  // Dia used to have her own choice of plan. Someone who picked Claude there keeps it.
  private oneModel() {
    const prefs = this.db.kvGet<{ engine?: string }>('dia:prefs')
    if (!prefs?.engine) return
    const { engine, ...rest } = prefs
    this.db.kvSet('dia:prefs', rest)
    if (engine === 'claude') this.db.kvSet('dia:settings', { ...defaults, ...this.db.kvGet<DiaSettings>('dia:settings'), model: 'haiku' })
  }
  private finished(items = this.all('items')) {
    const days: Record<string, number> = {}
    for (const i of items) if (i.status === 'done') { const key = dateKey(new Date(i.completedAt ?? i.at)); days[key] = (days[key] ?? 0) + 1 }
    return days
  }
  get settings() {
    return { ...defaults, ...this.db.kvGet<DiaSettings>('dia:settings') }
  }
  // JSON leaves out what is undefined, so an old row can lack text the pages count on.
  private read<K extends keyof Tables>(table: K, body: unknown): Tables[K] {
    const row = JSON.parse(String(body))
    return table === 'items' ? { url: '', detail: '', source: 'Manual', ...row } : table === 'meetings' ? { url: '', detail: '', notes: '', ...row } : row
  }
  all<K extends keyof Tables>(table: K): Tables[K][] {
    return this.db.db
      .prepare('SELECT body FROM dia_' + table + ' ORDER BY at DESC')
      .all()
      .map((x) => this.read(table, x.body))
  }
  get<K extends keyof Tables>(table: K, id: string): Tables[K] | undefined {
    const row = this.db.db.prepare('SELECT body FROM dia_' + table + ' WHERE id=?').get(id)
    return row ? this.read(table, row.body) : undefined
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
    const old = this.all('items').filter((i) => i.status === 'done' && (i.completedAt ?? i.at) < now - 30 * day)
    const kept = this.db.kvGet<Record<string, number>>('dia:days') ?? {}
    for (const [key, n] of Object.entries(this.finished(old))) kept[key] = (kept[key] ?? 0) + n
    this.db.kvSet('dia:days', kept)
    for (const i of old) this.remove('items', i.id)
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
    const spend = (since: number) => {
      const sum: DiaSpend = { ...noSpend(), unknown: 0 }
      for (const row of this.db.db.prepare("SELECT json_extract(body,'$.spent') AS spent, json_extract(body,'$.tokens') AS tokens FROM dia_runs WHERE at>=?").all(since) as { spent: string | null; tokens: number | null }[])
        if (row.spent) joinSpend(sum, JSON.parse(row.spent) as Spend)
        else sum.unknown += row.tokens || 0
      return sum
    }
    const items = this.all('items')
    const days = { ...this.db.kvGet<Record<string, number>>('dia:days') }
    for (const [key, n] of Object.entries(this.finished(items))) days[key] = (days[key] ?? 0) + n
    return {
      settings: this.settings,
      runs,
      items,
      days,
      habits: this.db.kvGet<Habit[]>('dia:habits') ?? [],
      checklists: this.db.kvGet<Checklist[]>('dia:checklists') ?? [],
      took: this.db.kvGet<Record<string, number[]>>('dia:took') ?? {},
      meetings: this.all('meetings'),
      plans: this.all('plans'),
      digest: this.all('digest'),
      reads: this.db.kvGet<Reads>('dia:reads') ?? {},
      today: usage(at(now, '00:00')),
      week: usage(+now - 7 * day),
      spend: { today: spend(at(now, '00:00')), week: spend(+now - 7 * day) }
    }
  }
  clear() {
    for (const t of tables) this.db.db.exec('DELETE FROM dia_' + t)
    this.db.db.exec("DELETE FROM kv WHERE key LIKE 'dia:%'")
  }
}
