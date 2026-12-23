import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api, safe, set, toast } from './store'
import { jobs, sources, type DiaSettings, type DiaSpend, type Job } from '../../shared/dia'
import { count, dollars, spendTip } from '../../shared/prices'
import { DiaHome } from './DiaHome'
import { DiaDay, useDia } from './DiaDay'
import './dia.css'

function save(patch: Partial<DiaSettings>) {
  return safe(api.call('diaConfigure', patch))
}
function Run({ job }: { job: Job }) {
  return (
    <button
      className="btn"
      onClick={async () => {
        const r = await safe(api.call('diaRun', job))
        if (r) toast(r.status === 'failed' ? r.text : jobs[job] + ' ready')
      }}
    >
      {jobs[job]}
    </button>
  )
}
export function DiaUsage() {
  const state = useDia()
  const show = (s: DiaSpend) => s.unknown ? (s.usd ? `${dollars({ ...s, unpriced: [] })}+` : 'No price') : dollars(s)
  const spend = state?.spend
  return spend ? (
    <div className="dia-line">
      <b>Dia and Dia Daily</b>
      <span title={`This week, ${spendTip(spend.week)}${spend.week.unknown ? ` ${count(spend.week.unknown)} more tokens are from before Thunder recorded prices.` : ''}`}>
        {show(spend.week)} this week · {show(spend.today)} today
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
        {field('note', 'Show the morning brief under Dia’s light')}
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
          {(Object.keys(jobs) as Job[]).filter((j) => !['prep', 'after', 'day'].includes(j)).map((j) => <Run key={j} job={j} />)}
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
export function DiaPage({ daily }: { daily: boolean }) {
  return daily ? <DiaDay /> : <DiaHome />
}
