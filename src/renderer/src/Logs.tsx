import { navigateGroup } from './navigation'
import { useEffect, useMemo, useState } from 'react'
import { I } from './icons'
import { SearchField } from './SearchField'
import { api, useStore } from './store'
import { EffortIcon, engineColor } from './Composer'
import type { Session } from '../../shared/types'

type Group = Awaited<ReturnType<typeof api.call<'logs'>>>[number]
type Entry = Group['entries'][number]

const ICON: Record<Entry['kind'], string> = { tool: 'terminal', edit: 'edit', approval: 'hand', connector: 'plug', status: 'refresh', error: 'x' }

function time(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function dur(ms: number | null): string {
  if (ms == null) return ''
  return ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} m ${Math.round((ms % 60000) / 1000)} s`
}

function tokens(g: Group): string {
  if (!g.usage) return ''
  const t = g.usage.inputTokens + g.usage.outputTokens + g.usage.cacheReadTokens + g.usage.cacheWriteTokens
  return t >= 1000 ? `${(t / 1000).toFixed(1)}k tokens` : `${t} tokens`
}

function statusColor(s: string): string {
  return s === 'done' ? 'var(--ok)' : s === 'failed' ? 'var(--bd)' : s === 'running' ? 'var(--ac)' : 'var(--tx3)'
}

function EntryRow({ e }: { e: Entry }) {
  const [open, setOpen] = useState(false)
  const tone = e.result === 'error' ? 'var(--bd)' : e.result === 'denied' ? 'var(--wn)' : e.result === 'waiting' ? 'var(--ac)' : 'var(--tx3)'
  const input = e.input && typeof e.input === 'object' ? JSON.stringify(e.input, null, 2) : ''
  return (
    <li className={`log-entry${open ? ' open' : ''}`}>
      <button type="button" className="log-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="log-time mono">{time(e.at)}</span>
        <I n={ICON[e.kind]} s={13} color={tone} />
        <span className="log-title">{e.title}</span>
        <span className="log-detail mono" title={e.detail}>{e.detail}</span>
        {e.result === 'error' && <span className="log-badge err">failed</span>}
        {e.result === 'denied' && <span className="log-badge warn">blocked</span>}
        {e.result === 'waiting' && <span className="log-badge acc">waiting</span>}
      </button>
      {open && (
        <div className="log-more">
          <dl>
            {e.decision && <><dt>Approval</dt><dd>{e.decision}</dd></>}
            {e.durationMs != null && <><dt>Took</dt><dd>{dur(e.durationMs)}</dd></>}
            <dt>At</dt><dd>{new Date(e.at).toLocaleString()}</dd>
          </dl>
          {e.detail && <pre className="log-pre">{e.detail}</pre>}
          {input && <><div className="log-label">Input</div><pre className="log-pre">{input}</pre></>}
          {e.resultText && <><div className="log-label">{e.kind === 'edit' ? 'Changes' : 'Result'}</div><pre className="log-pre">{e.resultText.slice(0, 6000)}</pre></>}
        </div>
      )}
    </li>
  )
}

function GroupCard({ g, expanded, filtered }: { g: Group; expanded: boolean; filtered: boolean }) {
  const [override, setOverride] = useState<boolean>()
  const open = override ?? expanded
  const meta = [g.model, tokens(g), dur(g.endedAt - g.startedAt)].filter(Boolean).join(' · ')
  const failures = filtered ? g.entries.filter((e) => e.result === 'error').length : g.counts.errors
  return (
    <section className="log-group">
      <button type="button" className="log-head" aria-expanded={open} onClick={() => setOverride(!open)}>
        <I n={open ? 'chev' : 'chevr'} s={13} />
        <span className={`dot${g.status === 'running' ? ' pulse' : ''}`} style={{ background: statusColor(g.status) }} title={g.status} />
        <span className="log-gtitle" title={g.title}>{g.title}</span>
        <span className="log-count">{filtered ? `${g.entries.length} ${g.entries.length === 1 ? 'match' : 'matches'}` : g.counts.actions}{failures > 0 && <span style={{ color: 'var(--bd)' }}> · {failures} failed</span>}</span>
      </button>
      <div className="log-meta">
        {g.engine && <span className="dot" style={{ background: engineColor(g.engine), width: 6, height: 6 }} />}
        <span>{meta}</span>{g.effort && <EffortIcon effort={g.effort} size={11} />}
        <span style={{ marginLeft: 'auto' }}>{time(g.startedAt)}</span>
      </div>
      {open && <ol className="log-list">{g.entries.map((e) => <EntryRow key={e.id} e={e} />)}</ol>}
    </section>
  )
}

export function LogsPanel({ session }: { session: Session }) {
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [filter, setFilter] = useState<'all' | 'errors' | 'approvals'>('all')
  const [search, setSearch] = useState('')
  const tick = useStore((s) => s.lanes)
  useEffect(() => {
    let current = true
    const timer = window.setTimeout(() => void api.call('logs', session.id).then((result) => {
      if (current) setGroups(result)
    }).catch(() => { if (current) setGroups((previous) => previous ?? []) }), groups ? 600 : 0)
    return () => { current = false; window.clearTimeout(timer) }
  }, [session.id, tick, session.status])
  const query = search.trim().toLowerCase()
  const filtered = filter !== 'all' || !!query
  const shown = useMemo(() => (groups ?? []).map((g) => {
    const taskMatches = g.title.toLowerCase().includes(query)
    const entries = g.entries.filter((e) => {
      const kindMatches = filter === 'all' || (filter === 'errors' ? e.result === 'error' || e.result === 'denied' : e.kind === 'approval' || !!e.decision)
      return kindMatches && (taskMatches || [e.title, e.detail, e.decision, e.resultText.slice(0, 6000)].some((value) => value?.toLowerCase().includes(query)))
    })
    return { ...g, entries }
  }).filter((g) => g.entries.length), [groups, filter, query])
  if (!groups) return <div className="empty">Loading…</div>
  const matches = shown.reduce((count, g) => count + g.entries.length, 0)
  return (
    <div className="logs">
      <div className="logs-bar">
        <SearchField label="Search logs" value={search} onChange={setSearch} />
        <div className="logs-filters">
          <div className="seg" role="radiogroup" onKeyDown={navigateGroup} aria-label="Show">
            {(['all', 'errors', 'approvals'] as const).map((f) => <button key={f} type="button" role="radio" aria-checked={filter === f} tabIndex={filter === f ? 0 : -1} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'errors' ? 'Problems' : 'Approvals'}</button>)}
          </div>
          <span className="logs-sum" role="status">{filtered ? `${matches} ${matches === 1 ? 'match' : 'matches'}` : `${groups.length} task${groups.length === 1 ? '' : 's'}`}</span>
        </div>
      </div>
      {shown.length === 0 ? <div className="empty" style={{ padding: '24px 4px' }}>{groups.length ? 'No actions match these filters.' : 'Actions show up here as tasks run.'}</div> : shown.map((g, i) => <GroupCard key={`${query ? 'search:' : ''}${g.id}`} g={g} expanded={i === 0 || !!query} filtered={filtered} />)}
    </div>
  )
}
