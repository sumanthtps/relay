import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, AudioLines, Bell, BellRing, CalendarClock, Check, CircleAlert, Copy, Download, Inbox, ListChecks, Pencil, Plus, Settings2, Sparkles, Square, X, MessageSquareText } from 'lucide-react'
import { dateKey, period, sources, type DiaItem, type DiaRun, type Job, type Meeting, type RunData, type Source, type TaskEdit } from '../../shared/dia'
import {
  asksSomething, booked, captured, Count, clock, count, dayWord, dueLabel, endOfDay, finishedToday, floating, freeAfter, glanceParts, meetingsOn, parseEntry, pastedLines, plain, ranked, refItem, spoken, spokenPlan, timeline, todaysBrief, todaysStories, viewAt,
  type Entered, type Line, type Timeline
} from '../../shared/dia-day'
import { Scene, type Zoom } from './day/scene'
import { read, type Reading } from './day/voice'
import { copyText, openLink, recapText, reportText, saveText, sourceName } from './day/text'
import { Due, Icon, Row, Two, Words, type PageProps, type State } from './day/bits'
import { about, Answer, Period, Plan, Todo, type Asked } from './day/plan'
import { openRun as runJob } from './day/run'
import { Apps, freshDrafts, troubles } from './day/apps'
import { joinLink, raised, repeats, slots, things, usual } from '../../shared/dia-plan'
import { Checklists, ClockButton, ClockPill, Decisions, editMany, Habits, Pasted, PutOff, Raise, Standup, Strip } from './day/more'
import { api, safe, set, toast, useAssistant, useStore, useKept } from './store'
import { Dropdown } from './Dropdown'
import { useAway } from './popover'
import './dia-day.css'

const settings = () => set({ settingsOpen: true, settingsTab: 'dia-ai' })
const zooms: Zoom[] = ['day', 'week', 'month', 'quarter']
const minute = 60000
const working: Record<Job, string> = {
  morning: 'Writing your brief', pending: 'Checking your apps', daily: 'Summing up the day', weekly: 'Summing up the week', quarter: 'Drafting the quarter', month: 'Drafting the month',
  week: 'Drafting the week', day: 'Planning the day', calendar: 'Reading your calendar', prep: 'Preparing your meeting', after: 'Writing the recap', digest: 'Choosing your stories', ask: 'Looking that up'
}
export function useDia() {
  const [state, update] = useState<State>()
  useEffect(() => {
    let alive = true
    const load = () => void safe(api.call('diaState')).then((x) => { if (alive && x) update(x) })
    load()
    const off = api.on((e) => { if (e.type === 'dia') load() })
    return () => { alive = false; off() }
  }, [])
  return state
}

export function DiaDay() {
  const state = useDia()
  if (!state) return <div className="day" role="status" aria-label="Loading your day" />
  return <Day state={state} />
}

function Day({ state }: { state: State }) {
  const [now, setNow] = useState(Date.now)
  const [time, setTime] = useState(now)
  const [zoom, setZoom] = useState<Zoom>('day')
  const [other, setOther] = useState<number | null>(null)
  const [following, follow] = useState(true)
  const [pick, setPick] = useState('')
  const [query, setQuery] = useKept('dia-daily', '')
  const [sheet, setSheet] = useState(false)
  const [pasted, paste] = useState('')
  // Which week, month or quarter is shown when it is not this one.
  const [span, setSpan] = useState<number | null>(null)
  const [planning, setPlanning] = useState(false)
  const [apps, setApps] = useState(false)
  const [editing, edit] = useState('')
  const [asked, setAsked] = useState<Asked>()
  const [focused, focus] = useState(false)
  const assistant = useAssistant()
  const [undo, setUndo] = useState<{ text: string; back: () => void }>()
  const [voice, setVoice] = useState<{ lines: Line[]; line: number; char: number; quiet: boolean; mute: boolean }>()
  const [closed, setClosed] = useState(() => localStorage.getItem('dia.closed') === dateKey(new Date()))
  const [failedAway, dismiss] = useState('')
  const target = useStore((s) => s.diaTarget)
  const refs = { box: useRef<HTMLElement>(null), gl: useRef<HTMLCanvasElement>(null), arc: useRef<HTMLCanvasElement>(null), sun: useRef<HTMLDivElement>(null), stops: useRef<HTMLDivElement>(null), work: useRef<HTMLDivElement>(null), page: useRef<HTMLDivElement>(null), when: useRef<HTMLButtonElement>(null), box2: useRef<HTMLInputElement>(null) }
  const scene = useRef<Scene>(null)
  useAway(focused && !query && !sheet && !asked, { el: () => refs.box2.current, holds: (n) => !!n.closest('.day-ask'), close: () => focus(false) })
  const reading = useRef<Reading>(null)
  const { settings: s } = state

  const setup = !s.enabled && !s.ai && !s.sources.length && !state.runs.length
  const day = useMemo(() => timeline(state, now), [state, now])
  const work = useMemo(() => floating(state.items, now), [state.items, now])
  const open = state.items.filter((i) => i.status === 'open' && !i.someday)
  const done = state.items.filter((i) => finishedToday(i, now)).length
  const { view, meeting } = viewAt(day, time, now, s.lead)
  const shown = closed && view === 'close' && time >= now - 5 * minute ? 'night' : view
  const running = state.runs.find((r) => r.status === 'running' && r.job !== 'ask')
  const failed = state.runs.find((r) => r.at > now - 12 * 3600000 && r.job !== 'after' && r.job !== 'ask')
  const ahead = useMemo(() => {
    const out: Record<string, number> = {}
    if (zoom !== 'day') for (let i = -1; i < 100; i++) { const t = new Date(span ?? now); t.setDate(t.getDate() - 7 + i); const n = things(state, +t).length; if (n) out[dateKey(t)] = n }
    return out
  }, [state, zoom, span, dateKey(new Date(now))])
  const data = { planned: day.planned, ahead, now, from: day.from, to: day.to, meetings: day.meetings, stops: day.stops, work: work.map((i) => ({ id: i.id, done: i.status === 'done' })), days: state.days, done }

  const latest = useRef({ day })
  latest.current = { day }

  useEffect(() => {
    const el = { box: refs.box.current!, gl: refs.gl.current!, arc: refs.arc.current!, sun: refs.sun.current!, stops: refs.stops.current!, work: refs.work.current!, page: refs.page.current! }
    const made = (scene.current = new Scene(el, data, {
      moved: (t, still) => {
        // The words change with the hour, not with every pixel.
        setTime((old) => (still || Math.abs(old - t) > 4 * minute ? t : old))
        el.sun.setAttribute('aria-valuenow', String(Math.round((t - latest.current.day.from) / minute)))
      },
      label: (text, spokenTime) => {
        refs.when.current!.textContent = text
        el.sun.setAttribute('aria-valuetext', spokenTime)
      }
    }))
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => { clearInterval(timer); reading.current?.stop(); made.close(); scene.current = null }
  }, [])
  useEffect(() => { scene.current?.set(data) }, [state, now, ahead])
  useEffect(() => { if (following && !voice && zoom === 'day' && other === null) scene.current?.put(now) }, [now, following])
  // The first look of the day begins with the brief.
  useEffect(() => {
    const today = dateKey(new Date(now)), brief = todaysBrief(state, now)
    if (setup || target || !brief || localStorage.getItem('dia.seen') === today) return
    localStorage.setItem('dia.seen', today)
    if (now < day.close - 60 * minute && view !== 'live') go(day.brief)
  }, [state.runs])
  useEffect(() => {
    if (!target) return
    set({ diaTarget: undefined })
    if ((target.job as string) === 'todo') return edit(target.id)
    const m = state.meetings.find((x) => x.id === target.id), run = state.runs.find((r) => r.id === target.id)
    if (m) { if (dateKey(new Date(m.start)) === dateKey(new Date(now))) go(target.job === 'prep' ? m.start - 5 * minute : target.job === 'after' ? m.end + 5 * minute : m.start + minute); else visit(m.start) }
    else if (target.job === 'digest') go(day.read ?? day.brief)
    else if (['week', 'month', 'quarter'].includes(target.job)) look(target.job as Zoom)
    else if (target.job === 'weekly') look('week')
    else if (run && dateKey(new Date(run.at)) !== dateKey(new Date(now))) visit(run.at)
    else if (target.job === 'morning') go(day.brief)
    else if (target.job === 'daily') go(day.close)
  }, [target])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); refs.box2.current?.focus() }
      if (e.key === 'Escape') { if (reading.current) hush(); else { setSheet(false); setQuery(''); edit(''); paste('') } }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])
  useEffect(() => { if (!undo) return; const t = window.setTimeout(() => setUndo(undefined), 6000); return () => clearTimeout(t) }, [undo])

  function hush() {
    if (!reading.current) return
    reading.current.stop()
    reading.current = null
    scene.current!.voice = 0
    scene.current!.wander()
    setVoice(undefined)
  }
  const clear = () => { hush(); setPlanning(false); setApps(false); setAsked(undefined); setSpan(null) }
  function go(t: number, still = false) { clear(); follow(still); setZoom('day'); setOther(null); scene.current?.go(t) }
  function look(z: Zoom) { clear(); setZoom(z); setOther(null); scene.current?.show(z); if (z === 'day' && following) scene.current?.put(now) }
  function visit(t: number) {
    if (dateKey(new Date(t)) === dateKey(new Date(now))) return look('day')
    clear(); setZoom('day'); setOther(t); scene.current?.show('day', t)
  }
  function turn(z: Exclude<Zoom, 'day'>, t?: number) {
    clear(); setZoom(z); setOther(null)
    const same = t === undefined || period(z, new Date(t)) === period(z, new Date(now))
    setSpan(same ? null : t)
    scene.current?.show(z, same ? null : t)
  }
  async function ask(text: string) {
    hush(); setSheet(false); setQuery(''); setApps(false); setAsked({ text })
    const run = await safe(api.call('diaAsk', text.slice(0, 2000)))
    setAsked((a) => (a?.text !== text || a.run ? a : run ? { text, run } : undefined))
  }
  function listen() {
    if (reading.current) { hush(); scene.current?.go(following ? Date.now() : time, 700); return }
    const at = scene.current!, home = at.time, quiet = !!state.recording && state.recording !== 'wake' && state.recording !== 'voice' || day.meetings.some((m) => !m.alone && m.start <= now && m.end > now)
    at.stop()
    const lines: Line[] = setup ? [{ text: 'Choose what I may read, and I will start your mornings.' }]
      : other !== null ? [{ text: pastLine(state, other, now) }] : zoom === 'day' ? spoken(state, now) : spokenPlan(state, zoom, now)
    at.voice = quiet ? 0.25 : 1
    setVoice({ lines, line: 0, char: 0, quiet, mute: quiet })
    reading.current = read(lines.map((l) => l.text), quiet, {
      line: (line) => {
        const l = lines[line]
        if (zoom === 'day' && other === null && l.at) at.wander(l.at)
        if (l.item) { setPick(l.item); at.touch(l.item) }
        setVoice((v) => v && { ...v, line, char: 0 })
      },
      word: (line, char) => setVoice((v) => v && (v.line === line ? { ...v, char } : v)),
      silent: () => setVoice((v) => v && { ...v, mute: true }),
      done: () => { hush(); if (zoom === 'day' && other === null) at.go(home, 900) }
    })
  }

  function change(items: DiaItem[], status: DiaItem['status'], text: string, until?: number) {
    if (!items.length) return
    if (status === 'done') items.forEach((i) => scene.current?.sink(i.id))
    void safe(api.call('diaTaskStatuses', items.map((i) => ({ id: i.id, status, until }))))
    setUndo({ text, back: () => void safe(api.call('diaTaskStatuses', items.map((i) => ({ id: i.id, status: 'open' as const })))) })
  }
  const tomorrow = () => tomorrowAt(state, now)
  const acts = {
    done: (i: DiaItem) => change([i], 'done', i.title + ', done'),
    later: (i: DiaItem) => change([i], 'snoozed', 'Moved to tomorrow', tomorrow())
  }
  const place: PageProps['place'] = (rows, text) => {
    const before = rows.flatMap(({ id }) => { const i = state.items.find((x) => x.id === id); return i ? [{ id, start: i.start ?? null, minutes: i.estimate ?? null }] : [] })
    void safe(api.call('diaPlace', rows))
    setUndo({ text, back: () => void safe(api.call('diaPlace', before)) })
  }
  async function add(entry: Entered & { detail?: string; url?: string; key?: string }) {
    const r = await safe(api.call('diaCaptureTask', { ...captured(entry), detail: entry.detail, url: entry.url, captureKey: entry.key }))
    if (!r) return
    scene.current?.ripple(0.5, 1)
    if (r.added) setUndo({ text: 'Added to your to-dos', back: () => void safe((entry.repeat ? api.call('diaEditTask', r.id, { repeat: null }) : Promise.resolve()).then(() => api.call('diaTaskStatuses', [{ id: r.id, status: 'archived' as const }]))) })
    else toast('Already in your to-dos')
  }

  function closeDay(moves: Move[]) {
    if (moves.length) void safe(api.call('diaTaskStatuses', moves))
    localStorage.setItem('dia.closed', dateKey(new Date(now)))
    setClosed(true)
    go(day.to)
    setUndo({ text: 'Closed the day', back: () => {
      if (moves.length) void safe(api.call('diaTaskStatuses', moves.map(({ id }) => ({ id, status: 'open' as const }))))
      localStorage.removeItem('dia.closed')
      setClosed(false)
      go(day.close)
    } })
  }

  const chosen = [...work, ...open].find((i) => i.id === pick) ?? work.find((i) => i.status === 'open') ?? work[0]
  const said: PageProps['said'] = (text, back) => setUndo({ text, back })
  const off = (i: DiaItem) => <PutOff item={i} said={said} ask={(text) => void ask(text)} drop={() => { change([i], 'archived', i.title + ', dropped'); edit('') }} />
  const pane = chosen && <Work key={chosen.id} item={chosen} now={now} acts={acts} edit={edit} off={off} />
  const page: PageProps = { state, now, day, work, chosen, pane, acts, change, add, go, setPick: (id) => setPick(id), pick: chosen?.id, ripple: (x, f) => scene.current?.ripple(x, f), look, place, edit, ask: (text) => void ask(text), visit, said, off }
  const todo = state.items.find((i) => i.id === editing), future = other !== null && other > now, asks = asksSomething(query)
  const timing = state.items.find((i) => i.timing)
  const unread = troubles(s, state.reads), drafts = freshDrafts(state.slack)
  const byHour = !asked && !voice && !apps && zoom === 'day' && (planning || future)

  return (
    <div className={'day' + (byHour || (!asked && !voice && !apps && (zoom === 'week' || zoom === 'month')) ? ' planning' : '')} ref={refs.page}>
      <section className="day-scene" ref={refs.box} aria-label="The day" data-view={zoom === 'day' && other === null ? shown : ''}
        onClick={(e) => { if (zoom === 'day' || (e.target as HTMLElement).closest('button,[role=slider]')) return; visit(scene.current!.dayAt(e.clientX)) }}>
        <canvas ref={refs.gl} aria-hidden="true" /><canvas ref={refs.arc} aria-hidden="true" />
        <div className="day-left">
          <button ref={refs.when} className="day-pill" title="Back to now" onClick={() => { go(Date.now(), true) }} />
          <button className="day-pill" aria-pressed={!!voice} onClick={listen}><AudioLines size={17} />{voice ? 'Stop' : 'Listen'}</button>
          {zoom === 'day' && other === null && <button className="day-pill" aria-pressed={planning} onClick={() => { const on = !planning; clear(); setPlanning(on) }}><CalendarClock size={16} />Plan</button>}
          {(s.sources.length > 0 || state.slack?.on) && <button className={'day-pill' + (unread.length ? ' warn whole' : '')} aria-pressed={apps} onClick={() => { const on = !apps; clear(); setApps(on) }}>{unread.length ? <CircleAlert size={16} /> : <Inbox size={16} />}{unread.length === 1 ? `Couldn’t read ${sourceName(unread[0].source)}` : unread.length ? `Couldn’t read ${unread.length} apps` : 'Apps'}</button>}
          {drafts > 0 && !apps && <button className="day-pill" onClick={() => { clear(); setApps(true) }}><MessageSquareText size={16} />{drafts} Slack {drafts === 1 ? 'draft' : 'drafts'}</button>}
          {timing && <ClockPill item={timing} edit={edit} />}
          {running && <button className="day-pill busy" title="Stop" onClick={() => void safe(api.call('diaStop', running.job))}>{working[running.job]}<Square size={11} fill="currentColor" /></button>}
          {!running && failed?.status === 'failed' && failed.id !== failedAway && failed.text !== 'Run stopped.' && (
            <span className="day-pill warn" title={failed.text}><button onClick={() => void runJob(failed.job, failed.meeting)}>{working[failed.job]} did not work. Try again</button><button aria-label="Dismiss" onClick={() => dismiss(failed.id)}><X size={14} /></button></span>
          )}
        </div>
        <div className="day-zoom" role="group" aria-label="How much time to show">
          {zooms.map((z) => <button key={z} aria-pressed={zoom === z && other === null} onClick={() => look(z)}>{z[0].toUpperCase() + z.slice(1)}</button>)}
          <button className="gear" title={assistant + ' settings'} aria-label={assistant + ' settings'} onClick={settings}><Settings2 size={16} /></button>
        </div>
        <div ref={refs.stops}>{!setup && day.stops.map((stop) => <button key={stop.id} data-id={stop.id} className="day-stop hide" onClick={() => go(stop.at)}>{stop.label}</button>)}</div>
        <div ref={refs.work}>{work.map((i) => (
          <button key={i.id} data-id={i.id} className={'day-drop hide' + (chosen?.id === i.id && ['brief', 'free'].includes(shown) ? ' on' : '')}
            onClick={() => { if (voice) hush(); setPick(i.id); scene.current?.touch(i.id); if (!['brief', 'free'].includes(view)) go(day.brief) }}><span>{i.title}</span><small>{i.proof && !i.proof.refused ? 'Looks done' : dueLabel(i, now, sourceName(i.source))}</small></button>
        ))}</div>
        <div ref={refs.sun} className="day-sun" role="slider" tabIndex={0} aria-label="Time of day" aria-valuemin={0} aria-valuemax={Math.round((day.to - day.from) / minute)}
          onPointerDown={(e) => { if (zoom !== 'day') return look('day'); hush(); follow(false); e.currentTarget.setPointerCapture(e.pointerId); scene.current?.seek(e.clientX) }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) scene.current?.seek(e.clientX) }}
          onKeyDown={(e) => {
            const step = { ArrowRight: 15, ArrowUp: 15, ArrowLeft: -15, ArrowDown: -15 }[e.key]
            if (!step) return
            e.preventDefault(); hush(); follow(false)
            if (zoom !== 'day') look('day')
            scene.current!.stop(); scene.current!.put(scene.current!.time + step * minute)
          }} />
      </section>
      <section className="day-read" aria-live={voice ? 'off' : 'polite'}>
        {voice ? <Spoken voice={voice} pane={voice.lines[voice.line]?.item ? pane : null} />
          : asked ? <Answer key={asked.run?.id ?? asked.text} {...page} asked={asked} close={() => setAsked(undefined)} />
          : apps ? <Apps s={s} reads={state.reads} slack={state.slack} running={state.runs.find((r) => r.status === 'running' && r.job === 'pending')} now={now} close={() => setApps(false)} />
          : byHour ? <Plan key={dateKey(new Date(other ?? now))} {...page} when={other ?? now} back={other === null ? undefined : () => look('day')} detail={(m) => <MeetingMore m={m} state={state} now={now} add={add} />} />
          : other !== null ? <OtherDay {...page} when={other} back={() => look('day')} />
          : zoom !== 'day' ? <Period key={zoom + (span ?? '')} {...page} level={zoom} at={span ?? now} turn={(t, z) => turn(z ?? zoom, t)} report={(run) => <Report run={run} />} />
          : setup ? <Setup />
          : shown === 'brief' ? <Brief {...page} />
          : shown === 'read' ? <Stories {...page} />
          : shown === 'prep' ? <Prep key={meeting!.id} {...page} meeting={meeting!} />
          : shown === 'live' ? <Live key={meeting!.id} {...page} meeting={meeting!} />
          : shown === 'recap' ? <Recap key={meeting!.id} {...page} meeting={meeting!} />
          : shown === 'close' ? <Close {...page} tomorrow={tomorrow} end={closeDay} />
          : shown === 'night' ? <Night {...page} />
          : <Free {...page} time={time} />}
        {!voice && !asked && !apps && !byHour && zoom === 'day' && other === null && !['prep', 'live', 'recap'].includes(shown) && <Strip state={state} now={now} edit={edit} />}
      </section>
      <form className="day-ask" onSubmit={(e) => { e.preventDefault(); if (!query.trim()) return; if (asks) return void ask(query.trim()); void add(parseEntry(query, now)); setQuery('') }}>
        {focused && !query && !sheet && !asked && <div className="day-hints" role="group" aria-label="Things to ask">{hints.map((h) => <button key={h} type="button" className="btn" onMouseDown={(e) => e.preventDefault()} onClick={() => void ask(h)}><Sparkles size={13} />{h}</button>)}</div>}
        <input ref={refs.box2} value={query} maxLength={500} placeholder="Add a to-do, find something, or ask" aria-label="Add, find or ask" autoComplete="off" onChange={(e) => setQuery(e.target.value)} onPaste={(e) => { const text = e.clipboardData.getData('text/plain'); if (!query.trim() && pastedLines(text).length > 1) { e.preventDefault(); setSheet(false); paste(text) } }} onFocus={() => focus(true)} onBlur={() => focus(false)} />
        {query.trim() && <><button type={asks ? 'button' : 'submit'} className={'btn' + (asks ? '' : ' pr')} onClick={asks ? () => { void add(parseEntry(query, now)); setQuery('') } : undefined}>Add</button>
          <button type={asks ? 'submit' : 'button'} className={'btn' + (asks ? ' pr' : '')} onClick={asks ? undefined : () => void ask(query.trim())}>Ask</button></>}
        <button type="button" className="btn" aria-expanded={sheet} onClick={() => { paste(''); setSheet(!sheet) }}>{open.length} {open.length === 1 ? 'to-do' : 'to-dos'}</button>
      </form>
      {pasted && <Pasted key={pasted} text={pasted} now={now} close={() => paste('')} said={said} />}
      {!pasted && (sheet || query.trim().length > 1) && <Sheet {...page} query={query} close={() => { setSheet(false); setQuery('') }} reopen={(run) => { clear(); setAsked({ text: run.asked!, run }) }} />}
      {todo && <Todo key={todo.id} item={todo} tags={[...new Set(state.items.flatMap((i) => i.tags ?? []))].sort()} close={() => edit('')} acts={acts} ask={(text) => void ask(text)} off={off} said={said} state={state} now={now} drop={() => change([todo], 'archived', todo.title + (todo.repeat ? ', skipped' : ', dropped'))} />}
      {undo && <div className="day-toast" role="status"><span>{undo.text}</span><button onClick={() => { undo.back(); setUndo(undefined) }}>Undo</button></div>}
    </div>
  )
}

const tomorrowAt = (state: State, now: number) => { const d = new Date(now), [h, m] = state.settings.morning.split(':').map(Number); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h, m) }
const hints = ['What should I do next?', 'Plan the rest of today', 'What am I forgetting?', 'What did I finish this week?']
type Move = { id: string; status: DiaItem['status']; until?: number }
function Spoken({ voice, pane }: { voice: { lines: Line[]; line: number; char: number; quiet: boolean; mute: boolean }; pane: ReactNode }) {
  const at = useRef<HTMLSpanElement>(null)
  useEffect(() => { void at.current?.scrollIntoView({ block: 'nearest' }) }, [voice.line])
  return <Two left={<>
    {voice.mute && <p>{voice.quiet ? 'You are in a meeting, so Dia shows this without speaking.' : 'No sound here, so follow the words.'}</p>}
    <h2 className="voice">{voice.lines.map((l, i) => {
      let c = 0
      return <span key={i} ref={i === voice.line ? at : undefined}>{l.text.split(' ').map((w, k) => { const from = c; c += w.length + 1; return <span key={k} className={i < voice.line || (i === voice.line && from <= voice.char) ? 'lit' : ''}>{w} </span> })}</span>
    })}</h2></>} right={pane} />
}

function Setup() {
  const [ready, setReady] = useState<Partial<Record<Source, boolean>>>()
  const [chosen, choose] = useState<Source[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    void Promise.all([safe(api.call('connectorStatus', null, false)), safe(api.call('githubStatus'))]).then(([rows, github]) => {
      if (!alive) return
      const found = Object.fromEntries(sources.map((id) => [id, id === 'github' ? !!github?.signedIn : rows?.find((r) => r.id === id)?.claude.state === 'connected']))
      setReady(found)
      choose(sources.filter((id) => found[id]))
    })
    return () => { alive = false }
  }, [])
  return <Two left={<>
    <Words text="Dia can read ahead for you, so each morning starts with what matters." />
    <p>She reads only what you choose, through your own Claude and Codex plans. Nothing is sent, and you can stop this in settings.</p>
    <div className="day-row"><button className="btn pr" disabled={busy || !ready} onClick={async () => {
      setBusy(true)
      const run = await safe(api.call('diaBegin', chosen))
      if (run?.status === 'failed') toast(run.text)
      setBusy(false)
    }}>Start my mornings</button></div>
  </>} right={<>
    <h3>{ready ? 'She may read' : 'Looking for your apps'}</h3>
    <div className="day-row">{ready && sources.map((id) => ready[id]
      ? <button key={id} className="btn" aria-pressed={chosen.includes(id)} onClick={() => choose(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])}>{chosen.includes(id) && <Check size={14} />}{sourceName(id)}</button>
      : <button key={id} className="btn gh" title="Not connected yet" onClick={() => set({ settingsOpen: true, settingsTab: id === 'github' ? 'accounts' : 'connectors' })}><Plus size={14} />{sourceName(id)}</button>)}</div>
    {ready && !chosen.length && <p>With none chosen, she uses your Thunder chats and what you add here.</p>}
  </>} />
}

function Work({ item, now, acts, edit, off }: { item: DiaItem } & Pick<PageProps, 'now' | 'acts' | 'edit' | 'off'>) {
  const [draft, setDraft] = useKept(`answer:${item.id}:${item.draft}`, item.draft ?? '')
  const done = item.status === 'done', proof = !done && item.proof && !item.proof.refused ? item.proof : undefined
  return (
    <div className="day-work">
      <h3>{item.title}</h3>
      <p>{[item.why, dueLabel(item, now, '')].filter(Boolean).join(' · ') || item.detail.slice(0, 280) || sourceName(item.source)}
        {item.url && <> <button className="day-link" onClick={() => openLink(item.url)}>{'Open in ' + sourceName(item.source)}<ArrowUpRight size={13} /></button></>}</p>
      {proof && <div className="day-proof"><span>{proof.text}{proof.url && <> <button className="day-link" onClick={() => openLink(proof.url!)}>See it<ArrowUpRight size={13} /></button></>}</span>
        <button className="btn pr" onClick={() => acts.done(item)}>Yes, done</button><button className="btn" onClick={() => void safe(api.call('diaProof', item.id, false))}>Not yet</button></div>}
      {!done && !proof && item.draft && <textarea aria-label="Reply" value={draft} maxLength={4000} onChange={(e) => setDraft(e.target.value)} />}
      {!done && off(item)}
      <div className="day-row">
        {done ? <button className="btn" onClick={() => void safe(api.call('diaTaskStatuses', [{ id: item.id, status: 'open' }]))}>Bring it back</button> : <>
          {!proof && item.draft && <button className="btn pr" disabled={!draft.trim()} title="Dia types this where it belongs and asks once before it goes" onClick={() => void safe(api.call('diaSendDraft', item.id, draft))}>Send with Dia</button>}
          {!proof && <button className={'btn' + (item.draft ? '' : ' pr')} onClick={() => acts.done(item)}>Done</button>}
          <button className="btn" onClick={() => acts.later(item)}>Tomorrow</button>
          <Due item={item} />
          <ClockButton item={item} />
          <Icon label="Notes, steps and more" onClick={() => edit(item.id)}><Pencil size={15} /></Icon>
          {item.draft && !proof && <Icon label="Copy reply" onClick={() => void copyText(draft, 'Reply')}><Copy size={15} /></Icon>}
        </>}
      </div>
    </div>
  )
}

const missed = (run?: DiaRun) => (run?.skipped ?? []).filter((x) => !x.endsWith('(off)')).map(sourceName)
function Brief({ state, now, day, work, pane, pick, setPick }: PageProps) {
  const run = todaysBrief(state, now), gone = missed(run)
  const items = run?.data?.top?.map((t) => refItem(state.items, t))
  const text = run?.data?.glance ?? (run ? run.text.split('\n').find((l) => l.trim() && !l.startsWith('#')) ?? '' : localBrief(state, day, now))
  // Anything the sentence does not mention is still one press away.
  const said = new Set(glanceParts(text).flatMap((p) => (p.pick === undefined ? [] : [items?.[p.pick]?.id])))
  const rest = work.filter((i) => !said.has(i.id))
  return <Two left={<>
    <Words text={text} items={items} picked={pick} onPick={setPick} />
    {rest.length > 0 && <div className="day-row">{rest.map((i) => <button key={i.id} className={'btn' + (i.status === 'done' ? ' gone' : '')} aria-pressed={pick === i.id} onClick={() => setPick(i.id)}>{i.title}</button>)}</div>}
    {!run && <div className="day-row"><button className="btn pr" onClick={() => void runJob('morning')}>Write my brief</button></div>}
    {run && <p className="day-note">{gone.length > 0 && <button className="day-link" onClick={settings}>{gone.join(' and ')} could not be read.</button>} Written at {clock(run.at)}. <button className="day-link" onClick={() => void runJob('morning')}>Write it again</button></p>}
  </>} right={pane ?? <><h3>Nothing is waiting</h3><p>Add something below, or let Dia look through your apps.</p><div className="day-row"><button className="btn" onClick={() => void runJob('pending')}>Look for work</button></div></>} />
}
function localBrief(state: State, day: Timeline, now: number) {
  const open = state.items.filter((i) => i.status === 'open').length, first = day.meetings.find((m) => m.end > now)
  return [first ? `${first.title} is ${day.meetings.length > 1 || first.alone ? 'next' : 'your only meeting'}, at ${clock(first.start)}.` : 'Nothing else is booked today.', open ? `${Count(open)} ${open > 1 ? 'things are' : 'thing is'} open.` : 'Nothing is open.'].join(' ')
}
function Free({ state, day, now, time, pane, work, pick, setPick, acts, edit, off }: PageProps & { time: number }) {
  const mine = slots(state, now).find((s) => s.item?.status === 'open' && s.start <= time && s.end > time)
  if (mine) return <Two left={<Words text={`${mine.title}, until ${clock(mine.end)}.`} />} right={<Work key={mine.id} item={mine.item!} now={now} acts={acts} edit={edit} off={off} />} />
  const taken = slots(state, now).filter((s) => s.item?.status !== 'done'), free = freeAfter(taken, time, day.close), next = taken.find((m) => m.start > time), item = work.find((i) => i.status === 'open' && i.id !== next?.id)
  const head = free && free.from <= time + minute ? (next && free.to === next.start ? `Free until ${clock(free.to)}, then ${next.title}.` : 'Nothing else is booked today.') : next ? `${next.title} is at ${clock(next.start)}.` : 'Nothing else is booked today.'
  const left = work.filter((i) => i.status === 'open' && i.id !== next?.id).length
  return <Two left={<>
    <Words text={head + (item ? ` [0|${item.title.replace(/[[\]|]/g, '')}] ${left > 1 ? `and ${count(left - 1)} more would fit.` : 'would fit.'}` : ' Take the walk.')} items={[item]} picked={pick} onPick={setPick} />
  </>} right={item || state.items.some((i) => i.id === pick) ? pane : <><h3>All clear</h3><p>Nothing is due.</p></>} />
}

function Stories({ state, now, ripple }: PageProps) {
  const all = todaysStories(state), left = all.filter((d) => !d.read), kept = all.filter((d) => d.read && d.saved), story = left[0]
  const [leaving, leave] = useState('')
  const list = state.digest.filter((d) => d.saved)
  function judge(keep: boolean) {
    if (leaving) return
    leave(keep ? 'keep' : 'skip')
    if (!keep) ripple(0.4, 1)
    window.setTimeout(() => { void safe(api.call('diaStoryStatus', story.id, { read: true, saved: keep, vote: keep ? 1 : -1 })).then(() => leave('')) }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 360)
  }
  if (!story) {
    const fresh = all.length > 0
    return <Two left={<>
      <Words text={fresh ? `That is everything. You kept ${kept.length ? count(kept.length) : 'none'}.` : 'No stories yet today.'} />
      {fresh ? <p>{kept.length ? 'Tomorrow brings more like the ones you kept.' : 'Nothing landed today, so Dia will look further out.'}</p>
        : <div className="day-row"><button className="btn pr" onClick={() => void runJob('digest')}>Choose {count(state.settings.count)} for me</button><button className="btn" onClick={settings}>My topics</button></div>}
    </>} right={list.length > 0 && <><h3>Kept</h3>{list.slice(0, 6).map((d) => <Row key={d.id} title={<button className="day-link plain" onClick={() => openLink(d.url)}>{d.title}</button>} sub={d.source}>
      <Icon label="Finished with it" onClick={() => void safe(api.call('diaStoryStatus', d.id, { saved: false }))}><Check size={15} /></Icon></Row>)}</>} />
  }
  return <Two left={<div className={'day-story ' + leaving} key={story.id}>
    <Words text={story.title} />
    <p className="clamp">{story.detail}</p>
    <div className="day-row"><button className="btn pr" onClick={() => judge(true)}>Keep</button><button className="btn" onClick={() => judge(false)}>Skip</button>
      <button className="day-link" onClick={() => openLink(story.url)}>Read it now<ArrowUpRight size={13} /></button></div>
  </div>} right={<>
    <div className="day-pips" role="img" aria-label={`Story ${all.length - left.length + 1} of ${all.length}`}>{all.map((d) => <i key={d.id} className={d.read ? (d.saved ? 'k' : 's') : ''} />)}</div>
    <h3>{story.why.split(' · ').filter((w) => !/net votes/.test(w)).at(-1) || story.source}</h3><p>{story.source}, {dayWord(story.at, now)}</p>
  </>} />
}

const callApps = /zoom|teams|webex|facetime|slack|meet|chrome|safari|arc|edge|firefox|brave/i
function Notes({ meeting }: { meeting: Meeting }) {
  const [notes, setNotes] = useState(meeting.notes)
  const save = () => { if (notes !== meeting.notes) void safe(api.call('diaNotes', meeting.id, notes)) }
  const last = useRef(save)
  last.current = save
  useEffect(() => () => last.current(), [])
  return <textarea aria-label="Your notes" placeholder="Your notes" value={notes} maxLength={50000} onChange={(e) => setNotes(e.target.value)} onBlur={save} />
}
const Join = ({ m }: { m: Meeting }) => { const link = joinLink(m); return link ? <button className="btn pr" title={new URL(link).hostname} onClick={() => openLink(link)}>Join</button> : null }
function Prep({ state, now, meeting: m, acts, edit }: PageProps & { meeting: Meeting }) {
  const link = joinLink(m), warn = state.settings.headsUp ?? 0
  const d = m.prepData, away = Math.round((m.start - now) / minute), soon = away > 0 && away < 60 ? `in ${away} minute${away === 1 ? '' : 's'}` : 'at ' + clock(m.start)
  const [sure, ask] = useState(false)
  return <Two left={<>
    <Words text={`${m.title} ${away > 0 ? 'is' : 'was'} ${soon}. ${d?.glance ? plain(d.glance) : ''}`} />
    <div className="day-row">
      <Join m={m} />
      {m.url && <button className={'btn' + (link ? '' : ' pr')} onClick={() => openLink(m.url)}>{m.alone ? 'Open in Calendar' : 'Open the invite'}</button>}
      <Icon label={warn ? `You are told ${warn} minutes before each meeting. Turn off` : 'Tell me 5 minutes before each meeting'} pressed={!!warn} onClick={() => void safe(api.call('diaConfigure', { headsUp: warn ? 0 : 5 }))}>{warn ? <BellRing size={15} /> : <Bell size={15} />}</Icon>
      {!d && !m.prep && <button className="btn" onClick={() => void runJob('prep', m.id)}>Prepare now</button>}
      {m.source === 'Manual' && !sure && <button className="btn gh" onClick={() => ask(true)}>Remove</button>}
      {sure && <><button className="btn dn" onClick={() => void safe(api.call('diaDeleteMeeting', m.id))}>Remove it and its notes</button><button className="btn gh" onClick={() => ask(false)}>Keep</button></>}
    </div>
    <Notes meeting={m} />
  </>} right={<><Raise state={state} meeting={m} acts={acts} edit={edit} />{d ? <><List title="Worth asking" rows={d.questions} /><List title="Agenda" rows={d.agenda} /><Refs title="Behind it" data={d} /></>
    : m.prep ? <p>{m.prep.slice(0, 900)}</p> : <><h3>Not prepared yet</h3><p>{state.settings.enabled ? `Dia does this ${state.settings.lead} minutes before.` : 'Dia can do this now.'}</p></>}</>} />
}
const List = ({ title, rows }: { title: string; rows?: string[] }) => rows?.length ? <><h3>{title}</h3>{rows.map((q) => <Row key={q} title={q} />)}</> : null
const Refs = ({ title, data }: { title: string; data: RunData }) => data.context?.length ? <><h3>{title}</h3>{data.context.map((c, i) => <Row key={i} title={c.url ? <button className="day-link plain" onClick={() => openLink(c.url!)}>{c.title}</button> : c.title} sub={c.why} />)}</> : null

function Live({ state, now, meeting: m, ripple, acts, edit }: PageProps & { meeting: Meeting }) {
  const listening = state.recording === m.id, ended = m.end <= now, early = m.start > now
  const [lines, setLines] = useState<string[]>([])
  const [apps, setApps] = useState<{ pid: string; name: string }[]>()
  const [pid, choose] = useState('0')
  useEffect(() => {
    if (m.transcript) void safe(api.call('diaTranscript', m.id)).then((t) => { if (t) setLines((l) => (l.length ? l : t.trim().split('\n').slice(-4))) })
    return api.on((e) => { if (e.type === 'dia-heard' && (e.data as { id: string }).id === m.id) setLines((l) => [...l, (e.data as { line: string }).line].slice(-4)) })
  }, [m.id])
  const caught = m.recapData, size = (caught?.decisions?.length ?? 0) + (caught?.actions?.length ?? 0)
  useEffect(() => { if (size) ripple(0.72, 1) }, [size])
  async function begin() {
    if (!apps) {
      const found = (await safe(api.call('diaApps'))) ?? []
      setApps(found)
      choose(found.find((a) => /zoom|teams|webex|facetime/i.test(a.name))?.pid ?? found.find((a) => callApps.test(a.name))?.pid ?? '0')
      return
    }
    if (!state.settings.transcribe) await safe(api.call('diaConfigure', { transcribe: true }))
    await safe(api.call('diaListen', m.id, pid))
  }
  return <Two left={<>
    {lines.length > 0 && (listening || !ended) ? <div className="day-talk" aria-live="off">{lines.map((l, i) => { const [who, ...said] = l.split(': '); return <p key={l + i}><b>{said.length ? who : ''}</b>{said.join(': ') || who}</p> })}</div>
      : <Words text={early ? `${m.title} starts at ${clock(m.start)}.` : ended ? `${m.title} ended at ${clock(m.end)}.` : `${m.title}, until ${clock(m.end)}.`} />}
    <div className="day-row">
      {listening ? <button className="btn pr" onClick={() => { void safe(api.call('diaStopAudio')); setApps(undefined) }}>Stop taking notes</button>
        : !m.alone && !ended && !early && <>{apps && <Dropdown label="Listen to" value={String(pid)} onChange={(v) => choose(v)} options={[{ value: '0', label: 'Microphone only' }, ...apps.map((a) => ({ value: String(a.pid), label: `${a.name} and microphone` }))]} />}
          <button className="btn pr" disabled={!!state.recording && state.recording !== 'wake'} onClick={() => void begin()}>{apps ? 'Start' : 'Take notes'}</button></>}
      {!ended && <Join m={m} />}
      {m.url && !ended && <button className="btn" onClick={() => openLink(m.url)}>{m.alone ? 'Open in Calendar' : 'Open the invite'}</button>}
    </div>
    <p>{listening ? 'Written on this Mac. No audio is kept.' : apps ? 'Tell everyone first. Dia asks you to confirm.' : ''}</p>
    {!listening && <Notes meeting={m} />}
  </>} right={<><Raise state={state} meeting={m} acts={acts} edit={edit} />{size ? <><h3>{listening ? 'Caught so far' : 'What was settled'}</h3>{caught!.decisions?.map((d) => <Row key={d} title={d} sub="Decided" />)}{caught!.actions?.map((a) => <Row key={a.title} title={a.title} sub={a.owner} />)}</>
    : listening ? <><h3>Caught so far</h3><p>Decisions land here as they are made.</p></> : m.prepData ? <><List title="Worth asking" rows={m.prepData.questions} /><List title="Agenda" rows={m.prepData.agenda} /></> : null}</>} />
}
function MeetingActions({ m, state, now, add }: { m: Meeting; state: State; now: number; add: PageProps['add'] }) {
  return <>{m.recapData?.actions?.map((a) => {
    const key = `meeting:${m.id}:${a.title}`, on = state.items.some((i) => i.captureKey === key)
    return <Row key={a.title} title={a.title} sub={[a.owner, a.due && dayWord(a.due, now)].filter(Boolean).join(', ')}>
      <button className="btn" aria-pressed={on} disabled={on} onClick={() => void add({ title: a.title, due: a.due, detail: 'From ' + m.title + (a.owner ? '. Owner: ' + a.owner : ''), url: m.url || undefined, key })}>{on ? 'Added' : 'Add'}</button></Row>
  })}</>
}
function Recap({ state, now, meeting: m, add }: PageProps & { meeting: Meeting }) {
  const d = m.recapData, writing = state.runs.some((r) => r.status === 'running' && r.meeting === m.id)
  return <Two left={<>
    <Words text={d?.glance ? plain(d.glance) : m.recap && !d ? m.recap.split('\n').find((l) => l.trim() && !l.startsWith('#')) ?? m.title : `${m.title} is over.`} />
    {!m.recap && !d && <div className="day-row"><button className="btn pr" disabled={writing} onClick={() => void runJob('after', m.id)}>Write the recap</button></div>}
    <List title="Decided" rows={d?.decisions} />
    <Notes meeting={m} />
    {(m.recap || d) && <div className="day-row"><Icon label="Copy recap" onClick={() => void copyText(recapText(m), 'Recap')}><Copy size={15} /></Icon><Icon label="Save recap" onClick={() => void saveText('dia-meeting-' + dateKey(new Date(m.start)), recapText(m))}><Download size={15} /></Icon></div>}
  </>} right={d && <>{!!d.actions?.length && <h3>Who does what</h3>}<MeetingActions m={m} state={state} now={now} add={add} /><List title="Still open" rows={d.questions} /></>} />
}

function Close({ state, now, work, change, end, tomorrow }: PageProps & { end: (moves: Move[]) => void; tomorrow: () => number }) {
  const left = work.filter((i) => i.status === 'open'), done = state.items.filter((i) => finishedToday(i, now)).length
  const [drop, setDrop] = useState<string[]>([])
  const run = state.runs.find((r) => ['daily', 'weekly'].includes(r.job) && r.status === 'done' && dateKey(new Date(r.at)) === dateKey(new Date(now)))
  return <Two left={<>
    <Words text={`${done ? Count(done) : 'Nothing'} done today. ${left.length ? `${Count(left.length)} left. Where should ${left.length > 1 ? 'they' : 'it'} go?` : 'Nothing left over.'}`} />
    <div className="day-row"><button className="btn pr" onClick={() => {
      end(left.map((i) => (drop.includes(i.id) ? { id: i.id, status: 'archived' } : { id: i.id, status: 'snoozed', until: tomorrow() })))
    }}>Close the day</button>{!run && <button className="btn" onClick={() => void runJob('daily')}>Sum it up</button>}</div>
    {run && <Report run={run} />}
  </>} right={left.length ? left.map((i) => <Row key={i.id} title={i.title} sub={i.proof && !i.proof.refused ? 'Looks done. ' + i.proof.text : dueLabel(i, now, sourceName(i.source))}>
    <div className="day-row"><button className="btn" onClick={() => change([i], 'done', i.title + ', done')}>Done</button>{['Tomorrow', 'Drop'].map((k) => <button key={k} className="btn" aria-pressed={drop.includes(i.id) === (k === 'Drop')} onClick={() => setDrop(k === 'Drop' ? [...drop, i.id] : drop.filter((x) => x !== i.id))}>{k}</button>)}</div>
  </Row>) : <NextDay state={state} now={now} />} />
}
function NextDay({ state, now }: { state: State; now: number }) {
  const first = meetingsOn(state, now + 86400000)[0]
  return <><h3>Tomorrow</h3><p>{first ? `Starts at ${clock(first.start)} with ${first.title}.` : 'Nothing is booked yet.'}</p></>
}
function Night({ state, now, visit }: PageProps) {
  const back = state.items.filter((i) => i.status === 'snoozed' && i.until && dateKey(new Date(i.until)) === dateKey(new Date(now + 86400000)))
  return <Two left={<><Words text={'The day is closed. ' + (meetingsOn(state, now + 86400000)[0] ? `Tomorrow starts at ${clock(meetingsOn(state, now + 86400000)[0].start)}.` : 'Tomorrow is open.')} /><div className="day-row"><button className="btn pr" onClick={() => visit(+new Date(new Date(now).setDate(new Date(now).getDate() + 1)))}>Plan tomorrow</button></div></>}
    right={<><h3>Kept for the morning</h3>{back.length ? back.slice(0, 5).map((i) => <Row key={i.id} title={i.title} />) : <p>Nothing. A clean start.</p>}</>} />
}
function Report({ run }: { run: DiaRun }) {
  const d = run.data
  return <div className="day-report">
    {d?.done || d?.slipped || d?.next ? <><List title="Done" rows={d.done} /><List title="Slipped" rows={d.slipped} /><List title="Next" rows={d.next} /></> : <p>{run.text}</p>}
    <div className="day-row"><Icon label="Copy summary" onClick={() => void copyText(reportText(run), 'Summary')}><Copy size={15} /></Icon><Icon label="Save summary" onClick={() => void saveText('dia-' + run.job + '-' + dateKey(new Date(run.at)), reportText(run))}><Download size={15} /></Icon></div>
  </div>
}

function pastLine(state: State, when: number, now: number) {
  const name = new Date(when).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }), n = state.days[dateKey(new Date(when))] ?? 0, events = meetingsOn(state, when), met = events.length
  if (when > now) return `${name}. ${met ? `${Count(met)} ${booked(events)} so far.` : 'Nothing is booked yet.'}`
  return `${name}. ${n ? Count(n) : 'Nothing'} finished${met ? `, ${count(met)} ${booked(events)}` : ''}.`
}
function MeetingMore({ m, state, now, add }: { m: Meeting } & Pick<PageProps, 'state' | 'now' | 'add'>) {
  return <>{m.recapData?.glance ? <p>{plain(m.recapData.glance)}</p> : m.recap && <p>{m.recap.slice(0, 600)}</p>}<List title="Decided" rows={m.recapData?.decisions} />{m.end > now && raised(state.items, m).length > 0 && <List title="Bring up" rows={raised(state.items, m).map((i) => i.title)} />}<MeetingActions m={m} state={state} now={now} add={add} />
        <Notes meeting={m} /><div className="day-row">{m.end > now && <Join m={m} />}{m.url && <button className="day-link" onClick={() => openLink(m.url)}>{m.alone ? 'Open in Calendar' : 'Open the invite'}<ArrowUpRight size={13} /></button>}
          <Icon label="Copy meeting" onClick={() => void copyText(recapText(m), 'Meeting')}><Copy size={15} /></Icon>
          {m.source === 'Manual' && <button className="btn gh" onClick={() => void safe(api.call('diaDeleteMeeting', m.id))}>Remove</button>}</div></>
}
function OtherDay({ state, now, when, back, add }: PageProps & { when: number; back: () => void }) {
  const key = dateKey(new Date(when)), meetings = meetingsOn(state, when)
  const [open, setOpen] = useState('')
  const run = state.runs.find((r) => ['daily', 'weekly'].includes(r.job) && r.status === 'done' && dateKey(new Date(r.at)) === key)
  const items = state.items.filter((i) => (i.status === 'done' ? dateKey(new Date(i.completedAt ?? i.at)) === key : when > now && i.status !== 'archived' && !!i.due && dateKey(new Date(i.due)) === key))
  return <Two left={<>
    <Words text={pastLine(state, when, now)} />
    <div className="day-row"><button className="btn pr" onClick={back}>Back to today</button></div>
    {run && <Report run={run} />}
  </>} right={<>
    {meetings.map((m) => <div key={m.id}><Row title={m.title} sub={clock(m.start)}><button className="btn" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? '' : m.id)}>{open === m.id ? 'Less' : 'More'}</button></Row>
      {open === m.id && <div className="day-more"><MeetingMore m={m} state={state} now={now} add={add} /></div>}</div>)}
    {items.length > 0 && <><h3>{when > now ? 'Due' : 'Finished'}</h3>{items.map((i) => <Row key={i.id} title={i.title} sub={sourceName(i.source)} />)}</>}
  </>} />
}

const soon = ['Late', 'Today', 'Tomorrow', 'This week', 'Later', 'No date'] as const
function group(i: DiaItem, now: number): (typeof soon)[number] {
  const t = i.due !== undefined && i.start !== undefined ? Math.min(i.due, i.start) : i.start ?? i.due
  if (t === undefined) return 'No date'
  const days = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)
  return days < 0 || (i.due !== undefined && i.due < now) ? 'Late' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 7 ? 'This week' : 'Later'
}
const views = ['To-dos', 'Waiting', 'Someday', 'Habits', 'Checklists', 'Decisions', 'Standup'] as const
const times = [0, 15, 30, 60]
function Sheet({ state, now, query, close, visit, acts, add, go, edit, reopen, said, change }: PageProps & { query: string; close: () => void; reopen: (run: DiaRun) => void }) {
  const [list, pickList] = useState('')
  const [view, show] = useState<(typeof views)[number]>('To-dos')
  const [time, setTime] = useState(0)
  const [picks, setPicks] = useState<string[]>()
  const [tag, setTag] = useState('')
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (...text: (string | undefined)[]) => { const all = text.join(' ').toLowerCase(); return terms.every((t) => all.includes(t)) }
  const mine = (i: DiaItem) => (terms.length || !list || i.tags?.includes(list)) && hit(i.title, i.detail, i.why, i.source, ...(i.tags ?? []).map((t) => '#' + t), ...(i.steps ?? []).map((s) => s.text))
  const entry = parseEntry(query, now), lists = [...new Set(state.items.filter((i) => i.status === 'open' || i.status === 'snoozed').flatMap((i) => i.tags ?? []))].sort()
  const all = ranked(state.items).filter(mine), work = terms.length || !time ? all : all.filter((i) => (i.estimate ?? usual) <= time)
  const some = state.items.filter((i) => i.status === 'open' && i.someday && mine(i)), waits = state.items.filter((i) => i.waiting && (i.status === 'open' || i.status === 'snoozed')).sort((a, b) => (a.until ?? 0) - (b.until ?? 0))
  const later = state.items.filter((i) => i.status === 'snoozed' && (terms.length || !i.waiting) && mine(i)).sort((a, b) => (a.until ?? 0) - (b.until ?? 0))
  const done = terms.length ? state.items.filter((i) => ['done', 'archived'].includes(i.status) && hit(i.title, i.detail)).slice(0, 8) : []
  const meetings = terms.length ? state.meetings.filter((m) => hit(m.title, m.detail, m.notes, m.recap, m.recapData?.glance, ...(m.recapData?.decisions ?? []))).slice(0, 8) : []
  const stories = terms.length ? state.digest.filter((d) => !d.dismissed && hit(d.title, d.detail, d.source, ...d.topics)).slice(0, 8) : list ? [] : state.digest.filter((d) => d.saved).slice(0, 20)
  const reports = terms.length ? state.runs.filter((r) => r.status === 'done' && ['daily', 'weekly', 'morning'].includes(r.job) && hit(r.text, r.data?.glance, ...(r.data?.done ?? []), ...(r.data?.next ?? []))).slice(0, 8) : []
  const answers = terms.length ? state.runs.filter((r) => r.status === 'done' && r.asked && hit(r.asked, r.data?.glance)).slice(0, 5) : []
  const none = !work.length && !(terms.length && some.length) && !later.length && !done.length && !meetings.length && !stories.length && !reports.length && !answers.length
  const back = (i: DiaItem) => <button className="btn" onClick={() => void safe(api.call('diaTaskStatuses', [{ id: i.id, status: 'open' }]))}>Bring back</button>
  const line = (i: DiaItem) => <Row key={i.id} title={<div className="day-task">{picks && !terms.length ? <button className={'day-tick' + (picks.includes(i.id) ? ' on' : '')} role="checkbox" aria-checked={picks.includes(i.id)} aria-label={'Choose ' + i.title} onClick={() => setPicks(picks.includes(i.id) ? picks.filter((x) => x !== i.id) : [...picks, i.id])}><Check size={12} strokeWidth={3} /></button>
    : <button className="day-tick" role="checkbox" aria-checked={false} aria-label={'Done: ' + i.title} title="Done" onClick={() => acts.done(i)}><Check size={12} strokeWidth={3} /></button>}<button className="day-link plain" onClick={() => { edit(i.id); close() }}>{i.title}<small>{about(i, now)}</small></button></div>}>
    {!picks && <button className="btn" onClick={() => acts.later(i)}>Tomorrow</button>}</Row>
  const chosen = state.items.filter((i) => picks?.includes(i.id)), many = (text: string) => `${text} ${count(chosen.length)}`
  const put = (patch: TaskEdit | ((i: DiaItem) => TaskEdit), text: string) => { void editMany(chosen.map((i) => ({ id: i.id, patch: typeof patch === 'function' ? patch(i) : patch })), text, said); setPicks(undefined) }
  const move = (status: DiaItem['status'], text: string, until?: number) => { change(chosen, status, text, until); setPicks(undefined) }
  // What is late goes to today, over the coming days three at a time, or out of the way.
  const sort = (rows: DiaItem[], how: 'today' | 'week' | 'some') => {
    const go = how === 'some' ? rows.filter((i) => !i.repeat) : rows
    const day = (n: number) => { const d = new Date(now); let left = Math.floor(n / 3); while (left > 0) { d.setDate(d.getDate() + 1); if (state.settings.weekends || ![0, 6].includes(d.getDay())) left-- } return endOfDay(+d) }
    void editMany(go.map((i, n) => ({ id: i.id, patch: how === 'some' ? { someday: true } : { due: how === 'today' ? endOfDay(now) : day(n), ...(i.start && i.start < now ? { start: null } : {}) } })), how === 'some' ? 'Moved to Someday' : how === 'today' ? 'Moved to today' : 'Spread over the coming days', said)
  }
  const other = !terms.length && view !== 'To-dos'
  return <section className="day-sheet" aria-label={terms.length ? 'Found' : 'To-dos'}>
    <header><h2>{terms.length ? 'Found' : 'To-dos'}</h2>
      {!terms.length && !other && <><Dropdown label="Time I have" value={time} onChange={setTime} options={times.map((n) => ({ value: n, label: n ? `Fits in ${n === 60 ? 'an hour' : n + ' min'}` : 'Any length' }))} />
        <Icon label={picks ? 'Stop choosing' : 'Choose several'} pressed={!!picks} onClick={() => setPicks(picks ? undefined : [])}><ListChecks size={17} /></Icon>
        <button className="btn" onClick={() => void runJob('pending')}>Check my apps</button></>}
      <Icon label="Close" onClick={close}><X size={17} /></Icon></header>
    {terms.length > 0 && <div className="day-row">
      <button className="btn" onClick={() => { void add(entry); close() }}><Plus size={14} />{[entry.title, entry.who && 'waiting for ' + entry.who, entry.someday && 'someday', entry.due && (entry.start ? dayWord(entry.start, now) + ' at ' + clock(entry.start) : dayWord(entry.due, now)), entry.repeat && repeats(entry).toLowerCase(), ...(entry.tags ?? []).map((t) => '#' + t)].filter(Boolean).join(', ')}</button>
      {entry.start && !entry.by && <button className="btn" onClick={async () => { if (await safe(api.call('diaSaveMeeting', { title: entry.title, start: entry.start!, end: entry.end!, detail: '' }))) { toast('In your day'); close() } }}><Plus size={14} />Meeting, {clock(entry.start)} to {clock(entry.end!)}</button>}
    </div>}
    {!terms.length && <div className="day-row day-views" role="group" aria-label="Show">{views.map((v) => <button key={v} className="btn" aria-pressed={view === v} onClick={() => { show(v); setPicks(undefined) }}>{v}{v === 'Waiting' && waits.length ? <small>{waits.length}</small> : v === 'Someday' && some.length ? <small>{some.length}</small> : null}</button>)}</div>}
    {other ? <div className="day-view">{view === 'Waiting' ? <>{!waits.length && <p>Nothing. Type “waiting for Leah to sign the lease”, or set it on any to-do.</p>}{waits.map((i) => <Row key={i.id} title={<div className="day-task"><button className="day-tick" role="checkbox" aria-checked={false} aria-label={'Done: ' + i.title} title="Done" onClick={() => acts.done(i)}><Check size={12} strokeWidth={3} /></button><button className="day-link plain" onClick={() => { edit(i.id); close() }}>{i.title}<small>{dueLabel(i, now)}{i.status === 'snoozed' && `, since ${dayWord(i.waiting!.since, now)}`}</small></button></div>}>
        <button className="btn" onClick={() => void editMany([{ id: i.id, patch: { waiting: null } }], 'Back with you', said)}>With me now</button></Row>)}</>
      : view === 'Someday' ? <>{!some.length && <p>Nothing. Things you may do one day wait here, with no date.</p>}{some.map((i) => <Row key={i.id} title={<button className="day-link plain" onClick={() => { edit(i.id); close() }}>{i.title}</button>} sub={about(i, now)}><button className="btn" onClick={() => void editMany([{ id: i.id, patch: { someday: false } }], 'Back in your to-dos', said)}>Do it now</button></Row>)}</>
      : view === 'Habits' ? <Habits state={state} now={now} said={said} />
      : view === 'Checklists' ? <Checklists state={state} said={said} edit={(id) => { edit(id); close() }} />
      : view === 'Decisions' ? <Decisions state={state} now={now} open={(m) => { close(); if (dateKey(new Date(m.start)) === dateKey(new Date(now))) go(m.end + minute); else visit(m.start) }} />
      : <Standup state={state} now={now} />}</div> : <>
    {!terms.length && lists.length > 0 && <div className="day-row" role="group" aria-label="Lists">{['', ...lists].map((t) => <button key={t} className="btn" aria-pressed={list === t} onClick={() => pickList(t)}>{t ? '#' + t : 'All'}</button>)}</div>}
    {none && <p>{terms.length ? 'Nothing matches.' : 'Nothing to do. Add something below.'}</p>}
    {terms.length ? work.map(line) : soon.map((g) => { const rows = work.filter((i) => group(i, now) === g); return rows.length > 0 && <div key={g}>{g === 'Late' && rows.length > 1 && !picks ? <div className="day-late"><h3>{g}</h3><div className="day-row"><button className="btn" onClick={() => sort(rows, 'today')}>All today</button>{rows.length > 3 && <button className="btn" onClick={() => sort(rows, 'week')}>Over the coming days</button>}{rows.some((i) => !i.repeat) && <button className="btn" onClick={() => sort(rows, 'some')}>Someday</button>}</div></div> : <h3>{g}</h3>}{rows.map(line)}</div> })}
    {terms.length > 0 && some.length > 0 && <><h3>Someday</h3>{some.map(line)}</>}
    {later.length > 0 && <><h3>Put off</h3>{later.map((i) => <Row key={i.id} title={<button className="day-link plain" onClick={() => { edit(i.id); close() }}>{i.title}</button>} sub={[dueLabel(i, now), i.repeat && about({ ...i, status: 'open' }, now)].filter(Boolean).join(' · ')}>{back(i)}</Row>)}</>}
    {meetings.length > 0 && <><h3>Meetings</h3>{meetings.map((m) => <Row key={m.id} title={<button className="day-link plain" onClick={() => { close(); if (dateKey(new Date(m.start)) === dateKey(new Date(now))) go(m.start + minute); else visit(m.start) }}>{m.title}</button>} sub={dayWord(m.start, now) + ', ' + clock(m.start)} />)}</>}
    {answers.length > 0 && <><h3>Asked before</h3>{answers.map((r) => <Row key={r.id} title={<button className="day-link plain" onClick={() => { close(); reopen(r) }}>{r.asked}</button>} sub={dayWord(r.at, now)} />)}</>}
    {reports.length > 0 && <><h3>Days</h3>{reports.map((r) => <Row key={r.id} title={<button className="day-link plain" onClick={() => { close(); visit(r.at) }}>{(r.data?.glance ? plain(r.data.glance) : r.text).slice(0, 120)}</button>} sub={dayWord(r.at, now)} />)}</>}
    {stories.length > 0 && <><h3>{terms.length ? 'Stories' : 'Kept to read'}</h3>{stories.map((d) => <Row key={d.id} title={<button className="day-link plain" onClick={() => openLink(d.url)}>{d.title}</button>} sub={d.source}>
      {d.saved && <Icon label="Finished with it" onClick={() => void safe(api.call('diaStoryStatus', d.id, { saved: false }))}><Check size={15} /></Icon>}</Row>)}</>}
    {done.length > 0 && <><h3>Finished</h3>{done.map((i) => <Row key={i.id} title={i.title} sub={i.status === 'done' ? 'Done ' + dayWord(i.completedAt ?? i.at, now) : 'Dropped'}>{back(i)}</Row>)}</>}
    {picks && !terms.length && <div className="day-row day-many" role="group" aria-label="With the chosen"><span>{chosen.length ? `${Count(chosen.length)} chosen` : 'Choose some'}</span>
      <button className="btn pr" disabled={!chosen.length} onClick={() => move('done', many('Finished'))}>Done</button>
      <button className="btn" disabled={!chosen.length} onClick={() => move('snoozed', many('Moved') + ' to tomorrow', tomorrowAt(state, now))}>Tomorrow</button>
      <button className="btn" disabled={!chosen.length || chosen.some((i) => i.repeat)} onClick={() => put({ someday: true }, many('Moved') + ' to Someday')}>Someday</button>
      <button className="btn" disabled={!chosen.length} onClick={() => move('archived', many('Dropped'))}>Drop</button>
      <form className="day-put" onSubmit={(e) => { e.preventDefault(); const t = tag.trim().replace(/^#/, '').slice(0, 40); if (t && chosen.length) { put((i) => ({ tags: [...new Set([...(i.tags ?? []), t])].slice(0, 12) }), `Added to #${t}`); setTag('') } }}><input value={tag} aria-label="Add to a list" placeholder="Add to a list" maxLength={41} disabled={!chosen.length} onChange={(e) => setTag(e.target.value)} /></form></div>}
    </>}
  </section>
}
