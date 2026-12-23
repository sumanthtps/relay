import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  Circle,
  Plus,
  Pencil,
  CalendarDays,
  BookOpen,
  Newspaper,
  Monitor,
  History,
  PanelRightClose,
  PanelRightOpen,
  X,
  ListChecks,
  Target,
  Sun,
  ArrowRight,
  Search,
  Copy,
  Download,
  Flag,
  Pin,
  RotateCcw,
  SlidersHorizontal,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronRight,
  Clock3,
  Settings2,
  Sunrise,
  ThumbsDown,
  ThumbsUp,
  Radio,
  RefreshCw,
  Mic,
  AlertCircle,
  Plug,
  Play,
  Timer,
  Square
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { DiaSky } from './DiaSky'
import { api, safe, set, toast, useStore } from './store'
import {
  dateKey,
  jobs,
  sources,
  period,
  planGoals,
  type DiaState,
  type DiaSettings,
  type Job,
  type Meeting,
  type Ref,
  type RunData,
  type DiaRun
} from '../../shared/dia'
import { DiaAssistantPage } from './Desktop'
import { Work } from './DiaWork'
import { Plans } from './DiaPlans'
import {
  DailySearch, DashboardStats, Empty, FocusTimer, History as ReportHistory, SearchInput,
  capture, copyDaily, dailyTabs, localDay, matches, openDiaLink as link, reportText, saveDaily,
  sourceName, structuredText, time, type DailyTarget
} from './DiaDailyTools'
import './dia.css'
import './dia-daily.css'

type State = DiaState & { recording: string }
function useDia() {
  const [state, update] = useState<State>()
  useEffect(() => {
    const load = () =>
      void safe(api.call('diaState')).then((x) => {
        if (x) update(x)
      })
    load()
    return api.on((e) => {
      if (e.type === 'dia') load()
    })
  }, [])
  return state
}
function save(patch: Partial<DiaSettings>) {
  return safe(api.call('diaConfigure', patch))
}
const settings = () => set({ settingsOpen: true, settingsTab: 'dia-ai' })
function Report({ text }: { text: string }) {
  return (
    <div className="dia-text">
      <ReactMarkdown
        components={{
          img: () => null,
          a: ({ href, children }) => (
            <button className="dia-link" onClick={() => href && link(href)}>
              {children}
            </button>
          )
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
function until(t: number) {
  const m = Math.round((t - Date.now()) / 60000)
  if (m <= 0) return 'now'
  if (m < 60) return 'in ' + m + ' min'
  const h = Math.floor(m / 60)
  return 'in ' + h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '')
}
function nextAt(hhmm: string, days?: (d: Date) => boolean) {
  const [h, m] = hhmm.split(':').map(Number)
  const d = new Date()
  d.setHours(h, m, 0, 0)
  for (let i = 0; i < 8 && (+d <= Date.now() || (days && !days(d))); i++) d.setDate(d.getDate() + 1)
  return d
}
const when = (d: Date) =>
  (dateKey(d) === dateKey(new Date()) ? 'today' : d.toLocaleDateString(undefined, { weekday: 'long' })) + ' at ' + clock(+d)
function RefList({ rows, icon }: { rows?: Ref[]; icon?: ReactNode }) {
  if (!rows?.length) return null
  return (
    <ul className="dia-refs">
      {rows.map((r, i) => (
        <li key={i}>
          {icon}
          <div>
            {r.url ? (
              <button className="dia-link" onClick={() => link(r.url!)}>
                {r.title} <ArrowUpRight size={13} />
              </button>
            ) : (
              <b>{r.title}</b>
            )}
            {(r.why || r.source || r.owner || r.due) && (
              <small>
                {[
                  r.why,
                  r.owner && 'Owner: ' + r.owner,
                  r.due && 'Due ' + time(r.due),
                  r.source && r.url ? names[r.source] || r.source : ''
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
function Points({ title, rows }: { title: string; rows?: string[] }) {
  if (!rows?.length) return null
  return (
    <div className="dia-points">
      <h4>{title}</h4>
      <ul>
        {rows.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  )
}
const names: Record<string, string> = {
  'google-calendar': 'Calendar',
  gmail: 'Gmail',
  notion: 'Notion',
  github: 'GitHub',
  slack: 'Slack',
  linear: 'Linear'
}
function Skipped({ list }: { list?: string[] }) {
  if (!list?.length) return null
  const off = list.filter((x) => x.endsWith('(off)')).map((x) => x.replace(' (off)', ''))
  const failed = list.filter((x) => !x.endsWith('(off)'))
  return (
    <div className="dia-skipped">
      {!!off.length && (
        <button className="dia-chip" onClick={() => settings()}>
          <Plug size={13} /> Connect {off.join(', ')}
        </button>
      )}
      {failed.map((x) => (
        <span key={x} className="dia-chip warn" title="Could not read this source on the last run">
          <AlertCircle size={13} /> {names[x] || x} unavailable
        </span>
      ))}
    </div>
  )
}
function Structured({ d, hideTop }: { d: RunData; hideTop?: boolean }) {
  return (
    <div className="dia-structured">
      {d.glance && <p className="dia-glance">{d.glance}</p>}
      {!hideTop && !!d.top?.length && (
        <div className="dia-points">
          <h4>Top 3</h4>
          <ol className="dia-top">
            {d.top.map((t, i) => (
              <li key={i}>
                <span>{i + 1}</span>
                <div>
                  {t.url ? (
                    <button className="dia-link" onClick={() => link(t.url!)}>
                      {t.title}
                    </button>
                  ) : (
                    <b>{t.title}</b>
                  )}
                  {t.why && <small>{t.why}</small>}
                  {t.goal && (
                    <small className="dia-goal-tag">
                      <Target size={12} /> {t.goal}
                    </small>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
      {!!d.urgent?.length && (
        <div className="dia-points">
          <h4>Needs you today</h4>
          <RefList rows={d.urgent} icon={<AlertCircle size={14} className="dia-hot" />} />
        </div>
      )}
      <Points title="Agenda" rows={d.agenda} />
      {!!d.context?.length && (
        <div className="dia-points">
          <h4>Background</h4>
          <RefList rows={d.context} />
        </div>
      )}
      <Points title="Decisions" rows={d.decisions} />
      {!!d.actions?.length && (
        <div className="dia-points">
          <h4>Action items</h4>
          <RefList rows={d.actions} icon={<Circle size={13} />} />
        </div>
      )}
      <Points title="Done" rows={d.done} />
      <Points title="Slipped" rows={d.slipped} />
      <Points title="Next" rows={d.next} />
      <Points title="Questions" rows={d.questions} />
    </div>
  )
}
function Body({ r, hideTop }: { r: DiaRun; hideTop?: boolean }) {
  return r.data && r.status === 'done' ? <Structured d={r.data} hideTop={hideTop} /> : <Report text={r.text} />
}
function Run({ job, id, title }: { job: Job; id?: string; title?: string }) {
  return (
    <button
      className="btn"
      onClick={async () => {
        const r = await safe(api.call('diaRun', job, id))
        if (r) toast(r.status === 'failed' ? r.text : jobs[job] + ' ready')
      }}
    >
      {title || jobs[job]}
    </button>
  )
}
export function DiaUsage() {
  const state = useDia()
  return state ? (
    <div className="dia-line">
      <b>Dia and Dia Daily</b>
      <span>
        {state.week.toLocaleString()} tokens this week · {state.today.toLocaleString()} today
      </span>
    </div>
  ) : null
}
function Interests({ s }: { s: DiaSettings }) {
  const [text, edit] = useState('')
  return (
    <section className="dia-interests">
      <h3>Interests</h3>
      <p>Click a topic to switch between Follow, More and Mute.</p>
      <div className="dia-flex">
        {Object.entries(s.topics).map(([topic, w]) => (
          <button
            key={topic}
            className={'dia-chip ' + (w === 2 ? 'more' : w < 0 ? 'mute' : '')}
            onClick={() => save({ topics: { ...s.topics, [topic]: w === 1 ? 2 : w === 2 ? -1 : 1 } })}
          >
            {topic} <small>{w === 2 ? 'More' : w < 0 ? 'Muted' : 'Follow'}</small>
          </button>
        ))}
      </div>
      <form
        className="dia-flex"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) {
            void save({ topics: { ...s.topics, [text.trim()]: 1 } })
            edit('')
          }
        }}
      >
        <input placeholder="Add a topic" value={text} onChange={(e) => edit(e.target.value)} />
        <button className="btn">Add</button>
      </form>
    </section>
  )
}
const labels = {
  'google-calendar': 'Google Calendar',
  gmail: 'Gmail',
  slack: 'Slack',
  notion: 'Notion',
  linear: 'Linear',
  github: 'GitHub'
}
function Connections({ s }: { s: DiaSettings }) {
  const [status, change] = useState<Record<string, string>>({})
  function check(refresh = false) {
    void safe(api.call('connectorStatus', null, refresh)).then((rows) =>
      change((old) => ({ github: old.github ?? 'missing', ...Object.fromEntries(sources.filter((id) => id !== 'github').map((id) => [id, rows?.find((row) => row.id === id)?.claude.state ?? 'missing'])) }))
    )
    void safe(api.call('githubStatus')).then((x) => change((old) => ({ ...old, github: x?.signedIn ? 'connected' : 'missing' })))
  }
  useEffect(() => check(), [])
  return (
    <section>
      <div className="dia-line">
        <h3>Sources</h3>
        <button className="ib" aria-label="Refresh connections" onClick={() => check(true)}>
          <RefreshCw size={15} />
        </button>
      </div>
      <p>Reports use Thunder activity and reminders. Dia reads imported sources through Claude Code and GitHub through the GitHub CLI.</p>
      {sources.map((x) => (
        <div className="dia-line" key={x}>
          <label>
            <input
              type="checkbox"
              checked={s.sources.includes(x)}
              onChange={(e) => save({ sources: e.target.checked ? [...s.sources, x] : s.sources.filter((y) => y !== x) })}
            />{' '}
            {labels[x]}
          </label>
          <small>{({ connected: 'Connected', missing: 'Not connected', needs_auth: 'Sign-in needed', disabled: 'Disabled', failed: 'Check failed', unverified: 'Unverified' })[status[x] as 'connected' | 'missing' | 'needs_auth' | 'disabled' | 'failed' | 'unverified'] ?? 'Checking…'}</small>
        </div>
      ))}
    </section>
  )
}
export function DiaSettingsPage() {
  const state = useDia()
  const [confirm, ask] = useState(false)
  if (!state) return null
  const s = state.settings
  function field(key: keyof DiaSettings, name: string, type = 'text', choices?: string[]) {
    const v = s[key]
    const update = (value: unknown) => save({ [key]: value })
    return (
      <label className="dia-line" key={key}>
        <span>{name}</span>
        {typeof v === 'boolean' ? (
          <input type="checkbox" checked={v} onChange={(e) => update(e.target.checked)} />
        ) : choices ? (
          <select value={String(v)} onChange={(e) => update(typeof v === 'number' ? +e.target.value : e.target.value)}>
            {choices.map((x, i) => (
              <option key={x} value={typeof v === 'number' ? i : x}>
                {x}
              </option>
            ))}
          </select>
        ) : Array.isArray(v) || key === 'notes' || key === 'watch' ? (
          <textarea
            key={String(v)}
            defaultValue={Array.isArray(v) ? v.join('\n') : String(v)}
            rows={3}
            onBlur={(e) =>
              update(
                key === 'notes' || key === 'watch'
                  ? e.target.value
                  : e.target.value
                      .split(/[\n,]/)
                      .map((x) => x.trim())
                      .filter(Boolean)
              )
            }
          />
        ) : (
          <input
            key={String(v)}
            type={type}
            defaultValue={String(v)}
            onBlur={(e) => update(type === 'number' ? +e.target.value : e.target.value)}
          />
        )}
      </label>
    )
  }
  return (
    <div className="dia settings-dia">
      <h2>Dia Daily</h2>
      <section>
        {field('enabled', 'Run Dia Daily in the background')}
        {field('login', 'Open Thunder at login')}
        {field('morning', 'Morning brief', 'time')}
        {field('weekends', 'Include weekends')}
        {field('summary', 'Evening summary', 'time')}
        {field('weekly', 'Weekly summary replaces daily', '', [
          'Sunday',
          'Monday',
          'Tuesday',
          'Wednesday',
          'Thursday',
          'Friday',
          'Saturday'
        ])}
        {field('lead', 'Prep lead in minutes', 'number')}
        {field('plans', 'Draft plans automatically')}
        {field('notes', 'Planning notes')}
        {field('transcribe', 'Offer meeting transcription on macOS 26+')}
      </section>
      <Connections s={s} />
      <section>
        <h3>Notifications and usage</h3>
        {field('mode', 'Proactivity', '', ['Quiet', 'Normal', 'Eager'])}
        <p>Normal adds urgent work. Eager adds all new work and the digest.</p>
        {field('watch', 'Tell me about')}
        <p>For example: anything from my manager, invoices over $500, PRs waiting on me more than a day. Leave out what you don't want to hear about.</p>
        {field('every', 'Check connected apps every (hours)', 'number')}
        {field('quietStart', 'Quiet from', 'time')}
        {field('quietEnd', 'Until', 'time')}
        {field('model', 'Writing model', '', ['gpt-6-luna', 'haiku'])}
        {field('allowance', 'Daily token allowance', 'number')}
        <p>Manual runs bypass the daily allowance. A provider call in progress may exceed the budget.</p>
      </section>
      <h3>Digest</h3>
      <section>
        {field('ai', 'Daily digest')}
        {field('digest', 'Delivery time', 'time')}
        {field('count', 'Stories per day', 'number')}
        {field('videoSearch', 'Search YouTube with Claude for each active topic')}
      </section>
      <Interests s={s} />
      <section>
        <h3>Feeds and filters</h3>
        <p>One entry per line. Slack, Notion and Linear use your Dia Daily source choices.</p>
        {field('categories', 'arXiv categories')}
        {field('feeds', 'HTTPS news feeds')}
        {field('channels', 'YouTube channel IDs')}
        {field('muted', 'Muted words and sources')}
      </section>
      <section>
        <h3>Run now</h3>
        <div className="dia-flex">
          {(Object.keys(jobs) as Job[]).map((j) =>
            ['prep', 'after'].includes(j) ? (
              <button className="btn" key={j} onClick={() => set({ settingsOpen: false, page: 'dia-ai', diaTarget: { job: j, id: '' } })}>
                {jobs[j]}
              </button>
            ) : (
              <Run key={j} job={j} />
            )
          )}
        </div>
      </section>
      <section>
        {confirm ? (
          <div className="dia-flex">
            Remove all Dia Daily data, settings and transcripts?
            <button
              className="btn dn"
              onClick={() => {
                void safe(api.call('diaClear'))
                ask(false)
              }}
            >
              Delete all Dia data
            </button>
            <button className="btn" onClick={() => ask(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="btn dn" onClick={() => ask(true)}>
            Clear Dia data
          </button>
        )}
      </section>
    </div>
  )
}
function MeetingForm({ meeting, close }: { meeting?: Meeting; close: () => void }) {
  const [saving, setSaving] = useState(false)
  const local = (value: number) => {
    const date = new Date(value)
    return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  }
  const start = meeting?.start ?? Math.ceil(Date.now() / 1800000) * 1800000
  return (
    <form className="dd-editor" onSubmit={async (event) => {
      event.preventDefault()
      if (saving) return
      const data = new FormData(event.currentTarget)
      setSaving(true)
      try {
        if (await safe(api.call('diaSaveMeeting', {
          title: String(data.get('title')),
          start: new Date(String(data.get('start'))).getTime(),
          end: new Date(String(data.get('end'))).getTime(),
          detail: String(data.get('detail'))
        }, meeting?.id))) close()
      } finally { setSaving(false) }
    }}>
      <div className="dd-fields">
        <label className="dd-span">Meeting title<input name="title" required maxLength={500} defaultValue={meeting?.title} /></label>
        <label>Starts<input type="datetime-local" name="start" required defaultValue={local(start)} /></label>
        <label>Ends<input type="datetime-local" name="end" required defaultValue={local(meeting?.end ?? start + 1800000)} /></label>
        <label className="dd-span">Meeting description<textarea name="detail" rows={2} maxLength={10000} defaultValue={meeting?.detail} /></label>
      </div>
      <div className="dd-actions">
        <button className="btn pr" disabled={saving}>{meeting ? 'Save meeting' : 'Create meeting'}</button>
        <button type="button" className="btn gh" onClick={close}>Cancel</button>
      </div>
    </form>
  )
}
const meetingViews = [
  ['all', 'All meetings'], ['today', 'Today'], ['upcoming', 'Upcoming'], ['past', 'Past'],
  ['prep', 'Needs prep'], ['recap', 'Needs recap'], ['pinned', 'Pinned'], ['transcripts', 'Has transcript']
] as const
function Meetings({ state, now, target, initialFilter }: { state: State; now: number; target?: string; initialFilter?: string }) {
  const [query, search] = useState('')
  const [filter, choose] = useState(initialFilter ?? 'all')
  const [creating, setCreating] = useState(false)
  const [onlyConflicts, setConflicts] = useState(false)
  const today = dateKey(new Date(now))
  const conflicts = new Map<string, number>()
  const ordered = [...state.meetings].sort((a, b) => a.start - b.start)
  ordered.forEach((meeting, index) => {
    for (let next = index + 1; next < ordered.length && ordered[next].start < meeting.end; next++) {
      const other = ordered[next]
      conflicts.set(meeting.id, (conflicts.get(meeting.id) ?? 0) + 1)
      conflicts.set(other.id, (conflicts.get(other.id) ?? 0) + 1)
    }
  })
  const rows = ordered.filter((meeting) => {
    if (!matches(query, meeting.title, meeting.detail, meeting.notes, meeting.prep, meeting.recap)) return false
    if (onlyConflicts && !conflicts.has(meeting.id)) return false
    switch (filter) {
      case 'today': return dateKey(new Date(meeting.start)) === today
      case 'upcoming': return meeting.end > now
      case 'past': return meeting.end <= now
      case 'prep': return meeting.end > now && !meeting.prep && !meeting.prepData
      case 'recap': return meeting.end <= now && !meeting.recap && !meeting.recapData
      case 'pinned': return meeting.pinned
      case 'transcripts': return meeting.transcript
      default: return true
    }
  }).sort((a, b) => {
    if (a.end <= now && b.end <= now) return b.start - a.start
    if (a.end <= now) return 1
    if (b.end <= now) return -1
    return a.start - b.start
  })
  const groups = new Map<string, Meeting[]>()
  for (const row of rows) {
    const key = dateKey(new Date(row.start))
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return (
    <>
      <div className="dd-toolbar">
        <SearchInput label="Search meetings" value={query} change={search} />
        <select aria-label="Filter meetings" value={filter} onChange={(event) => choose(event.target.value)}>
          {meetingViews.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button className="btn" aria-pressed={onlyConflicts} onClick={() => setConflicts(!onlyConflicts)}><Flag size={14} /> Conflicts</button>
        <button className="btn" aria-expanded={creating} onClick={() => setCreating(!creating)}><Plus size={16} /> Add local meeting</button>
        {state.settings.sources.includes('google-calendar')
          ? <Run job="calendar" />
          : <button className="btn" onClick={settings}>Set up Google Calendar</button>}
      </div>
      {creating && <MeetingForm close={() => { setCreating(false); choose('all'); search(''); setConflicts(false) }} />}
      <p className="dd-count" role="status">{rows.length} {rows.length === 1 ? 'meeting' : 'meetings'}</p>
      {!rows.length && <Empty title={state.meetings.length ? 'No matching meetings' : 'No meetings yet'} />}
      {[...groups].map(([key, meetings]) => (
        <div className="dd-meeting-day" key={key}>
          <h2>{key === today ? 'Today · ' : ''}{localDay(meetings[0].start)}</h2>
          {meetings.map((meeting) => <MeetingCard key={meeting.id} m={meeting} state={state} now={now} targeted={target === meeting.id}
            overlap={conflicts.get(meeting.id) ?? 0} />)}
        </div>
      ))}
    </>
  )
}

function MeetingCard({ m, state, now, overlap, targeted }: {
  m: Meeting; state: State; now: number; overlap: number; targeted?: boolean
}) {
  const [apps, load] = useState<{ pid: string; name: string }[]>([]),
    [pid, choose] = useState(''),
    [text, show] = useState('')
  const [pickingAudio, setPickingAudio] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [notes, setNotes] = useState(m.notes)
  const anchor = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!targeted) return
    anchor.current?.focus({ preventScroll: true })
    anchor.current?.scrollIntoView({ block: 'start' })
  }, [targeted])
  const live = m.start <= now && m.end > now
  const past = m.end <= now
  const listening = state.recording === m.id
  const prepText = m.prep || structuredText(m.prepData)
  const recapText = m.recap || structuredText(m.recapData)
  async function saveNotes() {
    if (notes !== m.notes) await safe(api.call('diaNotes', m.id, notes))
  }
  async function exportMeeting() {
    const text = ['# ' + m.title, time(m.start) + ' – ' + time(m.end), m.detail,
      notes && '## Notes\n\n' + notes, prepText && '## Prep\n\n' + prepText,
      recapText && '## Recap\n\n' + recapText].filter(Boolean).join('\n\n')
    await saveDaily('dia-meeting-' + dateKey(new Date(m.start)), text)
  }
  return (
    <section ref={anchor} tabIndex={targeted ? -1 : undefined} id={'dia-' + m.id} className={'dia-meeting' + (live ? ' live' : past ? ' past' : '') + (targeted ? ' dd-highlight' : '')}>
      <div className="dia-line">
        <div>
          <small>
            {clock(m.start)} – {clock(m.end)} · {Math.round((m.end - m.start) / 60000)} min · {sourceName(m.source)}
          </small>
          <h3>{m.title}</h3>
        </div>
        <div className="dd-actions">
          <span className={'dd-pill' + (live ? ' positive' : '')}>{live ? 'Now' : past ? 'Ended' : until(m.start)}</span>
          {!!overlap && <span className="dd-pill warning"><Flag size={13} /> {overlap} overlapping</span>}
          <button className="ib" aria-label="Pin meeting" title={m.pinned ? 'Unpin meeting' : 'Pin meeting'} aria-pressed={!!m.pinned}
            onClick={() => safe(api.call('diaPinMeeting', m.id, !m.pinned))}><Pin size={16} /></button>
          <button className="ib" aria-label="Export meeting" title="Export meeting" onClick={exportMeeting}><Download size={16} /></button>
          {m.url && <button className="ib" title="Open invite" aria-label="Open invite" onClick={() => link(m.url)}><ArrowUpRight size={16} /></button>}
          {m.source === 'Manual' && <button className="btn" aria-expanded={editing} onClick={() => setEditing(!editing)}>Edit meeting</button>}
        </div>
      </div>
      {editing && (
        <>
          <MeetingForm meeting={m} close={() => setEditing(false)} />
          {!confirm
            ? <button className="btn gh" onClick={() => setConfirm(true)}>Delete local meeting</button>
            : <div className="dd-feedback dd-actions"><span>Delete this meeting and its saved notes?</span>
                <button className="btn dn" disabled={listening} onClick={() => safe(api.call('diaDeleteMeeting', m.id))}>Delete meeting</button>
                <button className="btn gh" onClick={() => setConfirm(false)}>Cancel</button>
              </div>}
        </>
      )}
      {m.detail && <p className="dia-muted dd-note">{m.detail}</p>}
      <div className="dia-stages">
        <div className="dia-stage">
          <div className="dia-line">
            <h4>Prep</h4>
            <div className="dd-actions">
              {prepText && <button className="ib" aria-label="Copy meeting prep" title="Copy meeting prep" onClick={() => copyDaily(prepText, 'Meeting prep')}><Copy size={14} /></button>}
              <Run job="prep" id={m.id} title={m.prep ? 'Redo prep' : 'Prepare'} />
            </div>
          </div>
          {m.prepData ? (
            <Structured d={m.prepData} />
          ) : m.prep ? (
            <Report text={m.prep} />
          ) : (
            <p className="dia-muted">Agenda, background and questions, ready {state.settings.lead} min before.</p>
          )}
        </div>
        <div className="dia-stage">
          <div className="dia-line">
            <h4>Live</h4>
            {listening ? (
              <button className="btn dn" onClick={() => api.call('diaStopAudio')}>
                <Radio size={14} /> Stop transcript
              </button>
            ) : null}
          </div>
          {!state.settings.transcribe ? (
            <p className="dia-muted">
              Transcripts are off.{' '}
              <button className="dia-link" onClick={() => settings()}>
                Turn on in settings
              </button>
            </p>
          ) : past ? (
            <p className="dia-muted">{m.transcript ? 'Transcript saved on this Mac.' : 'No transcript for this meeting.'}</p>
          ) : listening ? (
            <p className="dia-hot">Transcribing on this Mac. Tell the others you are transcribing.</p>
          ) : state.recording ? (
            <p>Audio is in use.</p>
          ) : !pickingAudio ? (
            <button className="btn" onClick={async () => {
              const apps = await safe(api.call('diaApps'))
              if (apps) { load(apps); setPickingAudio(true) }
            }}>
              <Mic size={14} /> Start transcript
            </button>
          ) : (
            <div className="dia-flex">
              <select aria-label="Audio source" value={pid} onChange={(e) => choose(e.target.value)}>
                <option value="">Choose audio</option>
                <option value="0">Microphone only</option>
                {apps.map((a) => (
                  <option key={a.pid} value={a.pid}>
                    {a.name} and microphone
                  </option>
                ))}
              </select>
              <button className="btn pr" disabled={!pid} onClick={() => safe(api.call('diaListen', m.id, pid))}>
                Start
              </button>
              <small className="dia-muted">Ask everyone's consent first. Audio stays on this Mac and is not saved.</small>
            </div>
          )}
          {m.transcript && (
            <button
              className="dia-link"
              onClick={async () => show(text ? '' : (await safe(api.call('diaTranscript', m.id))) || 'No speech yet')}
            >
              {text ? 'Hide transcript' : 'Read transcript'}
            </button>
          )}
          {text && <><div className="dia-text dia-transcript">{text}</div>
            <button className="btn" onClick={() => copyDaily(text, 'Transcript')}><Copy size={14} /> Copy transcript</button></>}
          <textarea aria-label="Meeting notes" placeholder="Your notes" value={notes} maxLength={50000}
            onBlur={(event) => { if (!event.relatedTarget?.matches('[data-save-notes]')) void saveNotes() }}
            onChange={(event) => setNotes(event.target.value)} />
          <div className="dd-actions">
            <button className="btn gh" disabled={!!notes.trim()} onClick={() => setNotes('Agenda\n- \n\nDecisions\n- \n\nFollow-ups\n- ')}>Use notes template</button>
            <button className="btn" data-save-notes disabled={notes === m.notes} onClick={saveNotes}>Save notes</button>
            {notes && <button className="ib" aria-label="Copy meeting notes" title="Copy meeting notes" onClick={() => copyDaily(notes, 'Meeting notes')}><Copy size={14} /></button>}
          </div>
        </div>
        <div className="dia-stage">
          <div className="dia-line">
            <h4>Recap</h4>
            <div className="dd-actions">
              {recapText && <button className="ib" aria-label="Copy meeting recap" title="Copy meeting recap" onClick={() => copyDaily(recapText, 'Meeting recap')}><Copy size={14} /></button>}
              <Run job="after" id={m.id} title={m.recap ? 'Redo recap' : 'Recap'} />
            </div>
          </div>
          {m.recapData ? (
            <Structured d={m.recapData} />
          ) : m.recap ? (
            <Report text={m.recap} />
          ) : (
            <p className="dia-muted">
              Decisions, action items with owners and open questions, 5 min after it ends. Action items join your pending work.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
function Digest({ state, target, initialFilter }: { state: State; target?: string; initialFilter?: string }) {
  const [view, choose] = useState(initialFilter ?? 'feed')
  const [query, search] = useState('')
  const [source, setSource] = useState('')
  const [topic, setTopic] = useState('')
  const [order, setOrder] = useState('rank')
  const [expanded, expand] = useState<string[]>([])
  const anchor = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!target) return
    anchor.current?.focus({ preventScroll: true })
    anchor.current?.scrollIntoView({ block: 'start' })
  }, [target])
  const channels = [...new Set(state.digest.map((story) => story.source))].sort()
  const topics = [...new Set(state.digest.flatMap((story) => story.topics))].sort()
  const saved = state.digest.filter((story) => story.saved)
  const stories = state.digest.filter((story) => {
    if (view === 'saved' && !story.saved) return false
    if (view === 'hidden' && !story.dismissed) return false
    if (view === 'read' && (!story.read || story.dismissed)) return false
    if (view === 'feed' || view === 'unread') {
      if (story.id !== target && (
        story.dismissed || story.topics.some((name) => state.settings.topics[name] < 0) ||
        state.settings.muted.some((word) => word && [story.source, story.url, story.title, story.detail].join(' ').toLocaleLowerCase().includes(word.toLocaleLowerCase()))
      )) return false
      if (view === 'unread' && story.read) return false
    }
    return (!source || story.source === source) && (!topic || story.topics.includes(topic)) &&
      matches(query, story.source, story.title, story.detail, story.topics.join(' '), story.why)
  }).sort((a, b) => {
    if (order === 'old') return a.at - b.at
    if (order === 'title') return a.title.localeCompare(b.title)
    if (order === 'rank') return b.score - a.score || b.at - a.at
    return b.at - a.at
  })
  const readingList = () => '# Dia Daily reading list\n\n' + saved.map((story) =>
    '- [' + (story.read ? 'x' : ' ') + '] [' + story.title + '](' + story.url + ') · ' + story.source
  ).join('\n')
  return (
    <>
      {!state.digest.length ? (
        <>
          <div className="dia-channels">
            {[
              { name: 'News', detail: 'Hacker News and RSS', Icon: Newspaper },
              { name: 'Research', detail: 'arXiv and Hugging Face', Icon: BookOpen },
              { name: 'Video', detail: 'YouTube channels', Icon: Monitor }
            ].map(({ name, detail, Icon }) => (
              <button key={name} onClick={settings}><Icon size={20} /><strong>{name}</strong><small>{detail}</small></button>
            ))}
          </div>
          <Interests s={state.settings} />
        </>
      ) : (
        <>
          <details className="dia-interests-bar">
            <summary><SlidersHorizontal size={16} /> Manage topics</summary>
            <Interests s={state.settings} />
          </details>
          <section className="dia-stories dd-stories">
            <div className="dia-line">
              <h3><Newspaper size={17} /> Stories</h3>
              {!!saved.length && <div className="dd-actions">
                <button className="btn" onClick={() => copyDaily(readingList(), 'Reading list')}><Copy size={15} /> Copy reading list</button>
                <button className="btn" onClick={() => saveDaily('dia-reading-list', readingList())}><Download size={15} /> Export reading list</button>
              </div>}
            </div>
            <div className="dd-statuses" role="group" aria-label="Reading status">
              {[
                ['feed', 'All stories'], ['unread', 'Unread'], ['saved', 'Saved'],
                ['read', 'Read'], ['hidden', 'Hidden']
              ].map(([value, label]) => (
                <button className="btn" key={value} aria-pressed={view === value} onClick={() => choose(value)}>
                  {label}{value === 'saved' && <small>{saved.length}</small>}
                </button>
              ))}
            </div>
            <div className="dd-toolbar">
              <SearchInput label="Find stories" value={query} change={search} />
              <select aria-label="Filter by source" value={source} onChange={(event) => setSource(event.target.value)}>
                <option value="">All sources</option>{channels.map((name) => <option key={name}>{name}</option>)}
              </select>
              <select aria-label="Filter by topic" value={topic} onChange={(event) => setTopic(event.target.value)}>
                <option value="">All topics</option>{topics.map((name) => <option key={name}>{name}</option>)}
              </select>
              <select aria-label="Sort stories" value={order} onChange={(event) => setOrder(event.target.value)}>
                <option value="rank">Relevance</option><option value="new">Recently added</option>
                <option value="old">Oldest added</option><option value="title">Title</option>
              </select>
              {(query || source || topic) && <button className="btn gh" onClick={() => { search(''); setSource(''); setTopic('') }}>Clear filters</button>}
            </div>
            <p className="dd-count" role="status">{stories.length} {stories.length === 1 ? 'story' : 'stories'}</p>
            {!stories.length && <Empty title="No matching stories" />}
            {stories.map((story) => {
              const highlight = story.id === target
              const full = expanded.includes(story.id)
              const status = (patch: Parameters<typeof api.call<'diaStoryStatus'>>[2]) => safe(api.call('diaStoryStatus', story.id, patch))
              return (
                <article key={story.id} ref={highlight ? anchor : undefined} tabIndex={highlight ? -1 : undefined} className={highlight ? 'dd-highlight' : ''}>
                  <div className="dd-story-body">
                    <div className="dd-meta"><small>{story.source} · {time(story.at)}</small>
                      {story.read && <span className="dd-pill">Read</span>}
                      {story.dismissed && <span className="dd-pill">Hidden</span>}
                    </div>
                    <h3><button className="dia-link" onClick={() => { link(story.url); if (!story.read) void status({ read: true }) }}>
                      {story.title}<ArrowUpRight size={15} aria-hidden="true" />
                    </button></h3>
                    {story.detail && <p className={full ? 'dd-note' : 'dia-muted dia-clamp'}>{story.detail}</p>}
                    {story.detail.length > 145 && <button className="dia-link" aria-expanded={full} onClick={() =>
                      expand(full ? expanded.filter((id) => id !== story.id) : [...expanded, story.id])}>{full ? 'Show less' : 'Read description'}</button>}
                    {story.why && <details><summary>Why this story?</summary><p>{story.why.replace(/^ · /, '')}</p></details>}
                    <div className="dd-meta">{story.topics.map((name) => <button key={name} className="dd-pill dd-tag" onClick={() => setTopic(name)}>{name}</button>)}</div>
                  </div>
                  <div className="dd-story-actions dd-actions">
                    <button className="ib" aria-label="Bookmark" title={story.saved ? 'Remove bookmark' : 'Bookmark'} aria-pressed={!!story.saved}
                      onClick={() => status({ saved: !story.saved })}><Bookmark size={16} /></button>
                    <button className="ib" aria-label={story.read ? 'Mark unread' : 'Mark read'} title={story.read ? 'Mark unread' : 'Mark read'}
                      onClick={() => status({ read: !story.read })}><Check size={16} /></button>
                    {[1, -1].map((vote) => <button key={vote} className="ib" aria-pressed={story.vote === vote}
                      aria-label={vote === 1 ? 'More like this' : 'Less like this'} title={vote === 1 ? 'More like this' : 'Less like this'}
                      onClick={() => status({ vote: story.vote === vote ? 0 : vote })}>{vote === 1 ? <ThumbsUp size={15} /> : <ThumbsDown size={15} />}</button>)}
                    <button className="ib" aria-label="Copy story link" title="Copy story link" onClick={() => copyDaily(story.url, 'Story link')}><Copy size={15} /></button>
                    <button className="ib" aria-label="Add story to work" title="Add story to work"
                      onClick={() => capture('Read: ' + story.title, 'story:' + story.id, story.detail, story.url)}><Plus size={16} /></button>
                    <button className="ib" aria-label={story.dismissed ? 'Restore story' : 'Hide story'} title={story.dismissed ? 'Restore story' : 'Hide story'}
                      onClick={() => status({ dismissed: !story.dismissed })}>{story.dismissed ? <RotateCcw size={15} /> : <X size={16} />}</button>
                  </div>
                </article>
              )
            })}
          </section>
        </>
      )}
    </>
  )
}

const isNight = (at: number) => { const hour = new Date(at).getHours(); return hour >= 18 || hour < 5 }
function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
export function DiaPage({ daily }: { daily: boolean }) {
  return daily ? <DiaDailyPage /> : <DiaAssistantPage />
}

function DiaDailyPage() {
  const state = useDia()
  const target = useStore((store) => store.diaTarget)
  const settingsOpen = useStore((store) => store.settingsOpen)
  const [location, setLocation] = useState<DailyTarget>({ tab: 'Today' })
  const [expanded, expand] = useState(() => localStorage.getItem('dia.sidebar') === 'open')
  const [archive, setArchive] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [now, setNow] = useState(Date.now)
  const pageScroll = useRef<HTMLDivElement>(null)
  const tab = location.tab

  function navigate(next: DailyTarget) {
    setLocation(next)
    pageScroll.current?.scrollTo({ top: 0 })
  }
  useEffect(() => {
    if (!target || !state) return
    if (target.job === 'digest') navigate({ tab: 'Digest' })
    else if (['prep', 'after', 'invite'].includes(target.job) && (!target.id || state.meetings.some((meeting) => meeting.id === target.id)))
      navigate({ tab: 'Meetings', id: target.id })
    else if (state.runs.some((run) => run.id === target.id)) setArchive(target.id)
    set({ diaTarget: undefined })
  }, [target, state])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!state || settingsOpen) return
    const keydown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      setSearching(true)
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [!!state, settingsOpen])
  if (!state) return <div className="dd-loading" role="status">Loading Dia Daily…</div>

  const s = state.settings
  const runs = state.runs
  const active = runs.find((run) => run.status === 'running')
  const today = state.plans.find((plan) => plan.level === 'day' && plan.period === period('day', new Date(now)))
  const weekPlan = state.plans.find((plan) => plan.level === 'week' && plan.period === period('week', new Date(now)))
  const brief = runs.find((run) => run.job === 'morning' && run.status === 'done' && dateKey(new Date(run.at)) === dateKey(new Date(now)))
  const upcoming = state.meetings.filter((meeting) => meeting.end > now).sort((a, b) => a.start - b.start)
  const open = state.items.filter((item) => item.status === 'open').length
  const current = runs.find((run) => run.job === (tab === 'Digest' ? 'digest' : 'morning'))
  const busy = active ? 'Running ' + jobs[active.job].toLowerCase() : ''
  const dueAt = nextAt(s.morning, (date) => s.weekends || (date.getDay() > 0 && date.getDay() < 6))
  const icons = [Sun, ListChecks, CalendarDays, Target, Newspaper]
  const sectionKey = [tab, location.filter, location.id].join(':')
  const priorityGoals = planGoals(today?.goals ?? '')
  const useBriefPriorities = !today?.accepted && !!brief?.data?.top?.length
  const summaryJobs = [
    ['daily', nextAt(s.summary, (date) => date.getDay() !== s.weekly)],
    ['weekly', nextAt(s.summary, (date) => date.getDay() === s.weekly)]
  ] as const

  function report(run: DiaRun, archived = false): ReactNode {
    const failed = run.status === 'failed'
    const runMeeting = run.meeting && state!.meetings.some((meeting) => meeting.id === run.meeting)
    return (
      <section className={'dia-report dd-report' + (archived && archive === run.id ? ' dd-highlight' : '')}
        key={run.id} id={(archived ? 'history-' : 'dia-') + run.id}>
        <div className="dia-line">
          <div><h3><Sunrise size={18} />{jobs[run.job]}</h3>
            <small>{time(run.at)} · {run.tokens.toLocaleString()} tokens{run.late ? ' · Late' : ''}</small>
          </div>
          {archived && <span className={'dd-pill' + (failed ? ' warning' : run.status === 'done' ? ' positive' : '')}>
            {failed ? 'Failed' : run.status === 'done' ? 'Completed' : 'Running'}
          </span>}
          <div className="dd-actions">
            {run.status !== 'running' && (
              <>
                <button className="ib" aria-label="Pin report" title={run.pinned ? 'Unpin report' : 'Pin report'} aria-pressed={!!run.pinned}
                  onClick={() => safe(api.call('diaPinRun', run.id, !run.pinned))}><Pin size={15} /></button>
                <button className="ib" aria-label="Copy report" title="Copy report" onClick={() => copyDaily(reportText(run), 'Report')}><Copy size={15} /></button>
                <button className="ib" aria-label="Export report" title="Export report" onClick={() =>
                  saveDaily('dia-' + run.job + '-' + dateKey(new Date(run.at)), reportText(run))}><Download size={15} /></button>
              </>
            )}
            {failed && (!run.meeting || runMeeting) && <Run job={run.job} id={run.meeting} title="Retry report" />}
            {archived && runMeeting && <button className="btn" onClick={() => {
              setArchive(null); navigate({ tab: 'Meetings', id: run.meeting })
            }}>Open meeting</button>}
          </div>
        </div>
        <Body r={run} hideTop={!archived && run.job === 'morning' && tab === 'Today'} />
        <Skipped list={run.skipped} />
        {!!run.links.length && <details><summary>Sources ({run.links.length})</summary>
          {run.links.map((entry) => <div key={entry.id + entry.title}>
            <button className="dia-link" onClick={() => link(entry.url)}>{sourceName(entry.source)} · {entry.title} <ArrowUpRight size={13} /></button>
          </div>)}
        </details>}
      </section>
    )
  }
  return (
    <div className="dia-workspace dd-workspace">
      <div className="dia scroll daily dd-daily" ref={pageScroll}>
        <header className="drag">
          <b><Sun size={17} aria-hidden="true" /> Dia Daily</b>
          <button className="btn nodrag dd-search-trigger" aria-haspopup="dialog" onClick={() => setSearching(true)}>
            <Search size={16} /> Search Dia Daily <kbd>{api.platform === 'darwin' ? '⌘⇧F' : 'Ctrl⇧F'}</kbd>
          </button>
        </header>
        <div className="dia-body">
            <>
              <nav className="dia-tabs dd-tabs" aria-label="Dia Daily sections">
                {dailyTabs.map((name, index) => {
                  const Icon = icons[index]
                  return <button key={name} className={tab === name ? 'on' : ''} aria-current={tab === name ? 'page' : undefined}
                    onClick={() => navigate({ tab: name })}><Icon size={16} aria-hidden="true" />{name}
                    {name === 'Work' && open > 0 && <small aria-hidden="true">{open}</small>}
                  </button>
                })}
              </nav>
              {tab === 'Today' || tab === 'Digest' ? (
                <div className={'dd-masthead' + (tab === 'Digest' || isNight(now) ? ' night' : '')}>
                  <DiaSky night={tab === 'Digest' || isNight(now)} />
                  <div>
                    <div className="dd-date"><CalendarDays size={15} aria-hidden="true" /> {new Date(now).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
                    <h1>{tab === 'Digest' ? 'Your reading list' : greeting()}</h1>
                    <p>{tab === 'Digest' ? 'News, research, and videos on your topics' : upcoming[0]
                      ? (upcoming[0].start <= now ? 'In progress · ' : 'Next meeting · ') + upcoming[0].title + ' · ' + clock(upcoming[0].start)
                      : 'No upcoming meetings'}</p>
                  </div>
                  <div className="dd-mast-actions">
                    {active
                      ? <button className="btn" onClick={() => safe(api.call('diaStop'))}><Square size={15} /> Stop {jobs[active.job]}</button>
                      : <button className="btn pr" onClick={async () => {
                          const job = tab === 'Digest' ? 'digest' : 'morning'
                          const run = await safe(api.call('diaRun', job))
                          if (run) toast(run.status === 'failed' ? run.text : jobs[job] + ' ready')
                        }}><Play size={16} />{tab === 'Digest' ? 'Run digest' : brief ? 'Refresh brief' : 'Run morning brief'}</button>}
                    <button className="btn gh" title="Schedule settings" onClick={settings}>
                      <Clock3 size={15} />{tab === 'Digest'
                        ? s.ai ? 'Next digest ' + when(nextAt(s.digest)) : 'Digest schedule off'
                        : s.enabled ? 'Next brief ' + when(dueAt) : 'Brief schedule off'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className={'dd-section-head' + (tab === 'Plans' ? ' dd-plans-intro' : '')}>
                  <div><h1>{tab}</h1>
                    {tab === 'Plans' && <p>Set goals for today, or work back from a bigger milestone.</p>}
                  </div>
                  {active && <button className="btn dn" onClick={() => safe(api.call('diaStop'))}><Square size={15} /> Stop {jobs[active.job]}</button>}
                </div>
              )}
              {busy && <div className="dd-running" role="status"><RefreshCw size={15} aria-hidden="true" />{busy}</div>}
              {['Today', 'Digest'].includes(tab) && current?.status === 'failed' && (
                <button className="dia-banner dia-line" onClick={() => setArchive(current.id)}>
                  <AlertCircle size={16} /> {jobs[current.job]} · {current.text.slice(0, 150)} <ChevronRight size={15} />
                </button>
              )}
              {state.recording && state.recording !== 'wake' && (
                <div className="dia-line dia-hot">
                  <Radio size={15} /> Listening · {state.recording === 'voice' ? 'Voice' : 'Meeting'}
                  <button className="btn dn" onClick={() => safe(api.call('diaStopAudio'))}>Stop listening</button>
                </div>
              )}
              {tab === 'Today' && (
                <>
                  <DashboardStats state={state} now={now} navigate={navigate} />
                  <div className="dia-columns dd-today-columns">
                    <div>
                      {brief ? report(brief) : (
                        <section className="dia-welcome">
                          <h3><Sunrise size={18} /> Morning brief</h3>
                          <p>Get priorities, upcoming meetings, and replies that need your attention.</p>
                          <button className="dia-link" onClick={settings}>Choose sources <ArrowRight size={14} /></button>
                        </section>
                      )}
                      <Work compact items={state.items} morning={s.morning} refresh={<Run job="pending" title="Refresh work" />}
                        openWork={(tag) => navigate({ tab: 'Work', filter: tag ? 'tag:' + tag : undefined })} />
                      <section className="dia-summaries">
                        <h3><BookOpen size={17} /> Summaries</h3>
                        {summaryJobs.map(([job, next]) => {
                          const last = runs.find((run) => run.job === job && run.status === 'done' && run.at <= now)
                          return <details key={job} className="dia-summary">
                            <summary><b>{jobs[job]}</b><small>{last ? time(last.at) : 'Not run yet'} · {s.enabled ? 'Next ' + when(next) : 'Schedule off'}</small></summary>
                            {last ? <Body r={last} /> : <p>No summary yet.</p>}
                            <div className="dd-actions">
                              <Run job={job} title={'Run ' + jobs[job].toLowerCase() + ' now'} />
                              {last && <button className="dia-link" onClick={() => setArchive(last.id)}>Open report</button>}
                            </div>
                          </details>
                        })}
                      </section>
                    </div>
                    <div>
                      <section className="dia-priorities">
                        <div className="dia-line"><h3><Target size={17} /> Today’s priorities</h3>
                          <button className="ib" aria-label="Edit priorities" title="Edit priorities"
                            onClick={() => navigate({ tab: 'Plans', id: today?.id, filter: 'edit' })}><Pencil size={16} /></button>
                        </div>
                        {useBriefPriorities ? brief?.data?.top?.map((priority, index) => (
                          <div className="dia-goal dd-priority" key={index}>
                            <span>{index + 1}</span>
                            <div>
                              {priority.url ? <button className="dia-link" onClick={() => link(priority.url!)}>{priority.title}</button> : priority.title}
                              {priority.why && <small>{priority.why}</small>}
                              {priority.goal && <small className="dia-goal-tag"><Target size={12} /> {priority.goal}</small>}
                            </div>
                            <button className="ib" aria-label={'Add priority to work: ' + priority.title} title="Add priority to work" onClick={() =>
                              capture(priority.title, 'brief:' + dateKey(new Date(now)) + ':' + priority.title, priority.why, priority.url, priority.due)}><Plus size={15} /></button>
                          </div>
                        )) : priorityGoals.length && today ? priorityGoals.map((goal, index) => (
                          <div className="dia-goal dd-priority" key={goal}>
                            <input type="checkbox" aria-label={goal} checked={!!today.completedGoals?.includes(goal)}
                              onChange={(event) => safe(api.call('diaCompleteGoal', today.id, goal, event.target.checked))} />
                            <div>{goal}{weekPlan && index === 0 && <small className="dia-goal-tag"><Target size={12} /> Week: {planGoals(weekPlan.goals)[0]}</small>}</div>
                          </div>
                        )) : <><p>Set priorities for the day.</p><button className="dia-link" onClick={() => navigate({ tab: 'Plans' })}>Plan the day <ArrowRight size={14} /></button></>}
                      </section>
                      <section>
                        <div className="dia-line"><h3><CalendarDays size={17} /> Up next</h3>
                          <button className="ib" aria-label="All meetings" onClick={() => navigate({ tab: 'Meetings' })}><ChevronRight size={16} /></button>
                        </div>
                        {upcoming.length ? upcoming.slice(0, 3).map((meeting) => (
                          <button key={meeting.id} className="dia-event" onClick={() => navigate({ tab: 'Meetings', id: meeting.id })}>
                            <small>{time(meeting.start)} · {Math.round((meeting.end - meeting.start) / 60000)} min</small>
                            {meeting.title}
                            {!meeting.prep && !meeting.prepData && <span className="dd-pill">Needs prep</span>}
                          </button>
                        )) : <>
                          <p>No upcoming meetings.</p>
                          {s.sources.includes('google-calendar') ? <Run job="calendar" /> : <button className="dia-link" onClick={settings}>Connect Calendar <ArrowRight size={14} /></button>}
                        </>}
                      </section>
                      <FocusTimer />
                      <section className="dd-usage">
                        <div className="dia-line"><h3><Timer size={17} /> Model usage</h3>
                          <button className="ib" aria-label="Model allowance settings" onClick={settings}><Settings2 size={15} /></button>
                        </div>
                        <div className="dd-meta"><strong>{state.today.toLocaleString()}</strong><small>tokens today · {state.week.toLocaleString()} in 7 days</small></div>
                        {s.allowance > 0 && <><progress aria-label="Daily token allowance used" value={Math.min(state.today, s.allowance)} max={s.allowance} />
                          <small>{s.allowance.toLocaleString()} daily allowance{s.allowance <= state.today ? ' · Reached' : ''}</small></>}
                      </section>
                    </div>
                  </div>
                </>
              )}
              {tab === 'Work' && <Work key={sectionKey} items={state.items} morning={s.morning}
                refresh={<Run job="pending" title="Refresh work" />} target={location.id} initialFilter={location.filter} />}
              {tab === 'Meetings' && <Meetings key={sectionKey} state={state} now={now} target={location.id} initialFilter={location.filter} />}
              {tab === 'Plans' && <Plans key={sectionKey} state={state} now={now} target={location.id}
                editToday={location.filter === 'edit'} running={!!active} onReport={setArchive} />}
              {tab === 'Digest' && <Digest key={sectionKey} state={state} target={location.id} initialFilter={location.filter} />}
            </>
        </div>
      </div>
      <aside className={'dia-rail ' + (expanded ? 'expanded' : '')} aria-label="Dia tools">
        <button aria-expanded={expanded} aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'} title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
          onClick={() => { localStorage.setItem('dia.sidebar', expanded ? 'closed' : 'open'); expand(!expanded) }}>
          {expanded ? <PanelRightClose /> : <PanelRightOpen />}{expanded && 'Collapse'}
        </button>
        <button title="History" aria-label="History" aria-haspopup="dialog" onClick={() => setArchive('')}><History />{expanded && 'History'}</button>
        <button title="Dia Daily settings" aria-label="Dia Daily settings" onClick={settings}><Settings2 />{expanded && 'Settings'}</button>
        {expanded && runs.length > 0 && <div className="dia-recent"><small>Recent reports</small>
          {runs.slice(0, 5).map((run) => <button key={run.id} onClick={() => setArchive(run.id)}>{jobs[run.job]}<small>{time(run.at)}</small></button>)}
        </div>}
      </aside>
      {archive !== null && <ReportHistory key={archive} runs={runs} selected={archive} close={() => setArchive(null)} renderReport={(run) => report(run, true)} />}
      {searching && <DailySearch state={state} close={() => setSearching(false)} navigate={navigate} history={setArchive} />}
    </div>
  )
}
