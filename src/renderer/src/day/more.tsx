import { useEffect, useState, type FormEvent } from 'react'
import { Check, Copy, MessageSquareText, Play, Plus, Square, X } from 'lucide-react'
import { dateKey, type DiaItem, type Habit, type Meeting, type TaskCapture } from '../../../shared/dia'
import { captured, dayWord, parseEntry, pastedLines, standup } from '../../../shared/dia-day'
import { counting, daysLeft, habitToday, raised, streak, worked } from '../../../shared/dia-plan'
import { Dropdown } from '../Dropdown'
import { getState, newChat, openSession, set } from '../store'
import { Icon, Row, type PageProps, type State } from './bits'
import { api, safe } from './run'
import { copyText } from './text'

const minute = 60000
type Said = PageProps['said']
export const spentWords = (ms: number) => { const n = Math.floor(ms / minute); return n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` }

/* Changes to many to-dos, with one undo. */
export async function editMany(rows: { id: string; patch: Parameters<typeof api.call<'diaEditTask'>>[2] }[], text: string, said: Said) {
  if (!rows.length) return
  const token = await safe(api.call('diaEditMany', rows))
  if (token) said(text, () => void safe(api.call('diaUndoEdits', token)))
}

/* The clock on a to-do. Only one runs at a time. */
export function useTicking(on: boolean) {
  const [now, set] = useState(Date.now)
  useEffect(() => { if (!on) return; set(Date.now()); const t = window.setInterval(() => set(Date.now()), 10000); return () => clearInterval(t) }, [on])
  return on ? Math.max(now, Date.now()) : now
}
export const ClockButton = ({ item }: { item: DiaItem }) => <Icon label={item.timing ? 'Stop the clock' : 'Time how long this takes'} onClick={() => void safe(api.call('diaClock', item.id, !item.timing))}>{item.timing ? <Square size={14} fill="currentColor" /> : <Play size={15} />}</Icon>
export function ClockPill({ item, edit }: { item: DiaItem; edit: (id: string) => void }) {
  const now = useTicking(true)
  return <span className="day-pill day-clock"><button title={'Open ' + item.title} onClick={() => edit(item.id)}><span>{item.title}</span> {spentWords(worked(item, now))}</button><button aria-label="Stop the clock" title="Stop the clock" onClick={() => void safe(api.call('diaClock', item.id, false))}><Square size={11} fill="currentColor" /></button></span>
}

/* A chat about a to-do. It opens with the words ready, and you send them. */
export async function workInChat(item: DiaItem) {
  if (item.chat && getState().sessions.some((s) => s.id === item.chat) && await openSession(item.chat)) return void set({ page: 'chat' })
  await newChat(null)
  const id = getState().currentSessionId
  if (!id) return
  const text = [`Help me with this: ${item.title}`, item.detail.trim().slice(0, 4000), item.steps?.length ? item.steps.map((s) => `- [${s.done ? 'x' : ' '}] ${s.text}`).join('\n') : '', /^https?:/.test(item.url) ? item.url : ''].filter(Boolean).join('\n\n')
  set((s) => ({ page: 'chat', drafts: { ...s.drafts, [id]: s.drafts[id]?.trim() ? `${s.drafts[id]}\n\n${text}` : text } }))
  void safe(api.call('diaEditTask', item.id, { chat: id }))
}

/* Something put off again and again needs a different answer. */
export function PutOff({ item, ask, said, drop }: { item: DiaItem; ask: (text: string) => void; said: Said; drop: () => void }) {
  if ((item.delays ?? 0) < 3 || item.status === 'done') return null
  return <div className="day-off"><p>You have put this off {item.delays} times.</p><div className="day-row">
    <button className="btn" onClick={() => ask(`Break this to-do into small steps: ${item.title}`)}>Make it smaller</button>
    <button className="btn" onClick={() => void editMany([{ id: item.id, patch: { someday: true } }], 'Moved to Someday', said)}>Someday</button>
    <button className="btn" onClick={drop}>Drop</button></div></div>
}

/* Habits to tick and the dates you count down to, under the day. */
const tick = (h: Habit, now: number) => { const day = dateKey(new Date(now)); void safe(api.call('diaTickHabit', h.id, day, !h.days.includes(day))) }
export function Strip({ state, now, edit }: { state: State; now: number; edit: (id: string) => void }) {
  const habits = (state.habits ?? []).filter((h) => habitToday(h, now)), dates = counting(state.items, now).slice(0, 3), today = dateKey(new Date(now))
  if (!habits.length && !dates.length) return null
  return <div className="day-strip" role="group" aria-label="Habits and dates">
    {habits.map((h) => { const on = h.days.includes(today), n = streak(h, now); return <button key={h.id} className="btn day-habit" role="checkbox" aria-checked={on} title={n > 1 ? `${n} days in a row` : undefined} onClick={() => tick(h, now)}><i>{on && <Check size={11} strokeWidth={3.4} />}</i><span>{h.title}</span>{n > 1 && <small>{n}</small>}</button> })}
    {dates.map((i) => { const n = daysLeft(i, now); return <button key={i.id} className="day-date-left" onClick={() => edit(i.id)}><b>{n || 'Today'}</b>{n ? `${n === 1 ? 'day' : 'days'} to ` : ': '}{i.title}</button> })}
  </div>
}
export function Habits({ state, now, said }: { state: State; now: number; said: Said }) {
  const [title, setTitle] = useState(''), [when, setWhen] = useState('day')
  const days = Array.from({ length: 14 }, (_, n) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 13 + n) })
  async function add(e: FormEvent) {
    e.preventDefault()
    if (title.trim() && await safe(api.call('diaAddHabit', title.trim(), when === 'weekdays'))) setTitle('')
  }
  return <>
    <form className="day-put" onSubmit={(e) => void add(e)}><input value={title} maxLength={80} aria-label="New habit" placeholder="Something small to do regularly" onChange={(e) => setTitle(e.target.value)} />
      <Dropdown label="How often" value={when} onChange={setWhen} options={[{ value: 'day', label: 'Every day' }, { value: 'weekdays', label: 'Weekdays' }]} /><button className="btn pr" disabled={!title.trim()}>Add</button></form>
    {(state.habits ?? []).map((h) => { const n = streak(h, now); return <Row key={h.id} title={h.title} sub={[n ? `${n} ${n === 1 ? 'day' : 'days'} in a row` : 'Start today', h.weekdays && 'weekdays'].filter(Boolean).join(', ')}>
      <div className="day-acts"><div className="day-dots" role="group" aria-label={'Last two weeks of ' + h.title}>{days.map((d) => { const key = dateKey(d), on = h.days.includes(key), name = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }); return <button key={key} role="checkbox" aria-checked={on} aria-label={name} title={name} className={h.weekdays && [0, 6].includes(d.getDay()) ? 'off' : ''} onClick={() => void safe(api.call('diaTickHabit', h.id, key, !on))} /> })}</div>
        <Icon label={'Remove ' + h.title} onClick={() => { void safe(api.call('diaDropHabit', h.id)); said('Removed ' + h.title, () => void safe(api.call('diaBringBack', h.id))) }}><X size={15} /></Icon></div></Row> })}
  </>
}

/* Steps you go through again and again, such as packing or a release. */
export function Checklists({ state, said, edit }: { state: State; said: Said; edit: (id: string) => void }) {
  const [name, setName] = useState(''), [steps, setSteps] = useState(''), [open, setOpen] = useState(false)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (await safe(api.call('diaSaveChecklist', { name: name.trim(), steps: pastedLines(steps).map((s) => s.slice(0, 300)).slice(0, 50) }))) { setName(''); setSteps(''); setOpen(false) }
  }
  const lists = state.checklists ?? []
  return <>
    {!lists.length && !open && <p>Keep steps you repeat, such as packing for a trip, and start them again in one press.</p>}
    {lists.map((l) => <Row key={l.id} title={l.name} sub={l.steps.slice(0, 4).join(', ') + (l.steps.length > 4 ? ` and ${l.steps.length - 4} more` : '')}>
      <div className="day-acts"><button className="btn" onClick={() => void safe(api.call('diaCaptureTask', { title: l.name, steps: l.steps.map((text) => ({ text, done: false })) })).then((r) => { if (r) { edit(r.id); said('Started ' + l.name, () => void safe(api.call('diaTaskStatuses', [{ id: r.id, status: 'archived' }]))) } })}>Start</button>
        <Icon label={'Change ' + l.name} onClick={() => { setName(l.name); setSteps(l.steps.join('\n')); setOpen(true) }}><Copy size={15} /></Icon>
        <Icon label={'Remove ' + l.name} onClick={() => { void safe(api.call('diaDropChecklist', l.id)); said('Removed ' + l.name, () => void safe(api.call('diaBringBack', l.id))) }}><X size={15} /></Icon></div></Row>)}
    {open ? <form onSubmit={(e) => void save(e)}><div className="day-put"><input autoFocus value={name} maxLength={200} aria-label="Checklist name" placeholder="Name" onChange={(e) => setName(e.target.value)} /></div>
      <textarea aria-label="Steps" placeholder="One step on each line" value={steps} maxLength={15000} onChange={(e) => setSteps(e.target.value)} />
      <div className="day-row"><button className="btn pr" disabled={!name.trim() || !steps.trim()}>Save</button><button type="button" className="btn" onClick={() => { setOpen(false); setName(''); setSteps('') }}>Cancel</button></div></form>
      : <div className="day-row"><button className="btn" onClick={() => setOpen(true)}><Plus size={14} />New checklist</button></div>}
  </>
}

/* What was decided, across every meeting that has a recap. */
export function Decisions({ state, now, open }: { state: State; now: number; open: (m: Meeting) => void }) {
  const from = state.meetings.filter((m) => m.recapData?.decisions?.length).sort((a, b) => b.start - a.start)
  if (!from.length) return <p>Nothing yet. What is settled in a meeting lands here with its recap.</p>
  return <>{from.map((m) => <div key={m.id}><Row title={<h3>{m.title}</h3>} sub={dayWord(m.start, now)}><div className="day-acts">
    <Icon label={'Copy the decisions from ' + m.title} onClick={() => void copyText(`${m.title}, ${new Date(m.start).toLocaleDateString()}\n${m.recapData!.decisions!.map((d) => '- ' + d).join('\n')}`, 'Decisions')}><Copy size={15} /></Icon>
    <button className="btn" onClick={() => open(m)}>Open</button></div></Row>{m.recapData!.decisions!.map((d) => <Row key={d} title={d} />)}</div>)}</>
}

export function Standup({ state, now }: { state: State; now: number }) {
  const [text, change] = useState(() => standup(state, now))
  return <><textarea className="day-standup" aria-label="Standup note" value={text} maxLength={10000} onChange={(e) => change(e.target.value)} />
    <div className="day-row"><button className="btn pr" onClick={() => void copyText(text, 'Standup note')}><Copy size={14} />Copy</button></div></>
}

/* What you wanted to say in this meeting. */
export function Raise({ state, meeting, acts, edit }: Pick<PageProps, 'state' | 'acts' | 'edit'> & { meeting: Meeting }) {
  const rows = raised(state.items, meeting)
  if (!rows.length) return null
  return <><h3>Bring up</h3>{rows.map((i) => <Row key={i.id} title={<div className="day-task"><button className="day-tick" role="checkbox" aria-checked={false} aria-label={'Done: ' + i.title} title="Done" onClick={() => acts.done(i)}><Check size={12} strokeWidth={3} /></button><button className="day-link plain" onClick={() => edit(i.id)}>{i.title}</button></div>} />)}</>
}

/* Lines pasted together become a to-do each. */
export function Pasted({ text, now, close, said }: { text: string; now: number; close: () => void; said: Said }) {
  const rows = pastedLines(text).map((l) => parseEntry(l, now)), [off, setOff] = useState<number[]>([]), left = rows.filter((_, n) => !off.includes(n))
  const when = (r: TaskCapture) => r.someday ? 'Someday' : r.waiting ? 'Waiting for ' + r.waiting.who : r.due ? 'Due ' + dayWord(r.due, now) : ''
  return <section className="day-sheet" aria-label="Pasted list"><header><h2>Add these?</h2><Icon label="Close" onClick={close}><X size={17} /></Icon></header>
    {rows.map((r, n) => <Row key={n} title={<button className={'day-goal' + (off.includes(n) ? '' : ' yes')} role="checkbox" aria-checked={!off.includes(n)} onClick={() => setOff(off.includes(n) ? off.filter((x) => x !== n) : [...off, n])}><i>{!off.includes(n) && <Check size={12} strokeWidth={3} />}</i>{r.title}</button>} sub={[when(captured(r)), ...(r.tags ?? []).map((t) => '#' + t)].filter(Boolean).join(' · ')} />)}
    <div className="day-row"><button className="btn pr" disabled={!left.length} onClick={async () => {
      const ids = await safe(api.call('diaCaptureMany', left.map(captured)))
      if (ids) { close(); said(`Added ${ids.length} to-dos`, () => void safe(api.call('diaTaskStatuses', ids.map((id) => ({ id, status: 'archived' as const }))))) }
    }}>{left.length === 1 ? 'Add it' : `Add ${left.length}`}</button><button className="btn" onClick={close}>Cancel</button></div>
  </section>
}
export const ChatIcon = MessageSquareText
