import { useEffect, useMemo, useRef, useState } from 'react'
import { artifactFilters, artifactProject, artifactType, suggested, type ArtifactFilter } from '../../shared/artifacts'
import type { ArtifactItem, EngineId } from '../../shared/types'
import { Dropdown } from './Dropdown'
import { EventRules } from './EventRules'
import { ScheduledTasks } from './Pages'
import { fileIcon, openFile, shortDir } from './files'
import { I } from './icons'
import { Markdown } from './md'
import { usePopover } from './popover'
import { api, newChat, openSession, safe, set, taxilaTabs, toast, useStore, type TaxilaTab } from './store'
import './taxila.css'

const tabs = Object.keys(taxilaTabs) as TaxilaTab[]
const labels = { Pages: 'Doc', Slides: 'Slides', Sheets: 'Sheet', Images: 'Image', Sites: 'Site', Video: 'Video', Audio: 'Audio', Code: 'Code', File: 'File' }
const time = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const sortOptions = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name A–Z' }
] as const
type LibrarySort = typeof sortOptions[number]['value']
type LibraryTab = Exclude<TaxilaTab, 'scheduled'>

function dayLabel(at: number, now: number) {
  const day = new Date(at)
  const today = new Date(now)
  if (day.toDateString() === today.toDateString()) return 'Today'
  today.setDate(today.getDate() - 1)
  if (day.toDateString() === today.toDateString()) return 'Yesterday'
  return day.toLocaleDateString('en-GB', { weekday: 'long', month: 'short', day: 'numeric', year: day.getFullYear() !== new Date(now).getFullYear() ? 'numeric' : undefined })
}

function when(at: number, now: number) {
  if (new Date(at).toDateString() !== new Date(now).toDateString()) return time.format(at)
  const min = Math.floor((now - at) / 60000)
  return min < 1 ? 'Just now' : min < 60 ? `${min}m ago` : `${Math.floor(min / 60)}h ago`
}

function Thumbnail({ file }: { file: ArtifactItem }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void api.call('artifactThumbnail', file.path).then((src) => { if (live) setUrl(src) }).catch(() => {})
    })
    observer.observe(ref.current!)
    return () => { live = false; observer.disconnect() }
  }, [file.path, file.at])
  return <span ref={ref} className="txl-thumb" aria-hidden="true">{url ? <img src={url} alt="" /> : fileIcon(file.path, false, 18)}</span>
}

function FileActions({ file, refresh, toggleDiff }: { file: ArtifactItem; refresh: () => void; toggleDiff: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const [up, setUp] = useState(false)
  return (
    <div className="txl-actions" ref={ref as React.RefObject<HTMLDivElement>}>
      <button className="ib" title="File actions" aria-label={`Actions for ${file.path.split('/').pop()}`} aria-expanded={open} onClick={(e) => { setUp(e.currentTarget.getBoundingClientRect().bottom > window.innerHeight - 190); setOpen(!open) }}><I n="dots" /></button>
      {open && <div className="pop" style={{ [up ? 'bottom' : 'top']: '100%', right: 0 }} onClick={() => setOpen(false)}>
        {file.diff && <button onClick={toggleDiff}><I n="edit" />Show changes</button>}
        {!file.native && <button onClick={() => void openSession(file.sessionId)}><I n="chevr" />Open chat</button>}
        <button onClick={() => void safe(api.call('reveal', file.path))}><I n="folder" />Reveal in Finder</button>
        <button onClick={() => void safe(api.call('copyText', file.path)).then((r) => { if (r !== null) toast('Path copied') })}><I n="copy" />Copy path</button>
        {file.imported && <button title="Keep the original file on disk" onClick={() => void safe(api.call('removeClaudeImport', file.path)).then((ok) => { if (ok) refresh() })}><I n="x" />Remove import</button>}
      </div>}
    </div>
  )
}

interface Entry {
  id: string
  title: string
  at: number
  engine: EngineId
  type: string
  project?: string
  file?: ArtifactItem
}

function Timeline({ entries, refresh, groupByDay }: { entries: Entry[]; refresh: () => void; groupByDay: boolean }) {
  const [now, setNow] = useState(Date.now)
  const [diff, setDiff] = useState<string | null>(null)
  const [limit, setLimit] = useState(80)
  useEffect(() => { setLimit(80) }, [entries])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  let previous = ''
  return <>
    {entries.slice(0, limit).map(({ id, title, type, engine, project, file, at }) => {
      const day = groupByDay ? dayLabel(at, now) : ''
      const first = day && day !== previous
      previous = day
      const meta = [type, when(at, now), project, engine === 'claude' ? 'Claude' : 'Codex'].filter(Boolean).join(' · ')
      return <div key={id}>
        {first && <h2 className="txl-day">{day}</h2>}
        <div className="txl-row">
          <button className="txl-open" title={file ? file.path + '\n' + file.sessionTitle : title} onClick={() => file ? openFile(file.path) : void openSession(id)}>
            <span>{title}</span>
            <small>{meta}</small>
          </button>
          {file && <FileActions file={file} refresh={refresh} toggleDiff={() => setDiff(diff === id ? null : id)} />}
          {file && type !== 'Code' && <Thumbnail file={file} />}
        </div>
        {file?.diff && diff === id && <Markdown text={'```diff\n' + file.diff.slice(0, 20000).replace(/```/g, '`\u200b``') + '\n```'} />}
      </div>
    })}
    {entries.length > limit && <button className="btn" onClick={() => setLimit(limit + 80)}>Show {Math.min(80, entries.length - limit)} more</button>}
  </>
}

export function TaxilaPage({ tab }: { tab: TaxilaTab }) {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const scanOutputs = useStore((s) => !!s.settings?.scanCodexOutputs)
  const [items, setItems] = useState<ArtifactItem[]>([])
  const [filter, setFilter] = useState<ArtifactFilter>('Suggested')
  const [source, setSource] = useState<EngineId | 'all'>('all')
  const [space, setSpace] = useState('')
  const [queries, setQueries] = useState<Record<LibraryTab, string>>({ recents: '', artifacts: '', code: '' })
  const [sort, setSort] = useState<LibrarySort>('newest')
  const asked = useStore((s) => s.taxilaQuery)
  useEffect(() => {
    if (asked === undefined) return
    setQueries((q) => ({ ...q, artifacts: asked }))
    setFilter('All')
    set({ taxilaQuery: undefined })
  }, [asked])
  const [progress, setProgress] = useState('')
  const [status, setStatus] = useState('')
  const [warning, setWarning] = useState('')
  const [scanError, setScanError] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((v) => v + 1)
  const [options, setOptions] = useState(false)
  const ref = usePopover(options, setOptions)
  const searchInput = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const library = tab !== 'scheduled'
  const query = library ? queries[tab] : ''
  const setQuery = (value: string) => { if (library) setQueries((previous) => ({ ...previous, [tab]: value })) }
  const hasFilters = !!query || (tab === 'artifacts' && (filter !== 'Suggested' || source !== 'all' || !!space))
  const resetFilters = () => {
    setQuery('')
    if (tab === 'artifacts') { setFilter('Suggested'); setSource('all'); setSpace('') }
    searchInput.current?.focus()
  }
  useEffect(() => {
    if (!library) return
    let active = true
    setProgress('Scanning local history…')
    setScanError('')
    const off = api.on(({ type, data }) => {
      if (type === 'artifact-progress') setProgress(`Scanning ${data.n} of ${data.total} sessions…`)
    })
    void api.call('artifacts').then(({ items, skipped, scanned }) => {
      if (!active) return
      setItems(items)
      setStatus(`${scanned} local session${scanned === 1 ? '' : 's'}`)
      setWarning(skipped ? `${skipped} unreadable` : '')
    }).catch((e) => { if (active) setScanError((e as Error).message || 'Scan failed.') }).finally(() => { if (active) setProgress('') })
    return () => { active = false; off() }
  }, [library, revision, scanOutputs])

  const entries = useMemo(() => {
    const rows: Entry[] = []
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const has = (parts: (string | null | undefined)[]) => { const all = parts.join(' ').toLowerCase(); return words.every((w) => all.includes(w)) }
    if (tab === 'recents' || tab === 'code') {
      for (const s of sessions) {
        if (s.archived || s.parentId || (tab === 'code' && !s.projectId)) continue
        const project = projects.find((p) => p.id === s.projectId)?.name
        if (!has([s.title, project, s.engine])) continue
        rows.push({ id: s.id, title: s.title, type: project ? 'Code session' : 'Chat', engine: s.engine, at: s.updatedAt, project })
      }
    }
    for (const file of items) {
      const kind = artifactType(file.path)
      if (tab === 'recents' && !suggested(file)) continue
      if (tab === 'code' && kind !== 'Code' && kind !== 'Sites') continue
      if (tab === 'artifacts') {
        if (source !== 'all' && source !== file.engine) continue
        if (filter === 'Suggested' ? !suggested(file) : filter !== 'All' && filter !== kind) continue
      }
      const project = artifactProject(file, projects)
      if (tab === 'artifacts' && space && space !== (project?.id ?? 'none')) continue
      if (!has([file.path, file.sessionTitle, file.engine, project?.name])) continue
      rows.push({ id: file.id, title: file.path.split('/').pop()!, type: labels[kind], engine: file.engine, at: file.at, project: project?.name ?? (file.imported ? 'Imported' : shortDir(file.path).split('/').pop()), file })
    }
    return rows.sort((a, b) => {
      if (sort === 'oldest') return a.at - b.at
      return (sort === 'name' ? names.compare(a.title, b.title) : 0) || b.at - a.at
    })
  }, [tab, sessions, items, projects, space, source, query, filter, sort])
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0 }, [tab, query, sort, space, source, filter])

  const pick = (next: TaxilaTab) => {
    setOptions(false)
    set({ page: next })
  }
  const importFiles = async () => {
    if (!await safe(api.call('importClaudeArtifacts'))) return
    setFilter('Suggested')
    setSource('claude')
    setSpace('')
    setQueries((previous) => ({ ...previous, artifacts: '' }))
    pick('artifacts')
    refresh()
  }
  return <div className="taxila">
    <div className="drag" style={{ height: 40, flexShrink: 0 }} />
    <div className="txl-head">
      <div className="txl-title">
        <h1>Taxila</h1>
        {library && <>
          <label className="txl-search"><I n="search" /><input ref={searchInput} type="search" aria-label="Search Taxila" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          {tab === 'artifacts' && <button className="ib" title="Import files downloaded from Claude" aria-label="Import Claude artifacts" onClick={() => void importFiles()}><I n="plus" s={17} /><span>Import Claude artifacts</span></button>}
          <button className="ib" title="Refresh" aria-label="Refresh" disabled={!!progress} onClick={refresh}><I n="refresh" /></button>
          <div ref={ref as React.RefObject<HTMLDivElement>} style={{ position: 'relative' }}>
            <button className="ib" aria-label="Library options" title="Library options" aria-expanded={options} onClick={() => setOptions(!options)}><I n="sliders" /></button>
            {options && <div className="pop txl-options">
              <label className="sw" title="Also scan ~/Documents/Codex"><input type="checkbox" disabled={!!progress} checked={scanOutputs} onChange={(e) => void safe(api.call('saveSettings', { scanCodexOutputs: e.target.checked }))} /><span className="tr"><span className="kn" /></span>Include Codex outputs folder</label>
              <small>Files that Claude Code and Codex created, changed or linked in local sessions.</small>
            </div>}
          </div>
        </>}
      </div>
      <div className="txl-nav">
        <div role="tablist" aria-label="Taxila">
          {tabs.map((id, i) => <button key={id} id={'taxila-' + id} role="tab" aria-selected={id === tab} aria-controls="taxila-content" tabIndex={id === tab ? 0 : -1} onClick={() => pick(id)} onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const next = e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs.at(-1)! : tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]
            pick(next)
            document.getElementById('taxila-' + next)?.focus()
          }}>{taxilaTabs[id]}</button>)}
        </div>
        {tab === 'artifacts' && <div className="seg" role="group" aria-label="Source">{(['all', 'claude', 'codex'] as const).map((id) => <button key={id} className={source === id ? 'on' : ''} aria-pressed={source === id} onClick={() => setSource(id)}>{id === 'all' ? 'Both' : id === 'codex' ? 'Codex' : 'Claude'}</button>)}</div>}
      </div>
      {tab === 'artifacts' && <div className="txl-filters" role="group" aria-label="Artifact filters">
        <Dropdown label="Spaces" compact value={space} onChange={setSpace} options={[{ value: '', label: 'All spaces' }, ...projects.map((p) => ({ value: p.id, label: p.name, hint: p.path })), { value: 'none', label: 'Outside projects' }]} trigger={<><span className="dd-label">{space === 'none' ? 'Outside projects' : projects.find((p) => p.id === space)?.name ?? 'Spaces'}</span><I n="chev" /></>} />
        <div className="txl-types">
          {artifactFilters.map((type) => <button key={type} aria-pressed={type === filter} onClick={() => setFilter(type)}>{type}</button>)}
        </div>
      </div>}
      {library && <div className="txl-results-bar">
        <div className="txl-status" role="status">{progress || [tab === 'artifacts' ? `${entries.length} file${entries.length === 1 ? '' : 's'}` : `${entries.length} item${entries.length === 1 ? '' : 's'}`, tab === 'artifacts' && status, warning].filter(Boolean).join(' · ')}</div>
        {hasFilters && <button type="button" className="ib" onClick={resetFilters}><I n="x" s={14} />Reset filters</button>}
        <Dropdown label="Sort" compact align="right" value={sort} onChange={setSort} options={[...sortOptions]} />
      </div>}
      {library && scanError && <div className="txl-scan-error">
        <span role="alert">Couldn’t scan local history. {scanError}</span>
        <button type="button" className="btn" onClick={() => { refresh(); searchInput.current?.focus() }}>Retry scan</button>
      </div>}
    </div>
    <div ref={scroll} className="scroll txl-scroll" key={tab} role="tabpanel" id="taxila-content" aria-labelledby={'taxila-' + tab}>
      {library ? <>
        <Timeline entries={entries} refresh={refresh} groupByDay={sort !== 'name'} />
        {!progress && !scanError && !entries.length && <div className="empty">{query ? 'Nothing matches.' : tab === 'artifacts' ? 'No matching files.' : tab === 'code' ? 'No code here yet.' : 'Nothing here yet.'}{hasFilters ? <button className="btn" onClick={resetFilters}>Reset filters</button> : tab === 'artifacts' ? <button className="btn gh" onClick={() => setFilter('All')}>Show all types</button> : <button className="btn" onClick={() => void newChat(null)}>New chat</button>}</div>}
      </> : <><ScheduledTasks /><EventRules /></>}
    </div>
  </div>
}
