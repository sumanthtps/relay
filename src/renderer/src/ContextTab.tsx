import { useEffect, useMemo, useRef, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { SearchField } from './SearchField'
import { usePopover } from './popover'
import { fileIcon, openFile } from './files'
import { api, safe, set, toast, useStore } from './store'
import type { Session } from '../../shared/types'

type Data = Awaited<ReturnType<typeof api.call<'projectFiles'>>>
type Item = Data['items'][number]

const IMG = /\.(png|jpe?g|gif|webp|svg)$/i

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} kB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`
}

function ago(t: number): string {
  if (!t) return ''
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`
}

function Thumb({ item }: { item: Item }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { if (IMG.test(item.path) && item.exists) void api.call('thumbUrl', item.path).then(setUrl).catch(() => {}) }, [item.path])
  if (item.kind === 'drive') return <span className="cx-thumb"><ConnectorIcon name="google-drive" size={22} /></span>
  if (url) return <img className="cx-thumb" src={url} alt="" />
  if (item.isDir) return <span className="cx-thumb icon"><I n={item.stored ? 'folder' : 'link'} s={18} /></span>
  return <span className="cx-thumb icon">{fileIcon(item.path, false, 18)}</span>
}

function RowMenu({ item, projectId, reload }: { item: Item; projectId: string; reload: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const run = (f: () => unknown) => () => { setOpen(false); void Promise.resolve(f()).then(reload) }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="ib sm cx-more" aria-label={`More for ${item.name}`} aria-expanded={open} onClick={() => setOpen(!open)}><I n="dots" s={14} /></button>
      {open && <div className="pop rise" role="menu" style={{ top: 26, right: 0 }}>
        <button type="button" role="menuitem" onClick={run(() => (item.kind === 'drive' ? api.call('openExternal', item.path) : openFile(item.path)))}><I n="file" s={14} />Open</button>
        <button type="button" role="menuitem" onClick={run(() => api.call('pinContext', projectId, item.path, !item.pinned))}><I n="pin" s={14} />{item.pinned ? 'Unpin' : 'Pin'}</button>
        {item.kind !== 'drive' && <button type="button" role="menuitem" onClick={run(() => api.call('revealPath', item.path))}><I n="folder" s={14} />Show in Finder</button>}
        <div className="pop-sep" />
        <button type="button" role="menuitem" className="danger" onClick={run(() => { if (confirm(item.stored ? `Remove ${item.name}? The copy in project storage moves to the Trash.` : `Remove ${item.name} from this project's context? Nothing on disk is deleted.`)) return api.call('removeContext', projectId, item.id) })}><I n="trash" s={14} />Remove</button>
      </div>}
    </span>
  )
}

function AddMenu({ projectId, reload, driveOn }: { projectId: string; reload: () => void; driveOn: boolean }) {
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState<null | 'upload' | 'drive' | 'artifact' | 'folder'>(null)
  const [text, setText] = useState('')
  const [arts, setArts] = useState<string[] | null>(null)
  const ref = usePopover(open, (v) => { setOpen(v); if (!v) setSub(null) })
  const done = (msg?: string) => { setOpen(false); setSub(null); setText(''); reload(); if (msg) toast(msg) }
  useEffect(() => {
    if (sub !== 'artifact') return
    let current = true
    setArts(null)
    void safe(api.call('artifacts')).then((result) => {
      if (current) setArts([...new Set(result?.items.map((item) => item.path) ?? [])].slice(0, 12))
    })
    return () => { current = false }
  }, [sub])
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib sm" title="Add" aria-label="Add to context" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="plus" s={15} /></button>
      {open && <div className="pop rise cx-add" role="menu" style={{ top: 30, right: 0 }}>
        <button type="button" role="menuitem" aria-expanded={sub === 'upload'} onClick={() => setSub(sub === 'upload' ? null : 'upload')}><I n="upload" s={15} />Upload from device<I n={sub === 'upload' ? 'chev' : 'chevr'} s={13} style={{ marginLeft: 'auto' }} /></button>
        {sub === 'upload' && <div className="pop-sub">
          <button type="button" role="menuitem" onClick={async () => { const n = await safe(api.call('uploadContext', projectId, 'files')); done(n ? `Added ${n} file${n > 1 ? 's' : ''}` : undefined) }}><I n="file" s={14} />Files</button>
          <button type="button" role="menuitem" onClick={async () => { const n = await safe(api.call('uploadContext', projectId, 'folder')); done(n ? 'Folder added' : undefined) }}><I n="folder" s={14} />Folder</button>
        </div>}
        <button type="button" role="menuitem" title={driveOn ? 'Paste a Drive link' : 'Connect Google Drive first'} onClick={() => driveOn ? setSub(sub === 'drive' ? null : 'drive') : set({ settingsOpen: true, settingsTab: 'connectors' })}><ConnectorIcon name="google-drive" size={15} />Add a Google Drive file</button>
        <button type="button" role="menuitem" title={driveOn ? 'Paste a Drive folder link' : 'Connect Google Drive first'} onClick={() => driveOn ? setSub(sub === 'drive' ? null : 'drive') : set({ settingsOpen: true, settingsTab: 'connectors' })}><ConnectorIcon name="google-drive" size={15} />Add a Google Drive folder</button>
        {sub === 'drive' && <div className="pop-sub cx-inline">
          <input autoFocus className="inp" placeholder="https://drive.google.com/…" aria-label="Google Drive link" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void safe(api.call('addDriveContext', projectId, text.trim())).then((r) => r && done('Drive item added')) }} />
        </div>}
        <button type="button" role="menuitem" onClick={() => setSub(sub === 'artifact' ? null : 'artifact')}><I n="artifacts" s={15} />Add an artifact</button>
        {sub === 'artifact' && <div className="pop-sub">
          {!arts && <div className="cx-none">Loading artifacts…</div>}
          {arts?.length === 0 && <div className="cx-none">No artifacts yet</div>}
          {arts?.map((path) => <button key={path} type="button" role="menuitem" title={path} onClick={() => void safe(api.call('addContextFiles', projectId, [path])).then((r) => r && done('Artifact added'))}>{fileIcon(path, false, 14)}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220 }}>{path.split('/').pop()}</span></button>)}
        </div>}
        <button type="button" role="menuitem" onClick={() => setSub(sub === 'folder' ? null : 'folder')}><I n="folderplus" s={15} />New folder</button>
        {sub === 'folder' && <div className="pop-sub cx-inline">
          <input autoFocus className="inp" placeholder="Folder name" aria-label="New folder name" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void safe(api.call('newContextFolder', projectId, text)).then((r) => r && done('Folder created')) }} />
        </div>}
        <button type="button" role="menuitem" onClick={async () => { const r = await safe(api.call('linkContextFolder', projectId)); done(r ? 'Folder linked' : undefined) }}><I n="link" s={15} />Link local folder</button>
      </div>}
    </span>
  )
}

export function ContextTab({ session }: { session: Session }) {
  const projectId = session.projectId!
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const contextVersion = useStore((s) => s.contextVersion)
  const [data, setData] = useState<Data | null>(null)
  const [q, setQ] = useState('')
  const [searching, setSearching] = useState(false)
  const searchToggle = useRef<HTMLButtonElement>(null)
  const [sort, setSort] = useState<{ by: 'name' | 'edited' | 'size'; desc: boolean }>({ by: 'edited', desc: true })
  const [over, setOver] = useState(false)
  const [instr, setInstr] = useState('')
  const [driveOn, setDriveOn] = useState(false)
  const reload = () => void api.call('projectFiles', projectId).then(setData).catch(() => {})
  useEffect(reload, [projectId, contextVersion])
  useEffect(() => { void api.call('instructions', projectId).then(setInstr) }, [projectId])
  useEffect(() => { void api.call('connectorStatus', projectId, false).then((r) => setDriveOn(r.some((c) => c.id === 'google-drive' && (c.claude.state === 'connected' || c.codex.state === 'connected')))).catch(() => {}) }, [projectId])
  const query = q.trim().toLowerCase()
  const items = useMemo(() => {
    const list = (data?.items ?? []).filter((i) => i.name.toLowerCase().includes(query) || i.path.toLowerCase().includes(query))
    const k = (i: Item) => (sort.by === 'name' ? i.name.toLowerCase() : sort.by === 'size' ? i.size : i.mtime)
    return [...list].sort((a, b) => (Number(b.isDir && !b.stored) - Number(a.isDir && !a.stored)) || ((k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : 0) * (sort.desc ? -1 : 1)))
  }, [data, query, sort])
  const pinned = items.filter((i) => i.pinned)
  const workingFolder = project && (!query || project.path.toLowerCase().includes(query)) ? project : null
  const matches = items.length + Number(!!workingFolder)
  const closeSearch = () => { setSearching(false); setQ(''); searchToggle.current?.focus() }
  const dropPin = (e: React.DragEvent) => {
    e.preventDefault()
    setOver(false)
    const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
    if (!paths.length) return
    void safe(api.call('addContextFiles', projectId, paths, true)).then((count) => {
      if (count) toast(`Pinned ${count} item${count > 1 ? 's' : ''}`)
    })
  }
  const head = (by: 'name' | 'edited', label: string) => (
    <button type="button" className={`cx-sort ${sort.by === by ? 'on' : ''}`} onClick={() => setSort({ by, desc: sort.by === by ? !sort.desc : by !== 'name' })}>{label}{sort.by === by && <span>{sort.desc ? '↓' : '↑'}</span>}</button>
  )
  const row = (i: Item) => (
    <div key={i.id} className={`cx-row${i.exists ? '' : ' gone'}`} >
      <button type="button" className="row-main" title={i.path} onClick={() => (i.kind === 'drive' ? api.call('openExternal', i.path) : openFile(i.path))}>
      <Thumb item={i} />
      <span className="cx-main">
        <span className="cx-name">{i.name}{i.isDir && !i.stored && <span className="cx-where">This computer</span>}</span>
        <span className="cx-sub">{i.kind === 'drive' ? 'Google Drive' : i.isDir ? (i.stored ? 'Folder' : 'Linked folder') : `${(i.name.split('.').pop() ?? '').toUpperCase()} · ${size(i.size)}${i.stored ? '' : ' · linked'}`}{!i.exists && ' · missing'}</span>
      </span>
      <span className="cx-time">{i.isDir && !i.stored ? '' : ago(i.mtime)}</span>
      </button>
      <RowMenu item={i} projectId={projectId} reload={reload} />
    </div>
  )
  return (
    <div className="cx">
      <div className="cx-head">
        <span>All files</span>
        <span style={{ flex: 1 }} />
        <AddMenu projectId={projectId} reload={reload} driveOn={driveOn} />
        <button ref={searchToggle} type="button" className={`ib sm ${searching ? 'on' : ''}`} title="Search files" aria-label="Search files" aria-expanded={searching} onClick={() => searching ? closeSearch() : setSearching(true)}><I n="search" s={15} /></button>
        <button type="button" className="ib sm" title={`Sort by ${sort.by === 'name' ? 'size' : sort.by === 'size' ? 'edited' : 'name'}`} aria-label="Change sort" onClick={() => setSort({ by: sort.by === 'name' ? 'size' : sort.by === 'size' ? 'edited' : 'name', desc: sort.by !== 'size' })}><I n="sort" s={15} /></button>
      </div>
      {searching && <div className="cx-file-search" onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); closeSearch() }
      }}>
        <SearchField label="Search files" value={q} onChange={setQ} autoFocus />
        {query && data && <span className="cx-none" role="status">{matches ? `${matches} ${matches === 1 ? 'match' : 'matches'}` : 'No files match your search.'}</span>}
      </div>}
      <button type="button" className="cx-instr" onClick={() => set({ projectSettings: projectId, projectSettingsTab: 'instructions' })}>
        <span className="cx-instr-t">Instructions</span>
        <span className="cx-instr-d">{instr.trim() ? instr.trim().slice(0, 140) : 'Tell Claude and Codex how to work in this project.'}</span>
      </button>
      {(!query || pinned.length > 0) && <>
        <div className="cx-lbl">Pinned</div>
        <div className={`cx-drop${over ? ' over' : ''}${pinned.length ? ' has' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={dropPin}>
          {pinned.length ? pinned.map(row) : 'Drag a file here to pin it'}
        </div>
      </>}
      {(!query || matches > pinned.length) && <div className="cx-cols">{head('name', 'Name')}<span style={{ flex: 1 }} />{head('edited', 'Edited')}</div>}
      {workingFolder && (
        <button className="cx-row" type="button" title={workingFolder.path} onClick={() => void api.call('revealPath', workingFolder.path)}>
          <span className="cx-thumb icon"><I n="link" s={18} /></span>
          <span className="cx-main"><span className="cx-name">{workingFolder.path.split('/').pop()}<span className="cx-where">This computer</span></span><span className="cx-sub">Working folder</span></span>
        </button>
      )}
      {items.filter((i) => !i.pinned).map(row)}
      {data && (
        <div className="cx-foot" title={data.store}>
          <span>Project storage</span><span className="cx-free">{size(data.used)} used · {size(data.free)} free</span>
          <span className="cx-bar"><span style={{ width: `${Math.min(100, Math.max(2, (data.used / Math.max(1, data.used + data.free)) * 100))}%` }} /></span>
        </div>
      )}
    </div>
  )
}
