import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  Circle,
  Plus,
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
  Square
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { DiaSky } from './DiaSky'
import { api, openSession, safe, set, toast, useStore } from './store'
import {
  dateKey,
  jobs,
  sources,
  levels,
  period,
  type DiaState,
  type DiaSettings,
  type DiaPlan,
  type Job,
  type Level,
  type Meeting,
  type Ref,
  type RunData,
  type DiaRun
} from '../../shared/dia'
import { Desktop, DiaTaskList, useRunningTasks } from './Desktop'
import './dia.css'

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
const time = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
function link(url: string) {
  if (url.startsWith('relay:')) void openSession(url.slice(6))
  else if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener')
}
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
      change((old) => ({ ...old, ...Object.fromEntries((rows || []).map((x) => [x.id, x.claude.state])) }))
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
      <p>Reports use Thunder chat titles, activity and reminders. Enable other sources to share their results with the writing model.</p>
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
          <small>{status[x] || 'Checking…'}</small>
          {status[x] && status[x] !== 'connected' && (
            <button
              className="btn"
              onClick={async () => {
                if (x === 'github') await safe(api.call('githubLogin'))
                else await safe(api.call('connectAction', x))
                check(true)
              }}
            >
              Connect
            </button>
          )}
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
function Tasks({ state }: { state: State }) {
  const [task, edit] = useState('')
  const [status, filter] = useState('open')
  const items = state.items.filter((i) => i.status === status)
  return (
    <section className="dia-tasks">
      <div className="dia-line">
        <h3>
          <ListChecks size={17} /> Pending work
        </h3>
        <Run job="pending" title="Refresh work" />
      </div>
      <div className="dia-flex">
        <div className="seg">
          {['open', 'snoozed', 'done'].map((x) => (
            <button key={x} className={status === x ? 'on' : ''} onClick={() => filter(x)}>
              {x[0].toUpperCase() + x.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <form
        className="dia-add"
        onSubmit={async (e) => {
          e.preventDefault()
          if (task.trim() && (await safe(api.call('diaAddTask', task.trim())))) {
            edit('')
            filter('open')
          }
        }}
      >
        <Plus size={16} />
        <input placeholder="Add a task" value={task} maxLength={500} onChange={(e) => edit(e.target.value)} />
        {task.trim() && <button className="btn">Add</button>}
      </form>
      {!items.length && <p>No {status} items.</p>}
      {[...new Set(items.map((i) => i.source))].map((src) => (
        <div key={src} className="dia-group">
          <h4>
            {names[src] || src} <span>{items.filter((i) => i.source === src).length}</span>
          </h4>
          {items
            .filter((i) => i.source === src)
            .sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) || (a.due || Infinity) - (b.due || Infinity))
            .map((i) => (
              <div className="dia-line dia-task" key={i.id}>
                <button
                  className="ib"
                  aria-label={status === 'open' ? 'Mark done' : 'Reopen'}
                  title={status === 'open' ? 'Mark done' : 'Reopen'}
                  onClick={() => safe(api.call('diaTask', i.id, status === 'open' ? 'done' : 'open'))}
                >
                  {status === 'open' ? <Circle size={17} /> : <Check size={17} />}
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {i.urgent && <b className="dia-hot">Urgent · </b>}
                  {i.title}
                  {(i.due || i.until) && (
                    <small className={i.due && i.due < Date.now() ? 'dia-hot' : ''}>
                      {i.due ? (i.due < Date.now() ? 'Overdue · ' : 'Due ') + time(i.due) : ''}
                      {i.until ? 'Back ' + time(i.until) : ''}
                    </small>
                  )}
                </div>
                {status === 'open' && (
                  <>
                    <button
                      className="ib"
                      title="Snooze one hour"
                      aria-label="Snooze one hour"
                      onClick={() => safe(api.call('diaTask', i.id, 'snoozed', Date.now() + 3600000))}
                    >
                      <Clock3 size={15} /> 1h
                    </button>
                    <button
                      className="ib"
                      title="Snooze until tomorrow morning"
                      aria-label="Snooze until tomorrow"
                      onClick={() => safe(api.call('diaTask', i.id, 'snoozed', +nextAt(state.settings.morning)))}
                    >
                      <Sunrise size={15} />
                    </button>
                  </>
                )}
                {i.url && (
                  <button className="ib" title="Open source" aria-label="Open source" onClick={() => link(i.url)}>
                    <ArrowUpRight size={16} />
                  </button>
                )}
              </div>
            ))}
        </div>
      ))}
    </section>
  )
}
function PlanEditor({ level, plan, state }: { level: Level; plan?: DiaPlan; state: State }) {
  const [goals, edit] = useState(plan?.goals || ''),
    [cascade, ask] = useState(false)
  useEffect(() => edit(plan?.goals || ''), [plan?.goals])
  const parent = state.plans.find((p) => p.id === plan?.parent)
  const lower = levels.slice(levels.indexOf(level) + 1)
  return (
    <section>
      <div className="dia-line">
        <h3>
          {jobs[level]} · {plan?.period || period(level, new Date())}
        </h3>
        <small>{plan?.accepted ? 'Accepted' : 'Draft'}</small>
        <Run job={level} title="Draft now" />
      </div>
      {parent && (
        <details>
          <summary>Supports {parent.period}</summary>
          <div className="dia-text">{parent.goals}</div>
        </details>
      )}
      <textarea aria-label={jobs[level]} placeholder="One goal per line" rows={4} value={goals} onChange={(e) => edit(e.target.value)} />
      <div className="dia-flex">
        {[false, true].map((accepted) => (
          <button
            key={String(accepted)}
            disabled={!goals.trim()}
            className={accepted ? 'btn pr' : 'btn'}
            onClick={async () => {
              await safe(api.call('diaPlan', level, goals, accepted, plan?.id))
              if (lower.length && goals !== plan?.goals) ask(true)
            }}
          >
            {accepted ? 'Accept plan' : 'Save draft'}
          </button>
        ))}
        {plan && (
          <button className="btn gh" onClick={() => safe(api.call('diaDeletePlan', plan.id))}>
            Delete
          </button>
        )}
      </div>
      {cascade && (
        <div className="dia-flex">
          Draft updates for lower levels? Accepted plans stay intact.
          <button
            className="btn"
            onClick={async () => {
              ask(false)
              for (const next of lower) await safe(api.call('diaRun', next))
            }}
          >
            Draft updates
          </button>
          <button className="btn" onClick={() => ask(false)}>
            Keep as is
          </button>
        </div>
      )}
    </section>
  )
}
function MeetingCard({ m, state }: { m: Meeting; state: State }) {
  const [apps, load] = useState<{ pid: string; name: string }[]>([]),
    [pid, choose] = useState(''),
    [text, show] = useState('')
  const now = Date.now(),
    live = m.start <= now && m.end > now,
    past = m.end <= now
  const listening = state.recording && state.recording !== 'voice'
  return (
    <section id={'dia-' + m.id} className={'dia-meeting' + (live ? ' live' : past ? ' past' : '')}>
      <div className="dia-line">
        <div>
          <small>
            {clock(m.start)} – {clock(m.end)} · {live ? 'Now' : past ? 'Ended' : until(m.start)}
          </small>
          <h3>{m.title}</h3>
        </div>
        {m.url && (
          <button className="ib" title="Open invite" aria-label="Open invite" onClick={() => link(m.url)}>
            <ArrowUpRight size={16} />
          </button>
        )}
      </div>
      {m.detail && <p className="dia-muted">{m.detail}</p>}
      <div className="dia-stages">
        <div className="dia-stage">
          <div className="dia-line">
            <h4>Prep</h4>
            <Run job="prep" id={m.id} title={m.prep ? 'Redo prep' : 'Prepare'} />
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
          ) : !apps.length ? (
            <button className="btn" onClick={async () => load((await safe(api.call('diaApps'))) || [])}>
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
          {text && <div className="dia-text dia-transcript">{text}</div>}
          <textarea
            key={m.id}
            aria-label="Meeting notes"
            defaultValue={m.notes}
            placeholder="Your notes"
            onBlur={(e) => safe(api.call('diaNotes', m.id, e.target.value))}
          />
        </div>
        <div className="dia-stage">
          <div className="dia-line">
            <h4>Recap</h4>
            <Run job="after" id={m.id} title={m.recap ? 'Redo recap' : 'Recap'} />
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
function Digest({ state }: { state: State }) {
  const [saved, filter] = useState(false),
    [query, search] = useState(''),
    [source, choose] = useState('')
  const channels = [...new Set(state.digest.map((x) => x.source))]
  const stories = state.digest.filter(
    (x) =>
      !x.topics.some((t) => state.settings.topics[t] < 0) &&
      !state.settings.muted.some((w) =>
        (x.source + ' ' + x.url + ' ' + x.title + ' ' + x.detail).toLowerCase().includes(w.toLowerCase())
      ) &&
      (!source || x.source === source) &&
      (!saved || x.saved) &&
      (x.source + ' ' + x.title).toLowerCase().includes(query.toLowerCase())
  )
  return (
    <>
      {!state.digest.length ? (
        <Interests s={state.settings} />
      ) : (
        <details className="dia-interests-bar">
          <summary>
            <span>Following</span>
            {Object.entries(state.settings.topics)
              .filter(([, w]) => w > 0)
              .map(([t, w]) => (
                <span key={t} className="dia-chip">
                  {t}
                  {w > 1 ? ' +' : ''}
                </span>
              ))}
            <span className="dia-link">Edit</span>
          </summary>
          <Interests s={state.settings} />
        </details>
      )}
      {!state.digest.length ? (
        <div className="dia-channels">
          {[
            ['News', 'Hacker News and RSS'],
            ['Research', 'arXiv and Hugging Face'],
            ['Video', 'YouTube channels']
          ].map(([name, detail], i) => {
            const Icon = [Newspaper, BookOpen, Monitor][i]
            return (
              <button key={name} onClick={() => settings()}>
                <Icon size={20} />
                <strong>{name}</strong>
                <small>{detail}</small>
              </button>
            )
          })}
        </div>
      ) : (
        <section className="dia-stories">
          <div className="dia-line">
            <label>
              <Search size={15} />
              <input placeholder="Find stories" value={query} onChange={(e) => search(e.target.value)} />
            </label>
            <select aria-label="Filter by source" value={source} onChange={(e) => choose(e.target.value)}>
              <option value="">All sources</option>
              {channels.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <button className={'ib ' + (saved ? 'on' : '')} onClick={() => filter(!saved)}>
              <Bookmark size={15} /> Saved
            </button>
          </div>
          {!stories.length && (
            <p>{state.digest.length ? 'No matching stories.' : 'Run a digest for news, research and videos matched to your topics.'}</p>
          )}
          {stories.map((x, i) => {
            const feedback = (vote: number, save = !!x.saved) => safe(api.call('diaFeedback', x.id, vote, save))
            return (
              <article key={x.id}>
                <span className="dia-index">{String(i + 1).padStart(2, '0')}</span>
                <div>
                  <small>
                    {x.source} · {time(x.at)}
                  </small>
                  <h3>
                    <button className="dia-link" onClick={() => link(x.url)}>
                      {x.title} ↗
                    </button>
                  </h3>
                  {x.detail && <p className="dia-muted dia-clamp">{x.detail}</p>}
                  {x.why && <small className="dia-why">Why: {x.why.replace(/^ · /, '')}</small>}
                  <div className="dia-flex">
                    {[1, -1].map((v) => (
                      <button
                        className={'ib ' + (x.vote === v ? 'on' : '')}
                        key={v}
                        aria-label={v === 1 ? 'More like this' : 'Less like this'}
                        onClick={() => feedback(x.vote === v ? 0 : v)}
                      >
                        {v === 1 ? <ThumbsUp size={15} /> : <ThumbsDown size={15} />}
                      </button>
                    ))}
                    <button aria-label="Bookmark" className={'ib ' + (x.saved ? 'on' : '')} onClick={() => feedback(x.vote, !x.saved)}>
                      <Bookmark size={15} />
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </section>
      )}
    </>
  )
}
const mottos = [
  'Small steps, done today, beat big plans for tomorrow.',
  'Do the hard thing first; the rest of the day gets lighter.',
  'Clear the one thing that unblocks everyone else.',
  'Finish before you start something new.',
  'Progress over perfect. Ship it, then make it better.',
  'Protect your focus; it is where the real work happens.',
  'One clear priority is worth ten open tabs.',
  'Write it down, then let it go.',
  'Momentum is built in the first hour.',
  'Say no to the good so you can say yes to the great.'
]
const readings = [
  'Read one idea deeply rather than ten in passing.',
  'Curiosity compounds. Ten minutes a day adds up.',
  'Learn something today you can use tomorrow.',
  'The best way to understand a paper is to try it.',
  'Stay curious, stay sceptical.'
]
const slot = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / (4 * 3600000))
function motto(ai: boolean, at = slot()) {
  const list = ai ? readings : mottos
  return list[at % list.length]
}
function useSlot() {
  const [at, setAt] = useState(slot)
  useEffect(() => {
    const t = setInterval(() => setAt(slot()), 60000)
    return () => clearInterval(t)
  }, [])
  return at
}
function Typed({ text }: { text: string }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setN(text.length)
      return
    }
    setN(0)
    let i = 0
    const start = setTimeout(function step() {
      i++
      setN(i)
      if (i < text.length) timer = setTimeout(step, 38 + Math.random() * 40)
    }, 400)
    let timer = start
    return () => clearTimeout(timer)
  }, [text])
  const done = n >= text.length
  return (
    <span className="dia-quote">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">{text.slice(0, n)}</span>
      <span className={'dia-caret' + (done ? ' done' : '')} aria-hidden="true" />
    </span>
  )
}
const isNight = () => new Date().getHours() >= 18 || new Date().getHours() < 5
function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
export function DiaPage({ daily }: { daily: boolean }) {
  const state = useDia(),
    target = useStore((s) => s.diaTarget)
  const quoteSlot = useSlot()
  const dark = isNight()
  const [tab, select] = useState('Today')
  const ai = tab === 'Digest'
  const [expanded, expand] = useState(() => localStorage.getItem('dia.sidebar') === 'open')
  const runningTasks = useRunningTasks()
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, focus] = useState<string | null>(null)
  function history(id = '') {
    focus(id)
    dialog.current?.showModal()
    if (!id) dialog.current?.scrollTo(0, 0)
  }
  useEffect(() => {
    if (!target || !state) return
    if (target.job === 'digest') select('Digest')
    else if (state.runs.some((r) => r.id === target.id)) history(target.id)
    else if (['prep', 'after'].includes(target.job)) select('Meetings')
    set({ diaTarget: undefined })
  }, [target, state])
  useEffect(() => {
    if (selected) document.getElementById('history-' + selected)?.scrollIntoView({ block: 'center' })
  }, [selected])
  if (!state) return null
  const s = state.settings,
    active = state.runs.find((r) => r.status === 'running'),
    runs = state.runs
  const tabs = ['Today', 'Work', 'Meetings', 'Plans', 'Digest']
  const today = state.plans.find((p) => p.level === 'day' && p.period === period('day', new Date()))
  const weekPlan = state.plans.find((p) => p.level === 'week' && p.period === period('week', new Date()))
  const lastDaily = runs.find((r) => r.job === 'daily' && r.status === 'done')
  const lastWeekly = runs.find((r) => r.job === 'weekly' && r.status === 'done')
  const brief = runs.find((r) => r.job === 'morning' && dateKey(new Date(r.at)) === dateKey(new Date()))
  const upcoming = state.meetings.filter((m) => m.end > Date.now()).sort((a, b) => a.start - b.start)
  const open = state.items.filter((i) => i.status === 'open').length
  const isFront = tab === 'Today' || ai
  const icons = [Sun, ListChecks, CalendarDays, Target, Newspaper]
  const auto = ai ? s.ai : s.enabled
  const current = runs.find((r) => (r.job === 'digest') === ai)
  function report(r: State['runs'][number], archived = false): ReactNode {
    return (
      <section className="dia-report" key={r.id} id={(archived ? 'history-' : 'dia-') + r.id}>
        <div className="dia-line">
          <h3>
            <Sunrise size={18} />
            {jobs[r.job]}
          </h3>
          <small>
            {r.late ? 'Late · ' : ''}
            {time(r.at)} · {r.tokens.toLocaleString()} tokens{' '}
          </small>
        </div>
        {r.status !== 'done' && <b className="dia-hot">{r.status}</b>}
        <Body r={r} hideTop={!archived && r.job === 'morning' && tab === 'Today'} />
        <Skipped list={r.skipped} />
        {!!r.links.length && (
          <details>
            <summary>Sources ({r.links.length})</summary>
            {r.links.map((x, i) => (
              <div key={i}>
                <button className="dia-link" onClick={() => link(x.url)}>
                  {x.source} · {x.title} ↗
                </button>
              </div>
            ))}
          </details>
        )}
      </section>
    )
  }
  return (
    <div className="dia-workspace">
      <div className={'dia scroll ' + (daily ? (ai ? 'edition' : 'daily') : 'assistant')}>
        <header className="drag">
          <b>{daily ? 'Dia Daily' : 'Dia'}</b>
          {!daily && (
            <button className="ib nodrag" onClick={() => api.call('diaPanel')}>
              <Monitor size={15} /> Floating bar <kbd>⌘⇧J</kbd>
            </button>
          )}
        </header>
        <div className="dia-body">
          {!daily ? (
            <Desktop />
          ) : (
            <>
              <div className="dia-tabs">
                {tabs.map((x, i) => {
                  const Icon = icons[i]
                  return (
                    <button
                      key={x}
                      className={tab === x ? 'on' : ''}
                      onClick={() => {
                        select(x)
                        focus(null)
                      }}
                    >
                      <Icon size={15} />
                      {x}
                      {x === 'Work' && open > 0 && <small>{open}</small>}
                    </button>
                  )
                })}
              </div>
              {isFront ? (
                <div className={'dia-hero dia-hero-slim' + (ai || dark ? ' night' : '')}>
                  <DiaSky night={ai || dark} />
                  <div>
                    <span>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                    <h1>{ai ? 'Your reading list' : greeting()}</h1>
                    {ai && (
                      <small>
                        {state.digest.length ? state.digest.length + ' stories saved for you' : 'News, papers and videos on your topics'}
                        {s.ai ? ' · next digest ' + when(nextAt(s.digest)) : ''}
                      </small>
                    )}
                    {!ai && (
                      <small>
                        {upcoming[0]
                          ? (upcoming[0].start <= Date.now() ? 'Now: ' : 'Next: ') +
                            upcoming[0].title +
                            ' · ' +
                            (upcoming[0].start <= Date.now() ? 'until ' + clock(upcoming[0].end) : until(upcoming[0].start))
                          : open
                            ? open + ' open item' + (open === 1 ? '' : 's')
                            : 'No meetings ahead today'}
                      </small>
                    )}
                  </div>
                  <div className="dia-flex">
                    {active ? (
                      <button
                        className="dia-icon"
                        title={'Stop ' + jobs[active.job]}
                        aria-label={'Stop ' + jobs[active.job]}
                        onClick={() => api.call('diaStop')}
                      >
                        <Square size={14} />
                      </button>
                    ) : (
                      <button
                        className="dia-icon on"
                        title={ai ? 'Run digest' : brief ? 'Refresh brief' : 'Run morning brief'}
                        aria-label={ai ? 'Run digest' : brief ? 'Refresh brief' : 'Run morning brief'}
                        onClick={async () => {
                          const r = await safe(api.call('diaRun', ai ? 'digest' : 'morning'))
                          if (r) toast(r.status === 'failed' ? r.text : jobs[ai ? 'digest' : 'morning'] + ' ready')
                        }}
                      >
                        <Play size={15} />
                      </button>
                    )}
                    <button
                      className="dia-icon"
                      title={
                        auto
                          ? ai
                            ? 'Digest daily at ' + s.digest
                            : (s.weekends ? 'Daily' : 'Weekdays') + ' at ' + s.morning
                          : 'Set schedule'
                      }
                      aria-label="Set schedule"
                      onClick={() => settings()}
                    >
                      <Clock3 size={15} />
                    </button>
                    <Typed text={motto(ai, quoteSlot)} />
                  </div>
                </div>
              ) : (
                <div className="dia-line">
                  <h1>{tab}</h1>
                  {active && (
                    <button className="btn dn" onClick={() => api.call('diaStop')}>
                      Stop {jobs[active.job]}
                    </button>
                  )}
                </div>
              )}
              {current?.status === 'failed' && (
                <button className="dia-banner dia-line" onClick={() => history(current.id)}>
                  {jobs[current.job]} · {current.text.slice(0, 150)}
                  <ChevronRight size={15} />
                </button>
              )}
              {state.recording && (
                <div className="dia-line dia-hot">
                  <Radio size={15} /> Listening · {state.recording === 'voice' ? 'Voice' : 'Meeting'}
                  <button className="btn dn" onClick={() => api.call('diaStopAudio')}>
                    Stop listening
                  </button>
                </div>
              )}
              {tab === 'Today' && (
                <div className="dia-columns">
                  <div>
                    {brief ? (
                      report(brief)
                    ) : (
                      <section className="dia-welcome">
                        <h3>
                          <Sunrise size={18} /> Morning brief
                        </h3>
                        <p>Get a short list of priorities, upcoming meetings and replies that need your attention.</p>
                        <button className="dia-link" onClick={() => settings()}>
                          Choose sources <ArrowRight size={14} />
                        </button>
                      </section>
                    )}
                    <Tasks state={state} />
                  </div>
                  <div>
                    <section className="dia-priorities">
                      <div className="dia-line">
                        <h3>
                          <Target size={17} /> Today’s priorities
                        </h3>
                        <button className="ib" aria-label="Edit priorities" onClick={() => select('Plans')}>
                          <ChevronRight size={16} />
                        </button>
                      </div>
                      {brief?.data?.top?.length ? (
                        brief.data.top.map((t, i) => (
                          <div className="dia-goal" key={i}>
                            <span>{i + 1}</span>
                            <div>
                              {t.url ? (
                                <button className="dia-link" onClick={() => link(t.url!)}>
                                  {t.title}
                                </button>
                              ) : (
                                t.title
                              )}
                              {t.why && <small>{t.why}</small>}
                              {t.goal && (
                                <small className="dia-goal-tag">
                                  <Target size={12} /> {t.goal}
                                </small>
                              )}
                            </div>
                          </div>
                        ))
                      ) : today ? (
                        today.goals
                          .split('\n')
                          .filter(Boolean)
                          .map((goal, i) => (
                            <div className="dia-goal" key={i}>
                              <span>{i + 1}</span>
                              <div>
                                {goal}
                                {weekPlan && i === 0 && (
                                  <small className="dia-goal-tag">
                                    <Target size={12} /> Week: {weekPlan.goals.split('\n')[0]}
                                  </small>
                                )}
                              </div>
                            </div>
                          ))
                      ) : (
                        <>
                          <p>Pick your top three or let the morning brief suggest them.</p>
                          <button className="dia-link" onClick={() => select('Plans')}>
                            Plan the day <ArrowRight size={14} />
                          </button>
                        </>
                      )}
                    </section>
                    <section>
                      <div className="dia-line">
                        <h3>
                          <CalendarDays size={17} /> Up next
                        </h3>
                        <button className="ib" aria-label="All meetings" onClick={() => select('Meetings')}>
                          <ChevronRight size={16} />
                        </button>
                      </div>
                      {upcoming.length ? (
                        upcoming.slice(0, 3).map((m) => (
                          <button
                            key={m.id}
                            className="dia-event"
                            onClick={() => {
                              focus(m.id)
                              select('Meetings')
                            }}
                          >
                            <small>
                              {time(m.start)} · {Math.round((m.end - m.start) / 60000)} min
                            </small>
                            {m.title}
                          </button>
                        ))
                      ) : s.sources.includes('google-calendar') ? (
                        <>
                          <p>No upcoming meetings found.</p>
                          <Run job="calendar" />
                        </>
                      ) : (
                        <>
                          <p>See your next meeting and prepare before it starts.</p>
                          <button onClick={() => settings()} className="dia-link">
                            Connect Calendar <ArrowRight size={14} />
                          </button>
                        </>
                      )}
                    </section>
                    <section className="dia-summaries">
                      <h3>
                        <BookOpen size={17} /> Summaries
                      </h3>
                      {(
                        [
                          ['daily', lastDaily, nextAt(s.summary, (d) => d.getDay() !== s.weekly)],
                          ['weekly', lastWeekly, nextAt(s.summary, (d) => d.getDay() === s.weekly)]
                        ] as const
                      ).map(([job, last, next]) => (
                        <details key={job} className="dia-summary">
                          <summary>
                            <b>{jobs[job]}</b>
                            <small>
                              {last ? time(last.at) : 'Not run yet'} · next {s.enabled ? when(next) : 'when scheduled'}
                            </small>
                          </summary>
                          {last ? <Body r={last} /> : <p className="dia-muted">Nothing yet.</p>}
                          <Run job={job} title={'Run ' + jobs[job].toLowerCase() + ' now'} />
                        </details>
                      ))}
                    </section>
                  </div>
                </div>
              )}
              {tab === 'Work' && <Tasks state={state} />}
              {tab === 'Meetings' && (
                <>
                  <div className="dia-line">
                    <h3>
                      <CalendarDays size={17} /> Calendar
                    </h3>
                    <Run job="calendar" />
                  </div>
                  {!s.sources.includes('google-calendar') && (
                    <button className="btn" onClick={() => settings()}>
                      Set up Google Calendar
                    </button>
                  )}
                  {!state.meetings.length && <p>No meetings with other attendees yet.</p>}
                  {[...state.meetings]
                    .sort((a, b) => {
                      const now = Date.now()
                      return a.end < now && b.end < now ? b.end - a.end : a.end < now ? 1 : b.end < now ? -1 : a.start - b.start
                    })
                    .map((m) => (
                      <MeetingCard key={m.id} m={m} state={state} />
                    ))}
                </>
              )}
              {tab === 'Plans' && (
                <>
                  <div className="dia-plan-grid">
                    {levels.map((level) => {
                      const plan = state.plans.find((p) => p.level === level && p.period === period(level, new Date()))
                      return <PlanEditor key={level} level={level} plan={plan} state={state} />
                    })}
                  </div>
                  {state.plans
                    .filter((p) => p.period !== period(p.level, new Date()))
                    .map((p) => (
                      <details key={p.id}>
                        <summary>
                          {jobs[p.level]} · {p.period}
                        </summary>
                        <PlanEditor plan={p} state={state} level={p.level} />
                      </details>
                    ))}
                </>
              )}
              {tab === 'Digest' && <Digest state={state} />}
            </>
          )}
        </div>
      </div>
      <aside className={'dia-rail ' + (expanded ? 'expanded' : '')} aria-label="Dia tools">
        <button
          aria-expanded={expanded}
          aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
          title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
          onClick={() => {
            localStorage.setItem('dia.sidebar', expanded ? 'closed' : 'open')
            expand(!expanded)
          }}
        >
          {expanded ? <PanelRightClose /> : <PanelRightOpen />}
          {expanded && 'Collapse'}
        </button>
        <button title="History" aria-label="History" aria-haspopup="dialog" onClick={() => history()}>
          <History />
          {expanded && 'History'}
        </button>
        {!daily && (
          <button title="Tasks" aria-label="Tasks" className="dia-rail-tasks" onClick={() => { localStorage.setItem('dia.sidebar', 'open'); expand(true) }}>
            <ListChecks />
            {runningTasks > 0 && <span className="dia-rail-badge">{runningTasks}</span>}
            {expanded && 'Tasks'}
          </button>
        )}
        {!daily && expanded && <DiaTaskList compact />}
        {daily && (
          <button title="Dia Daily settings" aria-label="Dia Daily settings" onClick={settings}>
            <Settings2 />
            {expanded && 'Settings'}
          </button>
        )}
        {expanded && runs.length > 0 && (
          <div className="dia-recent">
            <small>Recent reports</small>
            {runs.slice(0, 5).map((r) => (
              <button key={r.id} onClick={() => history(r.id)}>
                {jobs[r.job]}
                <small>{time(r.at)}</small>
              </button>
            ))}
          </div>
        )}
      </aside>
      <dialog
        className="dia dia-archive"
        aria-label="History"
        ref={dialog}
        onClose={() => focus(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close()
        }}
      >
        <div>
          <div className="dia-archive-title">
            <h2>History</h2>
            <button className="ib" aria-label="Close history" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          {selected !== null && (
            <div className="dia-body">{runs.length ? runs.map((r) => report(r, true)) : <p>Completed reports will appear here.</p>}</div>
          )}
        </div>
      </dialog>
    </div>
  )
}
