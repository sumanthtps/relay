import { useRef, type CSSProperties, type ReactNode } from 'react'
import { CalendarDays } from 'lucide-react'
import { dateKey, type DiaItem, type DiaState } from '../../../shared/dia'
import { endOfDay, glanceParts, type Entered, type Timeline } from '../../../shared/dia-day'
import { api, safe } from '../store'
import type { Zoom } from './scene'

// The small pieces every part of the day page is made of.
export type State = DiaState & { recording: string }
export type Pointed = (id: string) => void
export interface PageProps {
  state: State; now: number; day: Timeline; work: DiaItem[]; chosen?: DiaItem; pane?: ReactNode; pick?: string
  acts: { done: (i: DiaItem) => void; later: (i: DiaItem) => void }
  change: (items: DiaItem[], status: DiaItem['status'], text: string, until?: number) => void
  add: (entry: Entered & { detail?: string; url?: string; key?: string }) => Promise<void>
  place: (rows: { id: string; start: number | null; minutes?: number | null }[], text: string) => void
  said: (text: string, back: () => void) => void
  go: (t: number) => void; visit: (t: number) => void; edit: Pointed; ask: (text: string) => void
  setPick: Pointed; ripple: (x: number, force: number) => void; look: (z: Zoom) => void
}
// Words arrive one after another. Some of them are things to act on.
export function Words({ text, items, picked, onPick }: { text: string; items?: (DiaItem | undefined)[]; picked?: string; onPick?: Pointed }) {
  let i = 0
  const step = () => ({ '--i': Math.min(i++, 40) }) as CSSProperties
  return (
    <h2 key={text}>
      {glanceParts(text).map((part, n) => {
        const item = part.pick === undefined ? undefined : items?.[part.pick]
        if (item) return <button key={n} className={(picked === item.id ? 'on' : '') + (item.status === 'done' ? ' gone' : '')} style={step()} onClick={() => onPick?.(item.id)}>{part.text}</button>
        return part.text.split(/(\s+)/).map((w, k) => (w.trim() ? <span className="w" key={n + '.' + k} style={step()}>{w}</span> : w))
      })}
    </h2>
  )
}
export const Row = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => <div className="day-li"><div>{title}{sub && <small>{sub}</small>}</div>{children}</div>
export const Icon = ({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) => <button type="button" className="ib" title={label} aria-label={label} onClick={onClick}>{children}</button>
export const Two = ({ left, right }: { left: ReactNode; right?: ReactNode }) => <><div className="a">{left}</div><div className="b">{right}</div></>
export const setTask = (id: string, patch: Parameters<typeof api.call<'diaEditTask'>>[2]) => void safe(api.call('diaEditTask', id, patch))
export function Due({ item }: { item: DiaItem }) {
  const input = useRef<HTMLInputElement>(null)
  return <span className="day-due"><Icon label={item.due ? 'Change the due date' : 'Set a due date'} onClick={() => input.current?.showPicker()}><CalendarDays size={16} /></Icon>
    <input ref={input} type="date" tabIndex={-1} aria-label="Due" value={item.due ? dateKey(new Date(item.due)) : ''} onChange={(e) => setTask(item.id, { due: e.target.value ? endOfDay(+new Date(e.target.value + 'T12:00')) : null })} /></span>
}
