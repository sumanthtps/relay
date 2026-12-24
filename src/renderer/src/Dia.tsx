import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api, safe, set, toast, useAssistant } from './store'
import { jobs, sources, type DiaSettings, type DiaSpend, type Job } from '../../shared/dia'
import { count, dollars, spendTip } from '../../shared/prices'
import { I } from './icons'
import { DiaHome } from './DiaHome'
import { DiaDay, useDia } from './DiaDay'
import './dia.css'

function save(patch: Partial<DiaSettings>) {
  return safe(api.call('diaConfigure', patch))
}
// Making one can take minutes, so the button says it is at work, and then opens what it made.
function Run({ job }: { job: Job }) {
  const [at, setAt] = useState<'' | 'work' | 'ready'>('')
  const [id, setId] = useState('')
  if (at === 'ready') return <button type="button" className="btn pr" title={`Open ${jobs[job]}`} onClick={() => set({ settingsOpen: false, page: 'dia-ai', diaTarget: { job, id } })}><I n="check" s={14} />{jobs[job]}</button>
  return (
    <button
      type="button"
      className="btn"
      disabled={at === 'work'}
      aria-busy={at === 'work'}
      title={at === 'work' ? 'Dia is making it' : undefined}
      onClick={async () => {
        setAt('work')
        const r = await safe(api.call('diaRun', job))
        setId(r?.id ?? '')
        setAt(r && r.status !== 'failed' ? 'ready' : '')
        if (r) toast(r.status === 'failed' ? r.text : jobs[job] + ' ready')
      }}
    >
      {at === 'work' && <span className="pc-ic spin" />}{jobs[job]}
    </button>
  )
}
export function DiaUsage() {
  const assistant = useAssistant()
  const state = useDia()
  const show = (s: DiaSpend) => s.unknown ? (s.usd ? `${dollars({ ...s, unpriced: [] })}+` : 'No price') : dollars(s)
  const spend = state?.spend
  return spend ? (
    <div className="dia-line">
      <b>Dia and {assistant}</b>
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
// What goes into the assistant's day: the apps she reads, and the digest.
export function DiaSources({ s }: { s: DiaSettings }) {
  const list = (key: 'categories' | 'feeds' | 'channels' | 'muted', name: string, hint: string) => (
    <label className="dia-line" key={key}>
      <span>{name}<small> {hint}</small></span>
      <textarea key={s[key].join()} defaultValue={s[key].join('\n')} rows={2} onBlur={(e) => {
        const next = e.target.value.split(/[\n,]/).map((x) => x.trim()).filter(Boolean)
        if (next.join() !== s[key].join()) void save({ [key]: next })
      }} />
    </label>
  )
  return (
    <div className="dia settings-dia st-more">
      <Connections s={s} />
      <Interests s={s} />
      <section>
        <label className="dia-line"><span>Stories per day</span>
          <input key={s.count} type="number" min={1} max={50} defaultValue={s.count} onBlur={(e) => { const n = Math.max(1, Math.min(50, Math.round(+e.target.value) || s.count)); e.target.value = String(n); if (n !== s.count) void save({ count: n }) }} /></label>
        <label className="dia-line"><span>Search YouTube for each topic, with Claude</span><input type="checkbox" checked={s.videoSearch} onChange={(e) => save({ videoSearch: e.target.checked })} /></label>
        {list('categories', 'arXiv categories', 'One on each line.')}
        {list('feeds', 'News feeds', 'https addresses, one on each line.')}
        {list('channels', 'YouTube channel IDs', 'One on each line.')}
        {list('muted', 'Muted words and sources', 'One on each line.')}
      </section>
    </div>
  )
}
export function DiaRunNow() {
  return <>{(Object.keys(jobs) as Job[]).filter((j) => !['prep', 'after', 'day'].includes(j)).map((j) => <Run key={j} job={j} />)}</>
}
export function DiaPage({ daily }: { daily: boolean }) {
  return daily ? <DiaDay /> : <DiaHome />
}
