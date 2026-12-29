import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Archive, ArrowUpRight, CalendarRange, Check, ChevronLeft, ChevronRight, Hourglass, ListChecks, ListPlus, Plus, Sparkles, X } from 'lucide-react'
import { dateKey, period, planGoals, repeats, taskPriorities, taskPriority, type Change, type DiaItem, type DiaRun, type Level, type Meeting, type Repeat, type TaskEdit } from '../../../shared/dia'
import { Count, clock, count, dayWord, dueLabel, endOfDay, parseEntry, ranked } from '../../../shared/dia-day'
import { clashes, daysOf, fit, hours, load, moved, peopleIn, repeats as repeating, repeatWords, rings, slots, spread, things, timed, usual, usually, waiting, worked, type Slot } from '../../../shared/dia-plan'
import { api, openRun, safe } from './run'
import { openLink, sourceName } from './text'
import { Dropdown } from '../Dropdown'
import { Suggest } from '../Suggest'
import { DateField, TimeField } from '../When'
import { useKept } from '../store'
import { Icon, Row, setTask, Two, Words, type PageProps } from './bits'
import { Unreads } from './apps'
import { ChatIcon, ClockButton, editMany, spentWords, useTicking, workInChat } from './more'

const minute = 60000
const hour = 60 * minute
export const lasts = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`)
const plainly = (n: number) => (n < 60 ? `${n} minutes` : `${count(Math.floor(n / 60))} ${n < 120 ? 'hour' : 'hours'}${n % 60 ? ` ${n % 60}` : ''}`)
const goalKey = (plan: string, goal: string) => 'plan:' + plan + ':' + goal
export const about = (i: DiaItem, now: number) => [
  i.proof && !i.proof.refused && i.status === 'open' ? 'Looks done. ' + i.proof.text : dueLabel(i, now, sourceName(i.source)),
  i.start && i.start !== i.due && i.start > now - hour ? 'Planned ' + dayWord(i.start, now) + ' at ' + clock(i.start) : '',
  repeating(i), (i.delays ?? 0) > 2 && i.status === 'open' && `Put off ${i.delays} times`, i.steps?.length && `${i.steps.filter((s) => s.done).length} of ${i.steps.length} steps`, ...(i.tags ?? []).map((t) => '#' + t)
].filter(Boolean).join(' · ')

/* One day, by the hour. */
const tall = 48
function lanes(list: Slot[]) {
  const out: { slot: Slot; lane: number; of: number }[] = []
  let group: typeof out = [], end = 0
  for (const slot of list) {
    if (slot.start >= end) group = []
    const taken = group.filter((g) => g.slot.end > slot.start).map((g) => g.lane)
    let lane = 0
    while (taken.includes(lane)) lane++
    const row = { slot, lane, of: 1 }
    group.push(row)
    out.push(row)
    end = Math.max(end, slot.end, slot.start + 30 * minute)
    const wide = Math.max(...group.map((g) => g.lane)) + 1
    for (const g of group) g.of = wide
  }
  return out
}
export function Plan({ state, now, when, place, add, edit, ask, back, detail }: PageProps & { when: number; back?: () => void; detail: (m: Meeting) => ReactNode }) {
  const today = dateKey(new Date(when)) === dateKey(new Date(now)), midnight = new Date(when).setHours(0, 0, 0, 0)
  const list = slots(state, when), order = ranked(state.items), left = waiting(state, order, when, now), { free, from, to } = hours(state, when, now)
  const [typing, type] = useState<number>()
  const [held, hold] = useState<{ id: string; by: number }>()
  const [open, setOpen] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const hourOf = (t: number) => Math.floor((t - midnight) / hour)
  const first = Math.max(0, Math.min(today ? hourOf(now) : 24, ...(today && now >= to ? [] : [today ? hourOf(Math.max(from, now)) : hourOf(from)]), ...list.filter((s) => s.end > (today ? now : 0)).map((s) => hourOf(s.start))))
  const last = Math.min(24, Math.max(first + 4, hourOf(to) + 1, ...list.map((s) => Math.ceil((s.end - midnight) / hour))))
  const start = midnight + first * hour, y = (t: number) => ((t - start) / hour) * tall
  const shown = list.filter((s) => s.end > start)
  const word = dayWord(when, now), date = new Date(when).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  const mine = list.filter((s) => s.item && s.item.status !== 'done'), planned = mine.reduce((n, s) => n + (s.end - s.start) / minute, 0), room = free.reduce((n, g) => n + g.to - g.from, 0) / minute
  const good = fit(state, order, when, now)
  const put = (i: DiaItem, at: number) => place([{ id: i.id, start: at }], `${i.title}, ${clock(at)}`)
  const gap = (i: DiaItem) => free.find((g) => g.to - g.from >= (i.estimate ?? usual) * minute)?.from
  const snap = (px: number) => start + Math.round((px / tall) * 4) * 15 * minute
  const within = (t: number, s: Slot) => Math.max(today ? Math.min(s.start, Math.ceil(now / (15 * minute)) * 15 * minute) : midnight, Math.min(t, midnight + 24 * hour - (s.end - s.start)))
  const week = state.plans.find((p) => p.level === 'week' && p.period === period('week', new Date(when)))
  const goals = planGoals(week?.goals ?? '').filter((g) => !week!.completedGoals?.includes(g) && !state.items.some((i) => i.captureKey === goalKey(week!.id, g))).slice(0, 4)
  const chosen = state.meetings.find((m) => m.id === open), clash = clashes(list.filter((s) => s.end > (today ? now : 0)))
  return <Two left={<>
    <Words text={`${date.replace(/^./, (c) => c.toUpperCase())}. ${planned ? `${plainly(planned).replace(/^./, (c) => c.toUpperCase())} planned` : 'Nothing planned yet'}, ${room >= 15 ? `${plainly(Math.round(room / 15) * 15)} free.` : 'no room left.'}`} />
    <div className="day-row">
      {back && <button className="btn" onClick={back}>Back to today</button>}
      {good.length > 0 && <button className="btn pr" title="Most important first, with room to spare" onClick={() => place(good.map((g) => ({ id: g.id, start: g.start, minutes: g.minutes })), `Planned ${count(good.length)}`)}>Fill my free time</button>}
      <button className="btn" onClick={() => ask(`Plan ${today ? 'the rest of today' : date} for me`)}><Sparkles size={14} />Suggest a plan</button>
    </div>
    {chosen && <><h3>{chosen.title}</h3>{detail(chosen)}</>}
    {clash.length > 0 && <div role="group" aria-label="Clashes">{clash.slice(0, 4).map((c, n) => { const own = [c.b, c.a].find((s) => s?.item)?.item, at = own && gap(own); return <Row key={n} title={c.a ? `${c.a.title} and ${c.b!.title} overlap` : `No break from ${clock(c.from)} to ${clock(c.to)}`} sub={c.a ? 'At ' + clock(c.from) : 'Meetings back to back.'}>
      {own && at !== undefined && <button className="btn" aria-label={`Move to ${clock(at)}: ${own.title}`} onClick={() => put(own, at)}>Move to {clock(at)}</button>}</Row> })}</div>}
    {left.length > 0 && <><h3>To place</h3>{left.slice(0, 12).map((i) => <div key={i.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', i.id); e.dataTransfer.effectAllowed = 'move' }}>
      <Row title={<button className="day-link plain" onClick={() => edit(i.id)}>{i.title}</button>} sub={[dueLabel(i, now, ''), lasts(i.estimate ?? usual)].filter(Boolean).join(' · ')}>
        {gap(i) !== undefined && <button className="btn" title={'Puts it at ' + clock(gap(i)!)} aria-label={`Plan ${i.title} at ${clock(gap(i)!)}`} onClick={() => put(i, gap(i)!)}>{clock(gap(i)!)}</button>}</Row></div>)}</>}
    {goals.length > 0 && <><h3>Goals for {period('week', new Date(when)) === period('week', new Date(now)) ? 'this week' : 'that week'}</h3>{goals.map((g) => <Row key={g} title={g}>
      <Icon label={`Make time for ${g}`} onClick={() => void add({ title: g, key: goalKey(week!.id, g), start: free.find((x) => x.to - x.from >= hour)?.from ?? free[0]?.from, due: endOfDay(when), minutes: 60 })}><Plus size={15} /></Icon></Row>)}</>}
  </>} right={<div className="day-hours" ref={grid} role="group" aria-label={'Hours for ' + word} style={{ height: (last - first) * tall }}
    onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
      e.preventDefault()
      const item = state.items.find((i) => i.id === e.dataTransfer.getData('text/plain')), at = snap(e.clientY - grid.current!.getBoundingClientRect().top - 6)
      if (item) put(item, today ? Math.max(at, Math.floor(now / (15 * minute)) * 15 * minute) : at)
    }}>
    {Array.from({ length: last - first }, (_, n) => {
      const at = start + n * hour, past = at + hour <= now
      return <div key={at} className={'day-hour' + (past ? ' past' : '')} style={{ top: n * tall }}><span>{clock(at).replace(/:00(?=\D)/, '')}</span>
        {typing === at ? <form onSubmit={(e) => {
          e.preventDefault()
          const text = new FormData(e.currentTarget).get('title') as string, entry = parseEntry(text, now)
          if (text.trim()) void add({ ...entry, start: Math.max(at, today ? Math.ceil(now / (15 * minute)) * 15 * minute : at), due: entry.due ?? endOfDay(when), by: false })
          type(undefined)
        }}><input name="title" autoFocus maxLength={500} aria-label={'Add at ' + clock(at)} placeholder="What will you do?" onBlur={(e) => { if (!e.target.value.trim()) type(undefined) }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); type(undefined) } }} /></form>
          : !past && <button aria-label={'Add at ' + clock(at)} title={'Add at ' + clock(at)} onClick={() => type(at)}><Plus size={14} /></button>}</div>
    })}
    {today && now > start && now < start + (last - first) * hour && <i className="day-now" style={{ top: y(now) }} />}
    {lanes(shown).map(({ slot: s, lane, of }) => {
      const by = held?.id === s.id ? held.by : 0, at = Math.max(s.start, start), height = Math.max(((s.end - at) / hour) * tall, 24) - 2
      const style = { top: y(at) + by, height, left: `calc(64px + (100% - 64px) * ${lane / of})`, width: `calc((100% - 64px) / ${of} - 4px)` }
      const name = `${s.title}, ${clock(s.start)} to ${clock(s.end)}`
      if (!s.item) return <button key={s.id} className="day-slot meet" style={style} title={name} aria-label={name} aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? '' : s.id)}>{s.title}</button>
      const i = s.item, done = i.status === 'done'
      const shift = (n: number) => { const t = within(s.start + n * 15 * minute, s); if (t !== s.start) place([{ id: i.id, start: t }], `${i.title}, ${clock(t)}`) }
      return <button key={s.id} className={'day-slot' + (done ? ' gone' : '') + (by ? ' held' : '')} style={style} title={name + (done ? '' : '. Drag to move it, or use the arrow keys. Delete takes it off.')} aria-label={name}
        onPointerDown={(e) => { if (done || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); hold({ id: s.id, by: 0 }); e.currentTarget.dataset.y = String(e.clientY) }}
        onPointerMove={(e) => { if (held?.id === s.id) hold({ id: s.id, by: Math.round((e.clientY - Number(e.currentTarget.dataset.y)) / (tall / 4)) * (tall / 4) }) }}
        onPointerCancel={() => hold(undefined)}
        onPointerUp={() => { const steps = Math.round(by / (tall / 4)); hold(undefined); if (steps) shift(steps); else edit(i.id) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); edit(i.id) }
          if (done) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); shift(e.key === 'ArrowDown' ? 1 : -1) }
          if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); place([{ id: i.id, start: null }], 'Taken off the plan') }
        }}>{s.title}</button>
    })}
  </div>} />
}

/* A week, a month or a quarter: what it is about, and what is on each day. */
export function spanName(level: 'week' | 'month' | 'quarter', at: number, now: number) {
  const key = period(level, new Date(at)), d = new Date(at)
  if (key === period(level, new Date(now))) return 'this ' + level
  if (key === period(level, new Date(moved(level, now, 1)))) return 'next ' + level
  if (key === period(level, new Date(moved(level, now, -1)))) return 'last ' + level
  if (level === 'week') return 'the week of ' + new Date(daysOf('week', at)[0]).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
  return (level === 'month' ? '' : 'the quarter from ') + (level === 'month' ? d : new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1)).toLocaleDateString(undefined, { month: 'long', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}
export function Period({ state, now, level, at, turn, report, ripple, add, visit, edit, ask, said, place }: PageProps & { level: 'week' | 'month' | 'quarter'; at: number; turn: (t?: number, level?: 'month') => void; report: (run: DiaRun) => ReactNode }) {
  const key = period(level, new Date(at)), current = key === period(level, new Date(now)), name = spanName(level, at, now)
  const plan = state.plans.find((p) => p.level === level && p.period === key)
  const goals = planGoals(plan?.goals ?? ''), finished = goals.filter((g) => plan?.completedGoals?.includes(g)).length
  const [text, change] = useKept<string | undefined>(`goals:${level}${key}`, undefined)
  const [adding, setAdding] = useKept(`goal:${level}${key}`, '')
  const [day, setDay] = useKept(`goal-day:${level}${key}`, '')
  const [no, refuse] = useState(() => localStorage.getItem('dia.refused') ?? '')
  const run = current ? state.runs.find((r) => r.job === level && r.status === 'done' && !!r.data?.goals && r.at >= (plan?.at ?? 0) && r.id !== no) : undefined
  const before = state.plans.filter((p) => p.level === level && p.period < key).sort((a, b) => b.period.localeCompare(a.period))[0]
  const over = planGoals(before?.goals ?? '').filter((g) => !before?.completedGoals?.includes(g) && !goals.includes(g))
  const weekly = level === 'week' && current ? state.runs.find((r) => r.job === 'weekly' && r.status === 'done' && r.at > now - 8 * 86400000) : undefined
  const write = (value: string, accepted = true) => { void safe(api.call('diaPlan', level as Level, planGoals(value).join('\n'), accepted, plan?.id, at)); ripple(0.5, 1); change(undefined) }
  const days = level === 'quarter' ? [] : daysOf(level, at), today = dateKey(new Date(now))
  const over7 = level === 'week' ? spread(state, ranked(state.items), days, now) : []
  // With a date it is a to-do on that day. Without one it is a goal for the whole time.
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!adding.trim()) return
    const entry = parseEntry(adding, now), due = entry.due ?? (day ? endOfDay(+new Date(day + 'T12:00')) : undefined)
    if (due) void add({ ...entry, due })
    else {
      const old = plan?.goals ?? '', accepted = plan?.accepted ?? true
      write([...goals, adding.trim()].join('\n'), accepted)
      said('Added to ' + name, () => void safe(api.call('diaPlan', level as Level, old, accepted, level + key, at)))
    }
    setAdding('')
    setDay('')
  }
  return <Two left={<>
    <div className="day-turn"><Icon label={'The ' + level + ' before'} onClick={() => turn(moved(level, at, -1))}><ChevronLeft size={17} /></Icon>
      <Words text={!goals.length ? `What should ${name} be about?` : finished === goals.length ? `Every goal for ${name} is done.` : plan!.accepted ? goals.length === 1 ? `One goal for ${name}, still open.` : `${finished ? Count(finished) : 'None'} of ${count(goals.length)} done ${current ? name : 'for ' + name}.` : `Dia drafted ${goals.length > 1 ? `${count(goals.length)} goals` : 'one goal'} for ${name}. Keep ${goals.length > 1 ? 'them' : 'it'}?`} />
      <Icon label={'The ' + level + ' after'} onClick={() => turn(moved(level, at, 1))}><ChevronRight size={17} /></Icon></div>
    {text !== undefined ? <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) write(text) }}>
      <textarea autoFocus aria-label={'Goals for ' + name} placeholder="One goal on each line" value={text} maxLength={10000} onChange={(e) => change(e.target.value)} />
      <div className="day-row"><button className="btn pr" disabled={!text.trim()}>Save</button><button type="button" className="btn" onClick={() => change(undefined)}>Cancel</button></div></form> : <>
      {goals.length > 0 && <div>{goals.map((g) => { const on = !!plan?.completedGoals?.includes(g), has = state.items.some((i) => i.captureKey === goalKey(plan!.id, g)); return <Row key={g} title={<button className={'day-goal' + (on ? ' on' : '')} role="checkbox" aria-checked={on} onClick={() => { void safe(api.call('diaCompleteGoal', plan!.id, g, !on)); if (!on) ripple(0.72, 1.2) }}><i>{on && <Check size={12} strokeWidth={3} />}</i>{g}</button>}>
        {!on && !has && <Icon label="Make a to-do from it" onClick={() => void add({ title: g, key: goalKey(plan!.id, g) })}><Plus size={15} /></Icon>}</Row> })}
        <div className="day-bar" role="img" aria-label={`${finished} of ${goals.length} done`}><i style={{ width: (finished / goals.length) * 100 + '%' }} /></div></div>}
      <form className="day-put" onSubmit={submit}><input value={adding} maxLength={500} aria-label={'Add to ' + name} placeholder="A goal, or a to-do with a date" onChange={(e) => setAdding(e.target.value)} />
        <DateField label="On which day" title="Leave empty for a goal" from={current || !days.length ? undefined : dateKey(new Date(days[0]))} value={day} onChange={setDay} />{adding.trim() && <button className="btn pr">Add</button>}</form>
      <div className="day-row">
        {goals.length > 0 && !plan!.accepted && <button className="btn pr" onClick={() => write(plan!.goals)}>Keep {goals.length > 1 ? 'them' : 'it'}</button>}
        {goals.length > 0 && <button className="btn" onClick={() => change(plan?.goals ?? '')}>Change</button>}
        <button className="btn" onClick={() => (current ? void openRun(level) : ask(`Suggest goals for ${name}, starting ${new Date(level === 'quarter' ? at : days[0]).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`))}><Sparkles size={14} />Suggest goals</button>
        {over7.length > 1 && <button className="btn" title="Each on the least busy day that is still in time" onClick={() => place(over7, `Planned ${count(over7.length)} over the week`)}><CalendarRange size={14} />Spread my to-dos</button>}
        {!current && <button className="btn" onClick={() => turn()}>Back to this {level}</button>}</div>
    </>}
    {run && run.data!.goals!.join() !== goals.join() && <><h3>Dia suggests</h3>{run.data!.goals!.map((g) => <Row key={g} title={g} />)}
      <div className="day-row"><button className="btn pr" onClick={() => write(run.data!.goals!.join('\n'))}>Use these</button><button className="btn" onClick={() => { localStorage.setItem('dia.refused', run.id); refuse(run.id) }}>No</button></div></>}
    {over.length > 0 && text === undefined && at >= now - 86400000 * 92 && <><h3>Left from before</h3>{over.slice(0, 4).map((g) => <Row key={g} title={g}><button className="btn" onClick={() => write([...goals, g].join('\n'), plan?.accepted ?? true)}>Bring it</button></Row>)}</>}
    {weekly && report(weekly)}
  </>} right={level === 'quarter' ? [0, 1, 2].map((n) => {
    const d = new Date(at), month = +new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3 + n, 1), mine = state.plans.find((p) => p.level === 'month' && p.period === period('month', new Date(month))), list = planGoals(mine?.goals ?? '')
    return <Row key={month} title={<button className="day-link plain" onClick={() => turn(month, 'month')}>{new Date(month).toLocaleDateString(undefined, { month: 'long' })}</button>} sub={list.length ? list.slice(0, 4).join(', ') + (list.length > 4 ? ` and ${count(list.length - 4)} more` : '') : 'No goals yet'}>
      {list.length > 0 && <small>{list.filter((g) => mine!.completedGoals?.includes(g)).length} of {list.length}</small>}</Row>
  }) : <div className={'day-grid ' + level} role="group" aria-label={'Days of ' + name}>
    {level === 'month' && daysOf('week', now).map((d) => <span key={d} className="day-name" aria-hidden="true">{new Date(d).toLocaleDateString(undefined, { weekday: 'short' })}</span>)}
    {days.map((d, n) => {
      const on = things(state, d + 12 * hour), date = new Date(d), id = dateKey(date), room = level === 'week' ? 6 : 2, did = state.days[id]
      const short = level === 'week' ? date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }) : date.getDate()
      const meets = on.filter((t) => t.meeting).length, todo = on.length - meets
      return <div key={d} className={'day-cell' + (id === today ? ' now' : '') + (id < today ? ' past' : '')} style={n === 0 && level === 'month' ? { gridColumnStart: ((date.getDay() + 6) % 7) + 1 } : undefined}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const item = state.items.find((i) => i.id === e.dataTransfer.getData('text/plain')); if (item && id >= today) { const due = item.due; setTask(item.id, { due: endOfDay(d) }); said(`${item.title}, ${dayWord(d, now)}`, () => setTask(item.id, { due: due ?? null })) } }}>
        <button className="day-date" onClick={() => visit(d + 12 * hour)} aria-label={[level === 'week' ? `${short} ${date.toLocaleDateString(undefined, { month: 'long' })}` : date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }), todo && `${todo} to do`, meets && `${meets} ${meets > 1 ? 'meetings' : 'meeting'}`].filter(Boolean).join(', ')}>{short}</button>
        {on.slice(0, on.length > room ? room - 1 : room).map((t) => <button key={t.id} tabIndex={level === 'month' ? -1 : 0} className={'day-thing' + (t.meeting ? ' meet' : '')} title={t.title + (t.start ? ', ' + clock(t.start) : '')} draggable={!!t.item && !t.start} onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)} onClick={() => (t.item ? edit(t.id) : visit(d + 12 * hour))}>{level === 'week' && t.start ? clock(t.start) + ' ' : ''}{t.title}</button>)}
        {on.length > room && <small>{on.length - room + 1} more</small>}
        {level === 'week' && id >= today && load(state, d + 12 * hour) >= 60 && <small className="day-load">{lasts(Math.round(load(state, d + 12 * hour) / 15) * 15)}</small>}
        {id < today && !on.length && !!did && <small>{did} done</small>}
      </div>
    })}
  </div>} />
}

/* One to-do, with everything about it. */
const lengths = [15, 30, 45, 60, 90, 120, 180]
const forInput = (t: number) => `${dateKey(new Date(t))}T${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`
export function Todo({ item, tags, close, acts, drop, ask, off, said, state, now }: { item: DiaItem; tags: string[]; close: () => void; drop: () => void } & Pick<PageProps, 'acts' | 'ask' | 'off' | 'said' | 'state' | 'now'>) {
  const [who, setWho] = useState(item.waiting?.who ?? ''), [raise, setRaise] = useState(item.raise ?? '')
  const tick = useTicking(!!item.timing), usualTime = usually(state.took, item.title), ahead = state.meetings.filter((m) => m.end > now)
  const people = [...new Set([...state.items.flatMap((i) => i.waiting?.who ?? []), ...ahead.flatMap(peopleIn)])].sort()
  const keepWho = (name: string) => { if (name.trim() !== (item.waiting?.who ?? '')) put({ waiting: name.trim() ? { who: name.trim().slice(0, 80) } : null }) }
  const keepRaise = (name: string) => { if (name.trim() !== (item.raise ?? '')) put({ raise: name.trim() || null }) }
  const [title, setTitle] = useState(item.title)
  const [detail, setDetail] = useState(item.detail)
  const [step, setStep] = useKept(`step:${item.id}`, '')
  const box = useRef<HTMLElement>(null)
  const put = (patch: TaskEdit) => setTask(item.id, patch)
  const kept = (item.tags ?? []).join(', ')
  const [lists, setLists] = useState(kept)
  // What is saved shows, unless more was typed since.
  const sent = useRef(kept)
  useEffect(() => { const was = sent.current; sent.current = kept; setLists((now) => (now === was ? kept : now)) }, [kept])
  const keepLists = (said: string) => { sent.current = said; const next = said.split(',').map((t) => t.trim().replace(/^#/, '').slice(0, 40)).filter(Boolean).slice(0, 12); if (next.join() !== (item.tags ?? []).join()) put({ tags: next }) }
  useEffect(() => { box.current?.focus() }, [])
  const steps = item.steps ?? [], day = item.due ? dateKey(new Date(item.due)) : '', time = timed(item.due) ? forInput(item.due!).slice(11) : ''
  const due = (d: string, t: string) => put({ due: d ? (t ? +new Date(`${d}T${t}`) : endOfDay(+new Date(d + 'T12:00'))) : null })
  const begins = item.start ? forInput(item.start).slice(11) : ''
  const line = (label: string, control: ReactNode) => <label className="day-field"><span>{label}</span>{control}</label>
  return <aside className="day-todo" ref={box} tabIndex={-1} aria-label="To-do" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); (document.activeElement as HTMLElement | null)?.blur(); close() } }}>
    <header><button className="btn pr" onClick={() => { acts.done(item); close() }}>Done</button><button className="btn" onClick={() => { acts.later(item); close() }}>Tomorrow</button><button className="btn" onClick={() => { drop(); close() }}>{item.repeat ? 'Skip this one' : 'Drop'}</button><span /><Icon label="Close" onClick={close}><X size={17} /></Icon></header>
    <textarea className="day-title" rows={1} aria-label="Title" value={title} maxLength={500} onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
      onBlur={() => { if (!title.trim()) setTitle(item.title); else if (title.trim() !== item.title) put({ title: title.trim() }) }} />
    {item.why && <p>{item.why}</p>}
    {off(item)}
    <div className="day-row day-tools"><ClockButton item={item} />{worked(item, tick) >= minute && <small>{spentWords(worked(item, tick))} spent</small>}<Icon label={item.chat ? 'Open the chat about this' : 'Work on it in a chat'} onClick={() => void workInChat(item)}><ChatIcon size={15} /></Icon>
      <Icon label={item.countdown ? 'Stop counting down to it' : 'Count down the days to it'} pressed={!!item.countdown} onClick={() => put({ countdown: !item.countdown, ...(!item.countdown && !item.due ? { due: endOfDay(now) } : {}) })}><Hourglass size={15} /></Icon>
      {!!item.steps?.length && <Icon label="Keep these steps as a checklist" onClick={() => void safe(api.call('diaSaveChecklist', { name: item.title.slice(0, 200), steps: item.steps!.map((s) => s.text) })).then((id) => { if (id) said('Kept as a checklist', () => void safe(api.call('diaDropChecklist', id))) })}><ListPlus size={15} /></Icon>}
      {!item.someday && !item.repeat && <Icon label="Move to Someday" onClick={() => { void editMany([{ id: item.id, patch: { someday: true } }], 'Moved to Someday', said); close() }}><Archive size={15} /></Icon>}</div>
    {item.url && <button className="day-link" onClick={() => openLink(item.url)}>{'Open in ' + sourceName(item.source)}<ArrowUpRight size={13} /></button>}
    <textarea aria-label="Notes" placeholder="Notes" value={detail} maxLength={10000} onChange={(e) => setDetail(e.target.value)} onBlur={() => { if (detail.trim() !== item.detail) put({ detail: detail.trim() }) }} />
    <div className="day-steps">{steps.map((s, n) => <div key={n}><button className={'day-goal' + (s.done ? ' on' : '')} role="checkbox" aria-checked={s.done} onClick={() => put({ steps: steps.map((x, k) => (k === n ? { ...x, done: !x.done } : x)) })}><i>{s.done && <Check size={12} strokeWidth={3} />}</i>{s.text}</button>
      <Icon label={'Remove step ' + s.text} onClick={() => put({ steps: steps.filter((_, k) => k !== n) })}><X size={14} /></Icon></div>)}
      <form onSubmit={(e) => { e.preventDefault(); if (step.trim()) put({ steps: [...steps, { text: step.trim(), done: false }] }); setStep('') }}><input aria-label="Add a step" placeholder="Add a step" value={step} maxLength={300} onChange={(e) => setStep(e.target.value)} />
        <Icon label="Suggest steps" onClick={() => { ask(`Break this to-do into small steps: ${item.title}`); close() }}><ListChecks size={16} /></Icon></form></div>
    {line('Due', <span><DateField label="Due day" empty="No date" value={day} onChange={(d) => due(d, time)} /><TimeField className="" optional label="Due time" title="With a time, you are reminded" disabled={!day} value={time} onChange={(t) => due(day, t)} /></span>)}
    {!!item.due && timed(item.due) && line('Remind me', <Dropdown className="fill" label="Remind me" value={item.remind ?? 0} onChange={(n) => put({ remind: n || null })} options={[...new Set([0, 10, 30, 60, 1440, item.remind ?? 0])].sort((a, b) => a - b).map((n) => ({ value: n, label: !n ? 'When it is due' : n === 1440 ? 'The day before' : `${lasts(n)} before` }))} />)}
    {line('Planned', <span><DateField label="Planned day" empty="Not planned" value={item.start ? dateKey(new Date(item.start)) : ''} onChange={(d) => put({ start: d ? +new Date(`${d}T${begins || '09:00'}`) : null })} /><TimeField className="" label="Planned time" disabled={!item.start} value={begins} onChange={(t) => put({ start: +new Date(`${dateKey(new Date(item.start!))}T${t}`) })} /></span>)}
    {line('Takes', <Dropdown className="fill" label="Takes" value={item.estimate ?? 0} onChange={(n) => put({ estimate: n || null })} options={[{ value: 0, label: 'Not sure' }, ...[...new Set([...lengths, ...(item.estimate ? [item.estimate] : [])])].sort((a, b) => a - b).map((n) => ({ value: n, label: lasts(n) }))]} />)}
    {usualTime && usualTime !== item.estimate && line('', <button type="button" className="btn" title="From the times you finished this before" onClick={() => put({ estimate: usualTime })}>Usually {lasts(usualTime)}</button>)}
    {line('Repeats', <Dropdown className="fill" label="Repeats" value={item.repeat ?? ''} onChange={(v) => put({ repeat: (v || null) as Repeat | null, ...(v ? {} : { every: null, fromDone: false }), ...(v && !item.due ? { due: endOfDay(Date.now()) } : {}) })} options={[{ value: '', label: 'Never' }, ...repeats.map((r) => ({ value: r as string, label: repeatWords[r] }))]} />)}
    {item.repeat && line('', <span>{item.repeat !== 'weekday' && <Dropdown className="fill" label="How often" value={item.every ?? 1} onChange={(n) => put({ every: n > 1 ? n : null })} options={[...new Set([1, 2, 3, 4, 6, item.every ?? 1])].sort((a, b) => a - b).map((n) => ({ value: n, label: repeating({ repeat: item.repeat, every: n }) }))} />}
      <Dropdown className="fill" label="Counted from" value={item.fromDone ? 'done' : 'due'} onChange={(v) => put({ fromDone: v === 'done' })} options={[{ value: 'due', label: 'From its date' }, { value: 'done', label: 'Once done' }]} /></span>)}
    {line('Priority', <Dropdown className="fill" label="Priority" value={taskPriority(item)} onChange={(p) => put({ priority: p as DiaItem['priority'] })} options={taskPriorities.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))} />)}
    {line('Lists', <Suggest many aria-label="Lists" placeholder="home, launch" value={lists} onChange={setLists} options={tags} onPick={keepLists} onBlur={() => keepLists(lists)} />)}
    {line('Waiting for', <Suggest aria-label="Waiting for" placeholder="Someone else has it" maxLength={80} value={who} onChange={setWho} options={people} onPick={keepWho} onBlur={() => keepWho(who)} />)}
    {item.waiting && line('Ask again', <DateField label="Ask again on" empty="In two days" value={item.until ? dateKey(new Date(item.until)) : ''} onChange={(d) => put({ waiting: { who: item.waiting!.who, ...(d ? { until: +new Date(d + 'T09:00') } : {}) } })} />)}
    {line('Bring up', <Suggest aria-label="Bring up" placeholder="A meeting, or who is in it" maxLength={200} value={raise} onChange={setRaise} options={[...new Set([...ahead.filter((m) => !m.alone).map((m) => m.title), ...ahead.flatMap(peopleIn)])]} onPick={keepRaise} onBlur={() => keepRaise(raise)} />)}
    {item.due && timed(item.due) && rings(item) > Date.now() && <p className="day-note">You will be reminded {dayWord(rings(item), Date.now())} at {clock(rings(item))}, while Thunder is open.</p>}
  </aside>
}

/* A question, its answer, and what it offers to change. */
export interface Asked { text: string; run?: DiaRun }
const say = (c: Change, now: number) => {
  const day = (t: number) => dayWord(t, now) + (timed(t) ? ' at ' + clock(t) : '')
  if (c.kind === 'goal') return `Goal for ${spanName(c.level as 'week', c.when!, now)}`
  if (c.kind === 'event') return `In your day, ${day(c.start!)} to ${clock(c.end!)}`
  if (c.kind === 'done') return 'Tick it off'
  if (c.kind === 'drop') return 'Drop it'
  if (c.kind === 'steps') return 'Add steps: ' + c.steps!.join(', ')
  return [c.kind === 'todo' ? 'New to-do' : 'Move it', c.start && 'planned ' + day(c.start), c.due && 'due ' + day(c.due), c.minutes && lasts(c.minutes), c.repeat && repeatWords[c.repeat].toLowerCase()].filter(Boolean).join(', ')
}
export function Answer({ asked, state, now, ask, close, said, ripple }: PageProps & { asked: Asked; close: () => void }) {
  const run = state.runs.find((r) => r.id === asked.run?.id) ?? asked.run, changes = run?.data?.changes ?? []
  const [off, setOff] = useState<number[]>([])
  const picks = changes.map((_, n) => n).filter((n) => !off.includes(n))
  if (!run) return <Two left={<><p>{asked.text}</p><Words text={state.runs.find((r) => r.status === 'running' && r.job === 'ask' && r.asked === asked.text)?.text || 'Let me look.'} /><div className="day-row"><button className="btn" onClick={() => { void safe(api.call('diaStop', 'ask')); close() }}>Stop</button></div></>} />
  if (run.status !== 'done') return <Two left={<><p>{asked.text}</p><Words text="That did not work." /><p>{run.text}</p><div className="day-row"><button className="btn pr" onClick={() => ask(asked.text)}>Try again</button><button className="btn" onClick={close}>Close</button></div></>} />
  const answer = (run.data?.glance ?? run.text).replace(/[[\]|]/g, ''), items = run.data?.items ?? []
  return <Two left={<><p>{asked.text}</p>{answer.length > 140 ? <p className="day-said">{answer}</p> : <Words text={answer} />}
    {items.length > 0 && <div className="day-found">{items.map((x, n) => <Row key={n} title={x.url ? <button className="day-link plain" title={'Open in ' + sourceName(x.source ?? '')} onClick={() => openLink(x.url!)}>{x.title}<ArrowUpRight size={14} /></button> : x.title}
      sub={[x.who, x.at && `${dayWord(x.at, now)} at ${clock(x.at)}`].filter(Boolean).join(', ')}>{x.due && <span className={'day-by' + (x.due < now ? ' late' : '')}>{x.due < now ? 'Was due ' : 'Due '}{dayWord(x.due, now)}</span>}{x.why && <p>{x.why}</p>}</Row>)}</div>}
    {run.data?.rest && <p>{run.data.rest}</p>}<div className="day-row"><button className={'btn' + (changes.length ? '' : ' pr')} onClick={close}>Close</button></div></>}
    right={(changes.length > 0 || !!run.unread?.length) && <>{changes.length > 0 && <><h3>{run.applied ? 'Changed' : 'Shall I?'}</h3>
      {changes.map((c, n) => <Row key={n} title={run.applied ? c.title : <button className={'day-goal' + (off.includes(n) ? '' : ' yes')} role="checkbox" aria-checked={!off.includes(n)} onClick={() => setOff(off.includes(n) ? off.filter((x) => x !== n) : [...off, n])}><i>{!off.includes(n) && <Check size={12} strokeWidth={3} />}</i>{c.title}</button>} sub={say(c, now)} />)}
      {!run.applied && <div className="day-row"><button className="btn pr" disabled={!picks.length} onClick={async () => {
        const n = await safe(api.call('diaApply', run.id, picks))
        if (n) { ripple(0.5, 1); said(n > 1 ? `${Count(n)} changes made` : 'Done', () => void safe(api.call('diaUnapply', run.id))) }
      }}>{picks.length > 1 ? `Do these ${count(picks.length)}` : 'Do it'}</button></div>}</>}{!!run.unread?.length && <Unreads rows={run.unread} />}</>} />
}
