import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Bookmark, CalendarDays, Clock3, ListChecks, Search, Target, Timer, X } from 'lucide-react'
import { dateKey, jobs, planGoals, taskPriority, type DiaRun, type DiaState, type Job, type RunData, type Ref } from '../../shared/dia'
import { api, openSession, safe, toast } from './store'

export const dailyTabs = ['Today', 'Work', 'Meetings', 'Plans', 'Digest'] as const
export type DailyTab = (typeof dailyTabs)[number]
export type DailyTarget = { tab: DailyTab; id?: string; filter?: string }

export const time = (value: number) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const localDay = (value: number) => new Date(value).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
export const matches = (query: string, ...fields: (string | undefined)[]) => {
  const text = fields.join(' ').toLocaleLowerCase()
  return query.trim().toLocaleLowerCase().split(/\s+/).every((term) => text.includes(term))
}
export const sourceName = (source: string) => ({
  'google-calendar': 'Google Calendar', gmail: 'Gmail', github: 'GitHub', slack: 'Slack',
  notion: 'Notion', linear: 'Linear', youtube: 'YouTube'
})[source] ?? source

export function openDiaLink(url: string) {
  if (url.startsWith('relay:')) void openSession(url.slice(6))
  else if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener')
}

export async function copyDaily(text: string, label: string) {
  const result = await safe(api.call('copyText', text))
  if (result !== null) toast(label + ' copied')
}
export async function saveDaily(name: string, content: string) {
  if (await safe(api.call('diaSaveMarkdown', name, content))) toast('Markdown saved')
}
export async function capture(title: string, key: string, detail?: string, url?: string, due?: number) {
  const result = await safe(api.call('diaCaptureTask', {
    title: title.slice(0, 500), captureKey: key.slice(0, 1100), detail: detail?.slice(0, 10000), due,
    url: url && /^(https?:\/\/|relay:)/.test(url) ? url : undefined
  }))
  if (result) toast(result.added ? 'Added to pending work' : 'Already in pending work')
}
export function refText(ref: Ref) {
  return [
    ref.url ? `[${ref.title}](${ref.url})` : ref.title,
    ref.owner && `Owner: ${ref.owner}`,
    ref.due && `Due ${time(ref.due)}`,
    ref.goal,
    ref.why
  ].filter(Boolean).join(' · ')
}
export function structuredText(data?: RunData) {
  if (!data) return ''
  const sections = [
    ['Priorities', data.top?.map(refText)], ['Needs you today', data.urgent?.map(refText)],
    ['Agenda', data.agenda], ['Context', data.context?.map(refText)], ['Questions', data.questions],
    ['Decisions', data.decisions], ['Actions', data.actions?.map(refText)], ['Completed', data.done],
    ['Slipped', data.slipped], ['Next', data.next]
  ] as const
  return [
    data.glance,
    ...sections.filter(([, lines]) => lines?.length).map(([title, lines]) => `## ${title}\n\n${lines!.map((line) => '- ' + line).join('\n')}`)
  ].filter(Boolean).join('\n\n')
}
export function reportText(run: DiaRun) {
  const body = structuredText(run.data)
  return [
    '# ' + jobs[run.job], time(run.at) + ' · ' + run.status,
    ...new Set([run.text.trim(), body].filter(Boolean)),
    run.skipped?.length ? '## Skipped\n\n' + run.skipped.map((name) => '- ' + name).join('\n') : '',
    run.links.length ? '## Sources\n\n' + run.links.map((entry) => '- ' + refText(entry)).join('\n') : ''
  ].filter(Boolean).join('\n\n')
}

export function SearchInput({ label, value, change, inputRef }: {
  label: string
  value: string
  change: (value: string) => void
  inputRef?: React.Ref<HTMLInputElement>
}) {
  return (
    <div className="dd-search">
      <Search size={16} aria-hidden="true" />
      <input ref={inputRef} type="search" aria-label={label} placeholder={label} value={value} onChange={(event) => change(event.target.value)} />
    </div>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="dd-empty"><strong>{title}</strong>{children && <div>{children}</div>}</div>
}
export function DashboardStats({ state, now, navigate }: { state: DiaState; now: number; navigate: (target: DailyTarget) => void }) {
  const today = dateKey(new Date(now))
  const tasks = state.items.filter((task) => task.status === 'open')
  const due = tasks.filter((task) => task.due !== undefined && dateKey(new Date(task.due)) <= today).length
  const urgent = tasks.filter((task) => taskPriority(task) === 'urgent').length
  const done = state.items.filter((task) => task.status === 'done' && dateKey(new Date(task.completedAt ?? task.at)) === today).length
  const meetings = state.meetings.filter((meeting) => dateKey(new Date(meeting.start)) === today)
  const prep = meetings.filter((meeting) => meeting.end > now && !meeting.prep && !meeting.prepData).length
  const saved = state.digest.filter((story) => story.saved).length
  const unread = state.digest.filter((story) => story.saved && !story.read).length
  const cards = [
    { name: 'Due today', count: due, detail: 'Includes overdue', icon: Clock3, target: { tab: 'Work', filter: 'due' } },
    { name: 'Open work', count: tasks.length, detail: `${urgent} urgent · ${done} done today`, icon: ListChecks, target: { tab: 'Work', filter: 'open' } },
    { name: 'Meetings today', count: meetings.length, detail: `${prep} to prepare`, icon: CalendarDays, target: { tab: 'Meetings', filter: 'today' } },
    { name: 'Reading list', count: saved, detail: `${unread} unread`, icon: Bookmark, target: { tab: 'Digest', filter: 'saved' } }
  ] as const
  return (
    <div className="dd-stats" role="group" aria-label="Today at a glance">
      {cards.map(({ name, count, detail, icon: Icon, target }) => (
        <button type="button" key={name} className="dd-stat" onClick={() => navigate(target)}>
          <span><Icon size={15} aria-hidden="true" />{name}<ArrowUpRight size={14} aria-hidden="true" /></span>
          <strong>{count}</strong><small>{detail}</small>
        </button>
      ))}
    </div>
  )
}

type FocusSession = { minutes: number; remaining: number; ends?: number; paused?: boolean }
const focusKey = 'dia.daily.focus'
const initialFocus: FocusSession = { minutes: 25, remaining: 25 * 60 }
function readFocus(): FocusSession {
  try {
    const item = JSON.parse(localStorage.getItem(focusKey) ?? 'null') as FocusSession | null
    if (item && [15, 25, 50].includes(item.minutes) && Number.isFinite(item.remaining)
      && item.remaining >= 0 && item.remaining <= item.minutes * 60
      && (item.ends === undefined || Number.isFinite(item.ends))) return item
  } catch { /* Ignore invalid preferences. */ }
  return initialFocus
}

export function FocusTimer() {
  const [session, setSession] = useState(readFocus)
  const [now, setNow] = useState(Date.now)
  const { minutes, remaining, ends, paused } = session
  const seconds = ends ? Math.max(0, Math.ceil((ends - now) / 1000)) : remaining
  const running = !!ends && seconds > 0
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [running])
  const apply = (next: FocusSession) => {
    localStorage.setItem(focusKey, JSON.stringify(next))
    setSession(next)
  }
  return (
    <section className="dd-focus">
      <div className="dia-line"><h3><Timer size={17} /> Focus timer</h3>
        <select aria-label="Focus duration" value={minutes} onChange={(event) => {
          const minutes = Number(event.target.value)
          apply({ minutes, remaining: minutes * 60 })
        }} disabled={running}>
          {[15, 25, 50].map((duration) => <option key={duration} value={duration}>{duration} minutes</option>)}
        </select>
      </div>
      <div className="dia-line">
        <strong className="dd-timer" role="timer" aria-label="Focus time remaining">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong>
        <div className="dd-actions">
          {running
            ? <button className="btn" onClick={() => apply({ minutes, paused: true, remaining: Math.max(0, Math.ceil((ends! - Date.now()) / 1000)) })}>Pause</button>
            : <button className="btn" onClick={() => {
              const start = Date.now()
              setNow(start)
              apply({ minutes, remaining: seconds || minutes * 60, ends: start + (seconds || minutes * 60) * 1000 })
            }}>{seconds > 0 && (paused || seconds < minutes * 60) ? 'Resume' : 'Start focus'}</button>}
          <button className="btn gh" disabled={seconds === minutes * 60 && !running && !paused} onClick={() => apply({ minutes, remaining: minutes * 60 })}>Reset</button>
        </div>
      </div>
      {seconds === 0 && <p role="status">Focus session complete.</p>}
    </section>
  )
}

type SearchKind = 'Tasks' | 'Meetings' | 'Plans' | 'Stories' | 'Reports'
interface SearchResult {
  kind: SearchKind
  id: string
  title: string
  detail: string
  text: string
  at: number
  tab?: DailyTab
}
export function DailySearch({ state, close, navigate, history }: {
  state: DiaState
  close: () => void
  navigate: (target: DailyTarget) => void
  history: (id: string) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('All')
  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    input.current?.focus()
    return () => dialog.close()
  }, [])
  const all: SearchResult[] = [
    ...state.items.map((item): SearchResult => ({
      kind: 'Tasks', tab: 'Work', id: item.id, title: item.title, at: item.at,
      detail: sourceName(item.source) + ' · ' + item.status, text: [item.detail, item.tags?.join(' '), taskPriority(item)].join(' ')
    })),
    ...state.meetings.map((meeting): SearchResult => ({
      kind: 'Meetings', tab: 'Meetings', id: meeting.id, title: meeting.title, at: meeting.start,
      detail: time(meeting.start), text: [meeting.detail, meeting.notes, meeting.prep, meeting.recap, structuredText(meeting.recapData)].join(' ')
    })),
    ...state.plans.map((plan): SearchResult => ({
      kind: 'Plans', tab: 'Plans', id: plan.id, title: jobs[plan.level] + ' · ' + plan.period, at: plan.at,
      detail: planGoals(plan.goals)[0] || 'No goals', text: plan.goals
    })),
    ...state.digest.map((story): SearchResult => ({
      kind: 'Stories', tab: 'Digest', id: story.id, title: story.title, at: story.at,
      detail: story.source, text: [story.detail, story.topics.join(' '), story.why].join(' ')
    })),
    ...state.runs.map((run): SearchResult => ({
      kind: 'Reports', id: run.id, title: jobs[run.job], at: run.at,
      detail: time(run.at) + ' · ' + run.status, text: reportText(run)
    }))
  ]
  const results = all.filter((item) => (kind === 'All' || kind === item.kind) && matches(query, item.title, item.detail, item.text))
    .sort((a, b) => b.at - a.at)
  const open = (result: SearchResult) => {
    close()
    if (result.tab) navigate({ tab: result.tab, id: result.id })
    else history(result.id)
  }
  return (
    <dialog ref={modal} className="dia dia-archive dd-search-dialog" aria-label="Search Dia Daily"
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="dia-archive-title"><h2>Search Dia Daily</h2>
        <button className="ib" aria-label="Close search" onClick={close}><X size={18} /></button>
      </div>
      <div className="dd-dialog-body">
        <form className="dd-toolbar" onSubmit={(event) => { event.preventDefault(); if (results[0]) open(results[0]) }}>
          <SearchInput label="Search tasks, meetings, plans, stories and reports" value={query} change={setQuery} inputRef={input} />
          <select aria-label="Search category" value={kind} onChange={(event) => setKind(event.target.value)}>
            {['All', 'Tasks', 'Meetings', 'Plans', 'Stories', 'Reports'].map((choice) => <option key={choice}>{choice}</option>)}
          </select>
          <button type="submit" hidden>Open first result</button>
        </form>
        <p role="status">{query.trim() ? results.length + ' results' : 'Recent items'}</p>
        {!results.length && <Empty title="No matching items" />}
        <div className="dd-results">
          {results.slice(0, 40).map((result) => (
            <button key={result.kind + result.id} className="dd-result" onClick={() => open(result)}>
              <span><strong>{result.title}</strong><small>{result.detail}</small></span>
              <small>{result.kind}</small><ArrowUpRight size={15} aria-hidden="true" />
            </button>
          ))}
        </div>
        {results.length > 40 && <p>Showing 40 results. Refine your search to see more.</p>}
      </div>
    </dialog>
  )
}

export function History({ runs, selected, close, renderReport }: {
  runs: DiaRun[]
  selected: string
  close: () => void
  renderReport: (run: DiaRun) => ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, search] = useState('')
  const [job, setJob] = useState<Job | ''>('')
  const [status, setStatus] = useState('')
  const [order, setOrder] = useState('new')
  const [pinned, setPinned] = useState(false)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    if (selected) document.getElementById('history-' + selected)?.scrollIntoView({ block: 'start' })
  }, [selected])
  const filtered = runs.filter((run) =>
    (!job || job === run.job) && (!status || status === run.status) &&
    (!pinned || run.pinned) && matches(query, reportText(run))
  ).sort((a, b) => order === 'old' ? a.at - b.at : b.at - a.at)
  return (
    <dialog className="dia dia-archive dd-history" aria-label="History" ref={dialog}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="dia-archive-title"><h2>History</h2>
        <button className="ib" aria-label="Close history" onClick={close}><X size={18} /></button>
      </div>
      <div className="dd-dialog-body">
        <div className="dd-toolbar">
          <SearchInput label="Search reports" value={query} change={search} />
          <select aria-label="Report type" value={job} onChange={(event) => setJob(event.target.value as Job | '')}>
            <option value="">All report types</option>
            {Object.entries(jobs).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select aria-label="Report status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option><option value="done">Completed</option>
            <option value="failed">Failed</option><option value="running">Running</option>
          </select>
          <select aria-label="Sort reports" value={order} onChange={(event) => setOrder(event.target.value)}>
            <option value="new">Newest first</option><option value="old">Oldest first</option>
          </select>
          <button className="btn" aria-pressed={pinned} onClick={() => setPinned(!pinned)}><Bookmark size={14} /> Pinned</button>
        </div>
        <p role="status">{filtered.length} {filtered.length === 1 ? 'report' : 'reports'}</p>
        {filtered.length ? filtered.map(renderReport) : <Empty title={runs.length ? 'No matching reports' : 'No reports yet'} />}
      </div>
    </dialog>
  )
}
