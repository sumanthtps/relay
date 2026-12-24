import { randomUUID } from 'node:crypto'
import { levels, period, planGoals, repeats, type Change, type DiaItem, type DiaPlan, type Entry, type Level, type Repeat } from '../../shared/dia'
import type { Dia } from './jobs'
import { addTask, editTask, place, setStatuses } from './tasks'

type Raw = { kind: string; title?: string | null; index?: number | null; due?: string | null; start?: string | null; end?: string | null; minutes?: number | null; repeat?: string | null; level?: string | null; steps?: string[] | null; when?: string | null }
// A date without a time means that day here, not midnight in London.
function when(text?: string | null) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  return (day ? new Date(+day[1], +day[2] - 1, +day[3], 23, 59).getTime() : Date.parse(text ?? '')) || undefined
}
// Keeps only suggestions that can really be carried out, on to-dos that are really there.
export function readChanges(raw: Raw[], input: Entry[], items: DiaItem[], now: number): Change[] | undefined {
  const out: Change[] = []
  for (const c of raw) {
    const item = c.index == null ? undefined : items.find((i) => i.id === input[c.index!]?.id && (i.status === 'open' || i.status === 'snoozed'))
    const title = (item?.title ?? c.title ?? '').trim().slice(0, 500), late = new Date(now).setHours(0, 0, 0, 0)
    const future = (t?: number, from = late) => (t !== undefined && t >= from ? t : undefined)
    const due = future(when(c.due)), start = future(when(c.start), now - 60000), end = when(c.end)
    const minutes = c.minutes && c.minutes >= 1 && c.minutes <= 1440 ? Math.round(c.minutes) : undefined
    const repeat = repeats.find((r): r is Repeat => r === c.repeat)
    if (!title) continue
    if (c.kind === 'todo') out.push({ kind: 'todo', title, due, start, minutes, repeat })
    else if (c.kind === 'event' && start) out.push({ kind: 'event', title, start, end: end && end > start ? end : start + (minutes ?? 30) * 60000 })
    else if (c.kind === 'goal' && levels.includes(c.level as Level) && c.level !== 'day') out.push({ kind: 'goal', title: title.replace(/\s*\n\s*/g, ' '), level: c.level as Level, when: future(when(c.when)) ?? now })
    else if (c.kind === 'move' && item && (due || start)) out.push({ kind: 'move', title, item: item.id, due, start, minutes })
    else if (c.kind === 'steps' && item && c.steps?.some((x) => x.trim())) out.push({ kind: 'steps', title, item: item.id, steps: c.steps.map((x) => x.trim().slice(0, 300)).filter(Boolean).slice(0, 12) })
    else if ((c.kind === 'done' || c.kind === 'drop') && item) out.push({ kind: c.kind, title, item: item.id })
  }
  return out.length ? out.slice(0, 12) : undefined
}

interface Before { items: Map<string, DiaItem | undefined>; plans: Map<string, DiaPlan | undefined>; meetings: string[] }
const befores = new WeakMap<Dia, Map<string, Before>>()
export function applyChanges(dia: Dia, runId: string, picks: number[]) {
  const { store } = dia, run = store.get('runs', runId), changes = run?.data?.changes ?? []
  if (!run || run.applied) throw Error('These changes were already made.')
  const chosen = [...new Set(picks)].flatMap((n) => changes[n] ?? [])
  if (!chosen.length) throw Error('Choose at least one change.')
  const before: Before = { items: new Map(store.all('items').map((i) => [i.id, i])), plans: new Map(store.all('plans').map((p) => [p.id, p])), meetings: [] }
  for (const c of chosen) {
    if (c.kind === 'todo') addTask(store, { title: c.title, due: c.due, start: c.start, estimate: c.minutes, repeat: c.repeat })
    else if (c.kind === 'event') {
      const id = randomUUID()
      store.put('meetings', { id, title: c.title, source: 'Manual', url: '', detail: '', notes: '', at: c.start!, start: c.start!, end: c.end! })
      before.meetings.push(id)
    } else if (c.kind === 'goal') {
      const key = period(c.level!, new Date(c.when!)), old = store.all('plans').find((p) => p.level === c.level && p.period === key)
      dia.savePlan(c.level!, [...new Set([...planGoals(old?.goals ?? ''), c.title])].join('\n'), old?.accepted ?? true, old?.id, c.when)
    } else {
      const item = store.get('items', c.item!)
      if (!item) continue
      if (c.kind === 'steps') store.put('items', editTask(item, { steps: [...(item.steps ?? []), ...c.steps!.map((text) => ({ text, done: false }))].slice(0, 50) }))
      else if (c.kind === 'move') {
        const moved = c.start ? place(item, c.start, c.minutes) : item
        store.put('items', c.due ? editTask(moved, { due: c.due }) : moved)
        if (item.status === 'snoozed') setStatuses(store, [{ id: item.id, status: 'open' }])
      } else setStatuses(store, [{ id: item.id, status: c.kind === 'done' ? 'done' : 'archived' }])
    }
  }
  // Only what these changes touched is put back later, so anything else you did since stays.
  const touched = <T extends { id: string }>(old: Map<string, T | undefined>, rows: T[]) =>
    new Map(rows.filter((r) => JSON.stringify(r) !== JSON.stringify(old.get(r.id))).map((r) => [r.id, old.get(r.id)]))
  const kept: Before = { items: touched(before.items, store.all('items')), plans: touched(before.plans, store.all('plans')), meetings: before.meetings }
  store.put('runs', { ...run, applied: true })
  befores.set(dia, (befores.get(dia) ?? new Map()).set(runId, kept))
  return chosen.length
}
export function undoChanges(dia: Dia, runId: string) {
  const { store } = dia, kept = befores.get(dia)?.get(runId), run = store.get('runs', runId)
  if (!kept || !run) return
  for (const [id, old] of kept.items) if (old) store.put('items', old); else store.remove('items', id)
  for (const [id, old] of kept.plans) if (old) store.put('plans', old); else store.remove('plans', id)
  for (const id of kept.meetings) store.remove('meetings', id)
  store.put('runs', { ...run, applied: false })
  befores.get(dia)!.delete(runId)
}
