import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { artifactProject } from '../../shared/artifacts'
import { collapse, dayCounts, dayStart, KINDS, nameOf, noShelves, put, SHELVES, words, type Kind, type ShelfFile, type ShelfState } from '../../shared/shelf'
import type { EngineId } from '../../shared/types'
import { Dropdown } from './Dropdown'
import { AppRules } from './AppRules'
import { DoLater } from './DoLater'
import { EventRules } from './EventRules'
import { ScheduledTasks } from './Scheduled'
import { openFile } from './files'
import { I, ProviderLogo } from './icons'
import { navigateGroup } from './navigation'
import { usePopover } from './popover'
import { ShelfPeek } from './ShelfPeek'
import { api, handleEvent, newChat, openSession, safe, set, shelfTabs, toast, useStore, type ShelfTab } from './store'
import './shelf.css'

const tabs = Object.keys(shelfTabs) as ShelfTab[]
const TAB_ICON: Record<ShelfTab, string> = { recents: 'clock', artifacts: 'library', code: 'code', scheduled: 'scheduled' }
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const sortOptions = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name A–Z' }
] as const
type Sort = typeof sortOptions[number]['value']
type LibraryTab = Exclude<ShelfTab, 'scheduled'>
type Pick = 'all' | 'other' | Kind
const DAYS_SHOWN = 42
const CELL = 152

export interface Entry {
  key: string
  title: string
  at: number
  kind: Kind | 'Chat'
  engines: EngineId[]
  project?: string
  file?: ShelfFile
  sessionId?: string
}

export function dayLabel(at: number, now: number) {
  const day = new Date(at), today = new Date(now)
  if (day.toDateString() === today.toDateString()) return 'Today'
  today.setDate(today.getDate() - 1)
  if (day.toDateString() === today.toDateString()) return 'Yesterday'
  return day.toLocaleDateString('en-GB', { weekday: 'long', month: 'short', day: 'numeric', year: day.getFullYear() !== new Date(now).getFullYear() ? 'numeric' : undefined })
}

export function when(at: number, now: number) {
  if (new Date(at).toDateString() !== new Date(now).toDateString()) return clock.format(at)
  const min = Math.floor((now - at) / 60000)
  return min < 1 ? 'Just now' : min < 60 ? `${min}m ago` : `${Math.floor(min / 60)}h ago`
}
const shortDay = (at: number, now: number) => new Date(at).toDateString() === new Date(now).toDateString() ? when(at, now) : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export const askAbout = (paths: string[]) => handleEvent({ type: 'ask-files', data: paths })

const pictures = new Map<string, { src?: string; text?: string }>()
// The front of a file: its first page or picture, or its first lines.
function Art({ entry }: { entry: Entry }) {
  const file = entry.file
  const ref = useRef<HTMLSpanElement>(null)
  const id = file ? `${file.path}:${file.at}` : ''
  const [front, setFront] = useState(pictures.get(id))
  useEffect(() => {
    setFront(pictures.get(id))
    if (!file || file.gone || pictures.has(id)) return
    let live = true
    const seen = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return
      seen.disconnect()
      void (async () => {
        // Plain text reads better set as a small page than as a picture of one.
        const plain = /\.(md|mdx|markdown|txt)$/i.test(file.path)
        const src = plain ? null : /\.svg$/i.test(file.path) ? await api.call('readFile', file.path).then((f) => f.kind === 'image' ? f.url : null).catch(() => null) : await api.call('artifactThumbnail', file.path, true).catch(() => null)
        const text = src ? null : await api.call('shelfWords', file.path).catch(() => null)
        const got = { src: src ?? undefined, text: text ?? undefined }
        if (pictures.size > 400) pictures.delete(pictures.keys().next().value!)
        pictures.set(id, got)
        if (live) setFront(got)
      })()
    }, { rootMargin: '200px' })
    seen.observe(ref.current!)
    return () => { live = false; seen.disconnect() }
  }, [id])
  const kind = entry.kind
  const title = kind === 'Sites' ? /<title[^>]*>([^<]{1,80})/i.exec(front?.text ?? '')?.[1]?.trim() : undefined
  return <span ref={ref} className={`art k-${kind}${file?.gone ? ' gone' : ''}`} aria-hidden="true">
    {kind === 'Sites' && <span className="art-bar"><i /><i /><i /></span>}
    {kind === 'Chat' ? <><ProviderLogo engine={entry.engines[0]!} size={16} /><b>{entry.title}</b></>
      : front?.src ? <img src={front.src} alt="" draggable={false} />
      : kind === 'Audio' ? <span className="art-disc"><I n="sound" s={20} /></span>
      : kind === 'Sites' ? <b>{title || entry.title.replace(/\.\w+$/, '')}</b>
      : front?.text && kind === 'Pages' ? <Page text={front.text} />
      : front?.text ? <span className="art-text">{front.text}</span>
      : <span className="art-blank"><b>{entry.title.split('.').pop()!.slice(0, 5)}</b></span>}
    {kind !== 'Chat' && kind !== 'Images' && <span className="art-kind"><I n={KIND_ICON[kind]} s={12} /></span>}
  </span>
}
// The heading of a document, and the lines under it without their marks.
function Page({ text }: { text: string }) {
  const lines = text.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n').map((l) => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>|^#+\s*|[*_`]{1,3}/g, '').trim()).filter(Boolean)
  return <span className="art-page"><b>{lines[0]?.slice(0, 60)}</b>{lines.slice(1).join('\n')}</span>
}
const KIND_ICON: Record<Kind | 'Chat', string> = { Pages: 'doc', Slides: 'monitor', Sheets: 'grid', Images: 'image', Sites: 'browser', Video: 'play', Audio: 'sound', Code: 'code', File: 'file', Chat: 'chat' }

interface Tools {
  now: number
  shelves: ShelfState
  chosen: string[]
  lines: Record<string, string>
  open: (e: Entry) => void
  choose: (path: string) => void
  keep: (paths: string[], on: boolean) => void
  place: (id: string, paths: string[], on: boolean) => void
  forget: (path: string) => void
  drag: (path: string) => void
}

function Actions({ entry, tools, open, setOpen }: { entry: Entry; tools: Tools; open: boolean; setOpen: (v: boolean) => void }) {
  const ref = usePopover(open, setOpen)
  const file = entry.file!
  const kept = tools.shelves.kept.includes(file.path)
  return <span className="shelf-actions" ref={ref}>
    <button type="button" className={`ib shelf-star${kept ? ' on' : ''}`} title={kept ? 'Stop keeping at the top' : 'Keep at the top'} aria-label={`Keep ${entry.title} at the top`} aria-pressed={kept} onClick={() => tools.keep([file.path], !kept)}><I n="pin" s={14} /></button>
    <button type="button" className="ib" title="File actions" aria-label={`Actions for ${entry.title}`} aria-expanded={open} onClick={() => setOpen(!open)}><I n="dots" /></button>
    {open && <div className="pop" style={{ top: '100%', right: 0 }} onClick={() => setOpen(false)}>
      {!file.gone && <button onClick={() => askAbout([file.path])}><I n="chat" />Ask about this</button>}
      {!file.gone && <button onClick={() => openFile(file.path)}><I n="pane" />Open beside</button>}
      {!file.native && <button onClick={() => void openSession(file.sessionId)}><I n="chevr" />Open chat</button>}
      {tools.shelves.shelves.map((s) => {
        const on = s.paths.includes(file.path)
        return <button key={s.id} onClick={() => tools.place(s.id, [file.path], !on)}><I n={on ? 'x' : 'library'} />{on ? `Take off ${s.name}` : `Put on ${s.name}`}</button>
      })}
      {!file.gone && <button onClick={() => void safe(api.call('reveal', file.path))}><I n="folder" />Reveal in Finder</button>}
      <button onClick={() => void safe(api.call('copyText', file.path)).then((r) => { if (r !== null) toast('Path copied') })}><I n="copy" />Copy path</button>
      {file.imported && <button title="Keep the original file on disk" onClick={() => tools.forget(file.path)}><I n="x" />Remove import</button>}
    </div>}
  </span>
}

function Item({ entry, tools, list }: { entry: Entry; tools: Tools; list: boolean }) {
  const [menu, setMenu] = useState(false)
  const { file, title, kind, engines, project, at } = entry
  const line = file && tools.lines[file.path]
  const chosen = !!file && tools.chosen.includes(file.path)
  const kindName = kind === 'Chat' ? (project ? 'Code session' : 'Chat') : KINDS[kind].one
  const meta = [kindName, list ? project : undefined, list ? engines.map((e) => e === 'claude' ? 'Claude' : 'Codex').join(' and ') : undefined, file?.gone ? 'Moved or deleted' : shortDay(at, tools.now)].filter(Boolean).join(' · ')
  return <div className={`${list ? 'shelf-row' : 'cover'}${chosen ? ' chosen' : ''}`} onContextMenu={file && ((e) => { e.preventDefault(); setMenu(true) })}
    draggable={!!file && !file.gone} onDragStart={(e) => { e.preventDefault(); if (file) tools.drag(file.path) }}>
    <button type="button" className="shelf-open" title={file ? `${file.path}\n${file.story[0]?.title ?? ''}` : title} onClick={(e) => file && (e.metaKey || e.shiftKey) ? tools.choose(file.path) : tools.open(entry)}>
      <Art entry={entry} />
      <span className="shelf-words">
        <span className="shelf-name">{title}</span>
        <small>{meta}</small>
        {line && <small className="shelf-line">{line}</small>}
      </span>
    </button>
    {file && <button type="button" className="shelf-tick" role="checkbox" aria-checked={chosen} aria-label={`Choose ${title}`} title="Choose" onClick={() => tools.choose(file.path)}>{chosen && <I n="check" s={13} w={3} />}</button>}
    {file && <Actions entry={entry} tools={tools} open={menu} setOpen={setMenu} />}
  </div>
}

interface Group { id: string; title: string; icon?: string; entries: Entry[]; one?: boolean; more?: () => void }

// Arrow keys walk over the covers as they stand, whatever shelf they are on.
function walk(e: KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || !(e.target instanceof HTMLElement) || !e.target.matches('.shelf-open')) return
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.shelf-open')], i = all.indexOf(e.target)
  let to: HTMLElement | undefined
  if (e.key === 'ArrowLeft') to = all[i - 1]
  else if (e.key === 'ArrowRight') to = all[i + 1]
  else {
    const down = e.key === 'ArrowDown', from = e.target.getBoundingClientRect()
    const past = all.map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => down ? r.top > from.top + 4 : r.top < from.top - 4)
    const row = down ? Math.min(...past.map(({ r }) => r.top)) : Math.max(...past.map(({ r }) => r.top))
    to = past.filter(({ r }) => Math.abs(r.top - row) < 4).sort((a, b) => Math.abs(a.r.left - from.left) - Math.abs(b.r.left - from.left))[0]?.el
  }
  if (!to) return
  e.preventDefault()
  to.focus()
  to.scrollIntoView({ block: 'nearest' })
}

function Board({ groups, list, tools, width }: { groups: Group[]; list: boolean; tools: Tools; width: number }) {
  const [limit, setLimit] = useState(80)
  const total = groups.reduce((n, g) => n + g.entries.length, 0)
  const first = groups[0]?.entries[0]?.key
  useEffect(() => { setLimit(80) }, [groups.length, total, first])
  const cols = Math.max(2, Math.floor(width / CELL))
  let left = limit, hidden = 0
  return <div onKeyDown={walk}>
    {groups.map((g) => {
      const fits = g.one && !list ? cols : g.one ? 5 : Infinity
      const shown = g.entries.slice(0, Math.min(fits, left))
      left -= shown.length
      if (!g.one) hidden += g.entries.length - shown.length
      if (!shown.length) return null
      return <section key={g.id} className="shelf-group" aria-label={g.title || 'Files'}>
        {g.title && <h2 className="shelf-day">{g.icon && <I n={g.icon} s={15} />}{g.title}
          {g.more && g.entries.length > shown.length && <button type="button" className="ib" onClick={g.more}>All {g.entries.length}<I n="chevr" s={13} /></button>}
        </h2>}
        <div className={list ? 'shelf-list' : 'shelf-board'} style={list ? undefined : { '--cols': cols } as CSSProperties}>{shown.map((e) => <Item key={e.key} entry={e} tools={tools} list={list} />)}</div>
      </section>
    })}
    {hidden > 0 && <button type="button" className="btn" onClick={() => setLimit(limit + 80)}>Show {Math.min(80, hidden)} more</button>}
  </div>
}

function Days({ times, now, day, pick }: { times: number[]; now: number; day: number | null; pick: (at: number | null) => void }) {
  const days = useMemo(() => dayCounts(times, now, DAYS_SHOWN), [times, dayStart(now)])
  const most = Math.max(1, ...days.map((d) => d.n))
  const at = days.findIndex((d) => d.at === day)
  return <div className="shelf-days" role="radiogroup" aria-label="Pick a day" onKeyDown={navigateGroup}>
    {days.map((d, i) => {
      const say = `${dayLabel(d.at, now)}: ${d.n || 'nothing'}`
      return <button key={d.at} type="button" role="radio" aria-checked={d.at === day} aria-label={say} title={d.at === day ? 'Show every day' : say} tabIndex={i === (at < 0 ? days.length - 1 : at) ? 0 : -1} className={d.n ? '' : 'none'} onClick={() => pick(d.at === day ? null : d.at)}><i style={{ height: d.n ? 5 + Math.round(23 * Math.sqrt(d.n / most)) : 2, animationDelay: `${i * 8}ms` }} /></button>
    })}
  </div>
}

// Your own shelves. A cover, or several, can be dropped on one.
function OwnShelves({ state, on, pick, save, drop }: { state: ShelfState; on: string | null; pick: (id: string | null) => void; save: (next: ShelfState) => void; drop: (id: string, paths: string[]) => void }) {
  const [name, setName] = useState<string | null>(null)
  const [over, setOver] = useState('')
  const add = () => {
    const clean = name?.trim()
    setName(null)
    if (!clean) return
    const id = crypto.randomUUID()
    save({ ...state, shelves: [...state.shelves, { id, name: clean, paths: [] }] })
    pick(id)
  }
  const chip = (id: string, label: string, icon: string, n: number) => <button key={id} type="button" className={`shelf-chip${over === id ? ' over' : ''}`} aria-pressed={on === id} onClick={() => pick(on === id ? null : id)}
    onDragOver={(e) => { e.preventDefault(); setOver(id) }} onDragLeave={() => setOver('')}
    onDrop={(e) => { e.preventDefault(); setOver(''); drop(id, [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)) }}><I n={icon} s={14} />{label}<small>{n}</small></button>
  return <div className="shelf-chips" role="group" aria-label="Your shelves">
    {chip('kept', 'Kept', 'pin', state.kept.length)}
    {state.shelves.map((s) => chip(s.id, s.name, 'library', s.paths.length))}
    {name === null ? <button type="button" className="shelf-chip new" onClick={() => setName('')}><I n="plus" s={14} />New shelf</button>
      : <form onSubmit={(e) => { e.preventDefault(); add() }}><input autoFocus className="inp" aria-label="Name of the new shelf" placeholder="Name, e.g. Launch" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onBlur={add} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setName(null) } }} /></form>}
  </div>
}

export function ShelfPage({ tab }: { tab: ShelfTab }) {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const scanOutputs = useStore((s) => !!s.settings?.scanCodexOutputs)
  const [files, setFiles] = useState<ShelfFile[]>([])
  const [shelves, setShelves] = useState<ShelfState>(noShelves)
  const [kind, setKind] = useState<Pick>('all')
  const [own, setOwn] = useState<string | null>(null)
  const [source, setSource] = useState<EngineId | 'all'>('all')
  const [space, setSpace] = useState('')
  const [day, setDay] = useState<number | null>(null)
  const [gone, setGone] = useState(false)
  const [queries, setQueries] = useState<Record<LibraryTab, string>>({ recents: '', artifacts: '', code: '' })
  const [sort, setSort] = useState<Sort>('newest')
  const [look, setLook] = useState<'covers' | 'list'>(() => localStorage.getItem('thunder:shelf-look') === 'list' ? 'list' : 'covers')
  const [chosen, setChosen] = useState<string[]>([])
  const [peek, setPeek] = useState<string | null>(null)
  const [lines, setLines] = useState<{ query: string; found: Record<string, string> }>({ query: '', found: {} })
  const [now, setNow] = useState(Date.now)
  const asked = useStore((s) => s.shelfQuery)
  const [progress, setProgress] = useState('')
  const [status, setStatus] = useState('')
  const [warning, setWarning] = useState('')
  const [scanError, setScanError] = useState('')
  const [revision, setRevision] = useState(0)
  const [options, setOptions] = useState(false)
  const [width, setWidth] = useState(900)
  const ref = usePopover(options, setOptions)
  const searchInput = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const refresh = () => setRevision((v) => v + 1)
  const library = tab !== 'scheduled'
  const query = library ? queries[tab] : ''
  const find = useMemo(() => words(query), [query])
  const setQuery = (value: string) => { if (library) setQueries((was) => ({ ...was, [tab]: value })) }
  const filtered = !!query || day !== null || source !== 'all' || !!space || (tab === 'artifacts' && (kind !== 'all' || !!own))
  const reset = () => {
    setQuery(''); setDay(null); setSource('all'); setSpace(''); setKind('all'); setOwn(null)
    searchInput.current?.focus()
  }

  useEffect(() => {
    if (asked === undefined) return
    setQueries((q) => ({ ...q, artifacts: asked }))
    setKind('all'); setOwn(null); setDay(null); setSource('all'); setSpace('')
    set({ shelfQuery: undefined })
  }, [asked])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    void api.call('shelf').then(setShelves).catch(() => {})
    const off = api.on(({ type, data }) => { if (type === 'shelf') setShelves(data as ShelfState) })
    return () => { clearInterval(timer); off() }
  }, [])
  useEffect(() => {
    const seen = new ResizeObserver(([e]) => setWidth(e!.contentRect.width))
    seen.observe(scroll.current!)
    return () => seen.disconnect()
  }, [tab])
  useEffect(() => {
    if (!library) return
    let active = true
    setProgress('Looking through your chats…')
    setScanError('')
    let fresh = false
    if (!files.length) void api.call('shelfLast').then((last) => { if (active && !fresh && last.length) setFiles(collapse(last)) }).catch(() => {})
    const off = api.on(({ type, data }) => {
      const d = data as { n: number; total: number }
      if (type === 'artifact-progress') setProgress(`Looking through ${d.n} of ${d.total} sessions…`)
    })
    void api.call('artifacts').then(({ items, skipped, scanned }) => {
      if (!active) return
      fresh = true
      setFiles(collapse(items))
      setNow(Date.now())
      setStatus(`${scanned} local session${scanned === 1 ? '' : 's'}`)
      setWarning(skipped ? `${skipped} unreadable` : '')
    }).catch((e) => { if (active) setScanError((e as Error).message || 'Scan failed.') }).finally(() => { if (active) setProgress('') })
    return () => { active = false; off() }
  }, [library, revision, scanOutputs])
  // Names are matched as you type. What is inside the files takes a moment longer.
  useEffect(() => {
    if (query.trim().length < 3 || !files.length) return
    let live = true
    const timer = setTimeout(() => {
      void api.call('shelfFind', find, files.filter((f) => !f.gone).map((f) => f.path)).then((found) => { if (live) setLines({ query, found }) }).catch(() => {})
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [query, files])
  const found = lines.query === query ? lines.found : {}

  const all = useMemo(() => files.map((file): Entry => {
    const project = artifactProject(file, projects)
    return { key: file.path, title: nameOf(file.path), at: file.at, kind: file.kind2, engines: file.engines, project: project?.name ?? file.repo ?? (file.imported ? 'Imported' : file.path.split('/').at(-2)), file }
  }), [files, projects])
  const chats = useMemo(() => sessions.filter((s) => !s.archived && !s.parentId).map((s): Entry => ({
    key: s.id, title: s.title, at: s.updatedAt, kind: 'Chat', engines: [s.engine], project: projects.find((p) => p.id === s.projectId)?.name, sessionId: s.id
  })), [sessions, projects])
  const spaceOf = useMemo(() => {
    const by = new Map<string, string>(sessions.map((s) => [s.id, s.projectId ?? 'none']))
    for (const f of files) by.set(f.path, artifactProject(f, projects)?.id ?? 'none')
    return by
  }, [files, sessions, projects])

  // What this tab holds before a day is picked, so the days can be counted.
  const before = useMemo(() => {
    const ownPaths = own === 'kept' ? shelves.kept : shelves.shelves.find((s) => s.id === own)?.paths
    const has = (e: Entry) => {
      if (!find.length || (e.file && found[e.file.path])) return true
      const text = [e.file?.path ?? e.title, e.project, ...e.engines, ...(e.file?.story.map((t) => t.title) ?? [])].join(' ').toLowerCase()
      return find.every((w) => text.includes(w))
    }
    const rows = tab === 'artifacts' ? all : [...chats.filter((c) => tab === 'recents' || c.project), ...all]
    return rows.filter((e) => {
      if (source !== 'all' && !e.engines.includes(source)) return false
      if (space && spaceOf.get(e.key) !== space) return false
      if (e.file) {
        if (tab === 'artifacts' && ownPaths) { if (!ownPaths.includes(e.file.path)) return false }
        else if (tab === 'recents') { if (!e.file.finished && !find.length) return false }
        else if (tab === 'code') { if (e.kind !== 'Code' && e.kind !== 'Sites') return false }
        // Searching from All looks at every file. Without words, code and settings files wait under Other.
        else if (kind === 'all') { if (!e.file.finished && !find.length) return false }
        else if (kind === 'other') { if (e.file.finished) return false }
        else if (e.kind !== kind) return false
      }
      return has(e)
    })
  }, [tab, all, chats, source, space, spaceOf, own, shelves, kind, find, found])
  const missing = before.filter((e) => e.file?.gone).length
  const here = useMemo(() => gone || own ? before : before.filter((e) => !e.file?.gone), [before, gone, own])
  const times = useMemo(() => here.map((e) => e.at), [here])
  const entries = useMemo(() => (day === null ? here : here.filter((e) => dayStart(e.at) === day)).toSorted((a, b) =>
    sort === 'oldest' ? a.at - b.at : (sort === 'name' ? names.compare(a.title, b.title) : 0) || b.at - a.at), [here, day, sort])

  const groups = useMemo((): Group[] => {
    if (sort === 'name') return [{ id: 'all', title: '', entries }]
    const plain = !find.length && day === null
    if (tab === 'artifacts' && kind === 'all' && !own && plain) {
      const kept = entries.filter((e) => shelves.kept.includes(e.key))
      return [
        ...(kept.length ? [{ id: 'kept', title: 'Kept', icon: 'pin', entries: kept, one: true, more: () => setOwn('kept') }] : []),
        ...SHELVES.map((k) => ({ id: k, title: KINDS[k].many, icon: KIND_ICON[k], entries: entries.filter((e) => e.kind === k), one: true, more: () => setKind(k) })),
        { id: 'rest', title: 'Other', icon: 'file', entries: entries.filter((e) => !SHELVES.includes(e.kind as Kind)), one: true, more: () => setKind('other') }
      ].filter((g) => g.entries.length)
    }
    const by = new Map<string, Entry[]>()
    for (const e of entries) {
      const title = tab === 'code' && plain ? e.project ?? 'Outside projects' : dayLabel(e.at, now)
      by.set(title, [...by.get(title) ?? [], e])
    }
    return [...by].map(([title, list]) => ({ id: title, title, icon: tab === 'code' && plain ? 'folder' : undefined, entries: list }))
  }, [entries, tab, kind, own, sort, find, day, shelves.kept, dayStart(now)])
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0 }, [tab, query, sort, space, source, kind, own, day])
  useEffect(() => { setChosen([]) }, [tab])

  const go = (next: ShelfTab) => { setOptions(false); setDay(null); set({ page: next }) }
  const save = (next: ShelfState) => { setShelves(next); void safe(api.call('saveShelf', next)) }
  const place = (id: string, paths: string[], on: boolean) => save({ ...shelves, shelves: shelves.shelves.map((s) => s.id === id ? { ...s, paths: put(s.paths, paths, on) } : s) })
  const keep = (paths: string[], on: boolean) => save({ ...shelves, kept: put(shelves.kept, paths, on) })
  const drop = (id: string, dropped: string[]) => {
    const known = dropped.filter((p) => files.some((f) => f.path === p))
    if (!known.length) { toast('Import this file first, then put it on a shelf.'); return }
    if (id === 'kept') keep(known, true)
    else place(id, known, true)
    toast(known.length === 1 ? `${nameOf(known[0]!)} is on the shelf` : `${known.length} files are on the shelf`)
  }
  const importFiles = async () => {
    if (!await safe(api.call('importClaudeArtifacts'))) return
    setKind('all'); setOwn(null); setSource('all'); setSpace(''); setDay(null)
    setQueries((was) => ({ ...was, artifacts: '' }))
    go('artifacts')
    refresh()
  }
  const tools: Tools = {
    now, shelves, chosen, lines: found, keep, place,
    open: (e) => { if (e.sessionId) void openSession(e.sessionId); else setPeek(e.key) },
    choose: (path) => setChosen((was) => was.includes(path) ? was.filter((p) => p !== path) : [...was, path]),
    forget: (path) => void safe(api.call('removeClaudeImport', path)).then((ok) => { if (ok) refresh() }),
    drag: (path) => window.relay.drag(chosen.includes(path) ? chosen : [path])
  }
  const copyChosen = async () => {
    const r = await safe(api.call('shelfCopy', chosen))
    if (!r) return
    toast(r.missed.length ? `Copied ${r.copied}. Could not copy ${r.missed.map(nameOf).join(', ')}.` : `Copied ${r.copied} ${r.copied === 1 ? 'file' : 'files'}`)
    setChosen([])
  }
  const list = look === 'list' || !!find.length
  // A kept file also stands with its own kind. It is one stop when going from file to file.
  const order = [...new Map(groups.flatMap((g) => g.entries).filter((e) => e.file).map((e) => [e.key, e])).values()]
  const peeked = peek ? files.find((f) => f.path === peek) : undefined
  const shelf = shelves.shelves.find((s) => s.id === own)
  const n = entries.length
  const empty = find.length || filtered ? 'Nothing matches.' : tab === 'code' ? 'No code here yet.' : tab === 'artifacts' ? 'No files yet.' : 'Nothing here yet.'

  return <div className="shelf">
    <div className="drag" style={{ height: 40, flexShrink: 0 }} />
    <div className="shelf-head">
      <div className="shelf-title">
        <h1>Shelf</h1>
        {library && <>
          <label className="shelf-search"><I n="search" /><input ref={searchInput} type="search" aria-label="Search Shelf" placeholder="Search names and inside files" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          <button type="button" className="ib" title="Add files from this Mac" aria-label="Import files" onClick={() => void importFiles()}><I n="plus" s={17} /></button>
          <button type="button" className="ib" title="Refresh" aria-label="Refresh" disabled={!!progress} onClick={refresh}><I n="refresh" /></button>
          <div ref={ref as React.RefObject<HTMLDivElement>} style={{ position: 'relative' }}>
            <button type="button" className="ib" aria-label="Library options" title="Library options" aria-expanded={options} onClick={() => setOptions(!options)}><I n="sliders" /></button>
            {options && <div className="pop shelf-options">
              <label className="sw" title="Also scan ~/Documents/Codex"><input type="checkbox" disabled={!!progress} checked={scanOutputs} onChange={(e) => void safe(api.call('saveSettings', { scanCodexOutputs: e.target.checked }))} /><span className="tr"><span className="kn" /></span>Include Codex outputs folder</label>
              <label className="sw"><input type="checkbox" checked={gone} onChange={(e) => setGone(e.target.checked)} /><span className="tr"><span className="kn" /></span>Show moved or deleted files</label>
              <small>Files that Claude Code and Codex created, changed or linked in local sessions.</small>
            </div>}
          </div>
        </>}
      </div>
      <div className="shelf-nav">
        <div role="tablist" aria-label="Shelf">
          {tabs.map((id, i) => <button key={id} type="button" id={'shelf-' + id} role="tab" aria-selected={id === tab} aria-controls="shelf-content" tabIndex={id === tab ? 0 : -1} onClick={() => go(id)} onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const next = e.key === 'Home' ? tabs[0]! : e.key === 'End' ? tabs.at(-1)! : tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]!
            go(next)
            document.getElementById('shelf-' + next)?.focus()
          }}><I n={TAB_ICON[id]} s={15} />{shelfTabs[id]}</button>)}
        </div>
        {library && <div className="shelf-when">Last 6 weeks<Days times={times} now={now} day={day} pick={setDay} /></div>}
      </div>
      {tab === 'artifacts' && <>
        <OwnShelves state={shelves} on={own} pick={(id) => { setOwn(id); setKind('all') }} save={save} drop={drop} />
        {!own && <div className="shelf-kinds" role="group" aria-label="Kinds of file">
          {(['all', 'Pages', 'Slides', 'Sheets', 'Images', 'Sites', 'other'] as const).map((k) => <button key={k} type="button" className={`k-${k}`} aria-pressed={kind === k} title={k === 'all' ? 'Finished files. Code and settings files are under Other.' : undefined} onClick={() => setKind(k)}>{k !== 'all' && <I n={k === 'other' ? 'file' : KIND_ICON[k]} s={14} />}{k === 'all' ? 'All' : k === 'other' ? 'Other' : KINDS[k].many}</button>)}
        </div>}
      </>}
      {library && <div className="shelf-bar">
        <div className="shelf-status" role="status">{[progress, (n > 0 || !progress) && (tab === 'artifacts' ? `${n} file${n === 1 ? '' : 's'}` : `${n} item${n === 1 ? '' : 's'}`), day !== null && dayLabel(day, now), tab === 'artifacts' && status, warning, !gone && !own && missing > 0 && `${missing} moved or deleted, hidden`].filter(Boolean).join(' · ')}</div>
        {filtered && <button type="button" className="ib" onClick={reset}><I n="x" s={14} />Reset filters</button>}
        {shelf && <button type="button" className="ib" title="The files stay where they are" onClick={() => { const was = shelves; save({ ...shelves, shelves: shelves.shelves.filter((s) => s.id !== shelf.id) }); setOwn(null); toast(`${shelf.name} was removed. Its files stay.`, () => save(was)) }}><I n="trash" s={14} />Remove shelf</button>}
        <Dropdown label="Project" compact align="right" value={space} onChange={setSpace} options={[{ value: '', label: 'All projects' }, ...projects.map((p) => ({ value: p.id, label: p.name, hint: p.path })), { value: 'none', label: 'Outside projects' }]} />
        <Dropdown label="Made with" compact align="right" value={source} onChange={setSource} options={[{ value: 'all', label: 'Claude and Codex' }, { value: 'claude', label: 'Claude', icon: <ProviderLogo engine="claude" size={14} /> }, { value: 'codex', label: 'Codex', icon: <ProviderLogo engine="codex" size={14} /> }]} />
        <Dropdown label="Sort" compact align="right" value={sort} onChange={setSort} options={[...sortOptions]} />
        <div className="seg" role="radiogroup" aria-label="Show as" onKeyDown={navigateGroup}>{([['covers', 'library', 'Covers'], ['list', 'threads', 'List']] as const).map(([id, icon, label]) => <button key={id} type="button" role="radio" aria-checked={look === id} aria-label={label} title={find.length && id === 'covers' ? 'A search shows a list' : label} tabIndex={look === id ? 0 : -1} className={(list ? 'list' : 'covers') === id ? 'on' : ''} onClick={() => { setLook(id); localStorage.setItem('thunder:shelf-look', id) }}><I n={icon} s={14} /></button>)}</div>
      </div>}
      {library && scanError && <div className="shelf-scan-error">
        <span role="alert">Couldn’t scan local history. {scanError}</span>
        <button type="button" className="btn" onClick={() => { refresh(); searchInput.current?.focus() }}>Retry scan</button>
      </div>}
    </div>
    <div ref={scroll} className="scroll shelf-scroll" key={tab} role="tabpanel" id="shelf-content" aria-labelledby={'shelf-' + tab}>
      {library ? <>
        <Board groups={groups} list={list} tools={tools} width={width} />
        {!progress && !scanError && !n && <div className="empty">{shelf && !shelf.paths.length ? 'This shelf is empty. Drag covers onto its name, or use a file’s menu.' : own === 'kept' && !shelves.kept.length ? 'Pin a file to keep it here.' : empty}{filtered ? <button type="button" className="btn" onClick={reset}>Reset filters</button> : <button type="button" className="btn" onClick={() => void newChat(null)}>New chat</button>}</div>}
      </> : <><ScheduledTasks /><DoLater /><EventRules /><AppRules /></>}
    </div>
    {chosen.length > 0 && <Chosen n={chosen.length}>
      <button type="button" className="btn pr" onClick={() => askAbout(chosen)}><I n="chat" />Ask about {chosen.length === 1 ? 'it' : 'them'}</button>
      <button type="button" className="btn" onClick={() => { keep(chosen, true); setChosen([]) }}><I n="pin" />Keep</button>
      {shelves.shelves.length > 0 && <Dropdown label="Put on a shelf" up value="" onChange={(id) => { if (id) { place(id, chosen, true); toast(`Put on ${shelves.shelves.find((s) => s.id === id)?.name}`); setChosen([]) } }} options={[{ value: '', label: 'Put on a shelf', disabled: true }, ...shelves.shelves.map((s) => ({ value: s.id, label: s.name }))]} />}
      <button type="button" className="btn" onClick={() => void copyChosen()}><I n="copy" />Copy to a folder</button>
      <button type="button" className="ib" title="Choose none" aria-label="Choose none" onClick={() => setChosen([])}><I n="x" /></button>
    </Chosen>}
    {peeked && <ShelfPeek file={peeked} now={now} shelves={shelves} keep={keep} place={place} close={() => setPeek(null)}
      step={(by) => { const i = order.findIndex((e) => e.key === peek); const next = order[i + by]; if (i >= 0 && next) setPeek(next.key) }}
      first={order[0]?.key === peek} last={order.at(-1)?.key === peek} />}
  </div>
}

function Chosen({ n, children }: { n: number; children: ReactNode }) {
  return <div className="shelf-chosen rise" role="group" aria-label="Chosen files"><span role="status">{n} chosen</span>{children}</div>
}
