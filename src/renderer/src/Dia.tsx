import { useState, useEffect, type ReactNode } from 'react'
import { DiaSky } from './DiaSky'
import {
  Circle,
  Plus,
  CalendarDays,
  BookOpen,
  Newspaper,
  Monitor,
  History,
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
  RefreshCw
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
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
  type Meeting
} from '../../shared/dia'
import { Desktop } from './Desktop'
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
const settings = (ai = false) => set({ settingsOpen: true, settingsTab: ai ? 'dia-ai' : 'dia' })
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
      <b>Dia and Dia AI</b>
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
export function DiaSettingsPage({ ai = false }: { ai?: boolean }) {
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
        ) : Array.isArray(v) || key === 'notes' ? (
          <textarea
            key={String(v)}
            defaultValue={Array.isArray(v) ? v.join('\n') : String(v)}
            rows={3}
            onBlur={(e) =>
              update(
                key === 'notes'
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
      <h2>{ai ? 'Dia AI' : 'Dia'}</h2>
      {ai ? (
        <>
          <section>
            {field('ai', 'Daily digest')}
            {field('digest', 'Delivery time', 'time')}
            {field('count', 'Stories per day', 'number')}
            {field('videoSearch', 'Search YouTube with Claude for each active topic')}
          </section>
          <Interests s={s} />
          <section>
            <h3>Feeds and filters</h3>
            <p>One entry per line. Slack, Notion and Linear use your Dia source choices.</p>
            {field('categories', 'arXiv categories')}
            {field('feeds', 'HTTPS news feeds')}
            {field('channels', 'YouTube channel IDs')}
            {field('muted', 'Muted words and sources')}
          </section>
        </>
      ) : (
        <>
          <section>
            {field('enabled', 'Run Dia in the background')}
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
            {field('quietStart', 'Quiet from', 'time')}
            {field('quietEnd', 'Until', 'time')}
            {field('model', 'Writing model', '', ['gpt-6-luna', 'haiku'])}
            {field('allowance', 'Daily token allowance', 'number')}
            <p>Manual runs bypass the daily allowance. A provider call in progress may exceed the budget.</p>
          </section>
        </>
      )}
      <section>
        <h3>Run now</h3>
        <div className="dia-flex">
          {(Object.keys(jobs) as Job[])
            .filter((j) => ai === (j === 'digest'))
            .map((j) =>
              ['prep', 'after'].includes(j) ? (
                <button className="btn" key={j} onClick={() => set({ settingsOpen: false, page: 'dia', diaTarget: { job: j, id: '' } })}>
                  {jobs[j]}
                </button>
              ) : (
                <Run key={j} job={j} />
              )
            )}
        </div>
      </section>
      {!ai && (
        <section>
          {confirm ? (
            <div className="dia-flex">
              Remove both pages’ data, settings and transcripts?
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
      )}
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
      {items.map((i) => (
        <div className="dia-line" key={i.id}>
          <button
            className="ib"
            aria-label={status === 'open' ? 'Complete' : 'Reopen'}
            onClick={() => safe(api.call('diaTask', i.id, status === 'open' ? 'done' : 'open'))}
          >
            {status === 'open' ? <Circle size={17} /> : <Check size={17} />}
          </button>
          <div style={{ flex: 1 }}>
            {i.urgent && <b className="dia-hot">Urgent · </b>}
            {i.title}
            <br />
            <small>
              {i.source} {i.due && ' · Due ' + time(i.due)} {i.until && ' · Until ' + time(i.until)}
            </small>
          </div>
          {status === 'open' && (
            <button className="ib" title="Snooze one hour" onClick={() => safe(api.call('diaTask', i.id, 'snoozed'))}>
              <Clock3 size={15} /> 1h
            </button>
          )}
          {i.url && (
            <button className="ib" title="Open source" onClick={() => link(i.url)}>
              <ArrowUpRight size={16} />
            </button>
          )}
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
  return (
    <section id={'dia-' + m.id}>
      <small>
        {time(m.start)} – {time(m.end)}
      </small>
      <h3>{m.title}</h3>
      <p>{m.detail}</p>
      <textarea
        key={m.id}
        aria-label="Meeting notes"
        defaultValue={m.notes}
        placeholder="Notes and follow-ups"
        onBlur={(e) => safe(api.call('diaNotes', m.id, e.target.value))}
      />
      <div className="dia-flex">
        <Run job="prep" id={m.id} />
        <Run job="after" id={m.id} />
        <button className="btn gh" onClick={() => link(m.url)}>
          Invite ↗
        </button>
        {state.settings.transcribe &&
          !state.recording &&
          (!apps.length ? (
            <button className="btn" onClick={async () => load((await safe(api.call('diaApps'))) || [])}>
              Choose meeting app
            </button>
          ) : (
            <>
              <select value={pid} onChange={(e) => choose(e.target.value)}>
                <option value="">Select audio source</option>
                <option value="0">Microphone only</option>
                {apps.map((a) => (
                  <option key={a.pid} value={a.pid}>
                    {a.name}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={!pid} onClick={() => safe(api.call('diaListen', m.id, pid))}>
                Start transcript
              </button>
            </>
          ))}
        {m.transcript && (
          <button className="btn" onClick={async () => show((await safe(api.call('diaTranscript', m.id))) || 'No speech yet')}>
            Read transcript
          </button>
        )}
      </div>
      {text && <div className="dia-text">{text}</div>}
      {m.prep && <Report text={m.prep} />}
      {m.recap && <Report text={m.recap} />}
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
        <details>
          <summary>Edit interests</summary>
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
              <button key={name} onClick={() => settings(true)}>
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
                  <p>{x.why}</p>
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
export function DiaPage({ ai }: { ai: boolean }) {
  const state = useDia(),
    target = useStore((s) => s.diaTarget)
  const [tab, select] = useState(ai ? 'Digest' : 'Today')
  const [selected, focus] = useState('')
  useEffect(() => {
    if (!target || !state) return
    select(
      target.job === 'desktop'
        ? 'Desktop'
        : target.job === 'digest'
          ? 'Digest'
          : state?.runs.some((r) => r.id === target.id)
            ? 'History'
            : ['prep', 'after'].includes(target.job)
              ? 'Meetings'
              : 'History'
    )
    focus(target.id)
    set({ diaTarget: undefined })
  }, [target, state])
  useEffect(() => {
    if (selected) document.getElementById('dia-' + selected)?.scrollIntoView({ block: 'center' })
  }, [state, selected])
  if (!state) return null
  const s = state.settings,
    active = state.runs.find((r) => r.status === 'running'),
    runs = state.runs.filter((r) => (r.job === 'digest') === ai)
  const tabs = ai ? ['Digest', 'History'] : ['Today', 'Work', 'Meetings', 'Plans', 'Desktop', 'History']
  const today = state.plans.find((p) => p.level === 'day' && p.period === period('day', new Date()))
  const brief = runs.find((r) => r.job === 'morning' && dateKey(new Date(r.at)) === dateKey(new Date()))
  const upcoming = state.meetings.filter((m) => m.end > Date.now()).sort((a, b) => a.start - b.start)
  const open = state.items.filter((i) => i.status === 'open').length
  const isFront = tab === tabs[0]
  const icons = ai ? [Newspaper, History] : [Sun, ListChecks, CalendarDays, Target, Monitor, History]
  const auto = ai ? s.ai : s.enabled
  const current = runs[0]
  function report(r: State['runs'][number]): ReactNode {
    return (
      <section className="dia-report" key={r.id} id={'dia-' + r.id}>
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
        <Report text={r.text} />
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
    <div className={'dia scroll ' + (ai ? 'edition' : 'daily')}>
      <header className="drag">
        <b>{ai ? 'Dia AI' : 'Dia'}</b>
        <button className="ib nodrag" aria-label="Dia settings" onClick={() => settings(ai)}>
          <Settings2 size={16} /> Settings
        </button>
      </header>
      <div className="dia-body">
        <div className="dia-tabs">
          {tabs.map((x, i) => {
            const Icon = icons[i]
            return (
              <button
                key={x}
                className={tab === x ? 'on' : ''}
                onClick={() => {
                  select(x)
                  focus('')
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
          <div className="dia-hero">
            <DiaSky night={ai} />
            <div>
              <span>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
              <h1>{ai ? 'Your reading list' : 'Your day'}</h1>
              <div className="dia-flex">
                {active ? (
                  <button className="btn dn" onClick={() => api.call('diaStop')}>
                    Stop {jobs[active.job]}
                  </button>
                ) : (
                  <Run job={ai ? 'digest' : 'morning'} title={ai ? 'Run digest' : 'Run morning brief'} />
                )}
                <button className="dia-schedule" onClick={() => settings(ai)}>
                  <Clock3 size={14} />
                  {auto ? (ai ? 'Daily at ' + s.digest : (s.weekends ? 'Daily' : 'Weekdays') + ' at ' + s.morning) : 'Set schedule'}
                </button>
              </div>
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
        {current?.status === 'failed' && tab !== 'History' && (
          <button className="dia-banner dia-line" onClick={() => select('History')}>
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
                {today ? (
                  today.goals
                    .split('\n')
                    .filter(Boolean)
                    .map((goal, i) => (
                      <div className="dia-goal" key={i}>
                        <span>{i + 1}</span>
                        {goal}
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
              <section>
                <h3>
                  <BookOpen size={17} /> Summaries
                </h3>
                <div className="dia-flex">
                  <Run job="daily" />
                  <Run job="weekly" />
                </div>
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
        {tab === 'Desktop' && <Desktop />}
        {tab === 'Digest' && <Digest state={state} />}
        {tab === 'History' && (runs.length ? runs.map(report) : <p>Completed reports will appear here.</p>)}
      </div>
    </div>
  )
}
