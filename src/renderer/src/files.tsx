import { WrittenLines } from './WrittenLines'
import type { FileLines } from '../../shared/lines'
import { navigateGroup, navigationIndex } from './navigation'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { File, FileCode, FileImage, FileText, FileJson, Folder, FileSpreadsheet, FileArchive, FileVideo, FileAudio, Presentation, Copy, ExternalLink, FolderOpen, ArrowUp, RefreshCw, X } from 'lucide-react'
import { Markdown } from './md'
import { Resizer, usePanelWidth } from './resize'
import { SheetGrid } from './SheetGrid'
import { api, getState, safe, set, toast, useStore } from './store'
import { artifactType } from '../../shared/artifacts'

export function fileIcon(path: string, isDir = false, size = 16) {
  const p = { size, strokeWidth: 1.9, 'aria-hidden': true as const, style: { flexShrink: 0, color: 'var(--tx2)' } }
  if (isDir) return <Folder {...p} />
  const type = artifactType(path)
  if (type === 'Images') return <FileImage {...p} />
  if (type === 'Video') return <FileVideo {...p} />
  if (type === 'Audio') return <FileAudio {...p} />
  if (type === 'Slides') return <Presentation {...p} />
  if (/\.json$/i.test(path)) return <FileJson {...p} />
  if (type === 'Sheets') return <FileSpreadsheet {...p} />
  if (/\.(zip|tar|gz|tgz|7z)$/i.test(path)) return <FileArchive {...p} />
  if (type === 'Pages') return <FileText {...p} />
  if (type === 'Code' || type === 'Sites') return <FileCode {...p} />
  return <File {...p} />
}

export function shortDir(path: string, root?: string | null): string {
  const dir = path.split('/').slice(0, -1).join('/')
  if (root && (dir === root || dir.startsWith(root + '/'))) return dir === root ? '' : dir.slice(root.length + 1)
  return dir.replace(/^\/Users\/[^/]+/, '~')
}

export function middleTruncate(s: string, max = 42): string {
  if (s.length <= max) return s
  const half = Math.floor((max - 1) / 2)
  return `${s.slice(0, half)}…${s.slice(-half)}`
}

export function openFile(path: string): void {
  set((s) => ({ viewer: path, fileTabs: s.fileTabs.includes(path) ? s.fileTabs : [...s.fileTabs, path].slice(-8) }))
}

export function closeFileTab(path: string): void {
  set((s) => {
    const tabs = s.fileTabs.filter((t) => t !== path)
    const i = s.fileTabs.indexOf(path)
    return { fileTabs: tabs, viewer: s.viewer === path ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : s.viewer }
  })
}

export function PathLabel({ path, root, isDir, onClick, right }: { path: string; root?: string | null; isDir?: boolean; onClick?: () => void; right?: React.ReactNode }) {
  const name = path.split('/').filter(Boolean).pop() ?? path
  const dir = shortDir(path, root)
  return (
    <div className="pathrow">
      <button type="button" className="row-main" title={path} onClick={onClick ?? (() => openFile(path))}>
      {fileIcon(path, isDir)}
      <span className="pname">{middleTruncate(name, 40)}</span>
      {dir && <span className="pdir">{middleTruncate(dir, 36)}</span>}
      <span style={{ flexGrow: 1 }} />
      </button>
      {right}
      <button type="button" className="ib pcopy" title="Copy path" aria-label="Copy path" onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(path); toast('Path copied') }}><Copy size={14} /></button>
    </div>
  )
}

const PATHLIKE = /^(~\/|\/|\.{1,2}\/)?[\w@.+-]+(\/[\w@.+-]+)*\.[a-z0-9]{1,8}(:\d+(:\d+)?)?$|^(~\/|\/)[\w@.+-]+(\/[\w@.+-]+)+\/?$/i

export function looksLikePath(t: string): boolean {
  return t.length < 300 && !/\s/.test(t) && PATHLIKE.test(t) && !/^https?:/.test(t) && !/^\d+(\.\d+)+$/.test(t)
}

export function PathChip({ text }: { text: string }) {
  const name = text.replace(/\/$/, '').split('/').pop() ?? text
  return (
    <button
      type="button"
      className="pathchip"
      title={`Open ${text}`}
      onClick={async () => {
        const abs = await api.call('resolvePath', getState().currentSessionId, text)
        if (abs) openFile(abs)
        else toast(`Could not find ${text} in this chat's folder`)
      }}
    >
      {fileIcon(name, text.endsWith('/'), 13)}
      <span>{name}{/:\d+/.test(text) ? text.match(/:\d+(:\d+)?$/)?.[0] : ''}</span>
    </button>
  )
}

function langOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = { ts: 'ts', tsx: 'tsx', js: 'js', jsx: 'jsx', mjs: 'js', cjs: 'js', py: 'python', go: 'go', rs: 'rust', rb: 'ruby', sh: 'bash', zsh: 'bash', bash: 'bash', yml: 'yaml', yaml: 'yaml', json: 'json', jsonl: 'json', css: 'css', scss: 'scss', html: 'html', htm: 'html', xml: 'xml', svg: 'xml', sql: 'sql', java: 'java', swift: 'swift', kt: 'kotlin', toml: 'ini', ini: 'ini', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', lua: 'lua', r: 'r', vue: 'xml', diff: 'diff', patch: 'diff', dockerfile: 'dockerfile', makefile: 'makefile' }
  return map[ext] ?? ''
}

type FileData = Awaited<ReturnType<typeof api.call<'readFile'>>>
type FileResult = { path: string; revision: number } & ({ data: FileData; error?: never } | { error: string; data?: never })

export function formatSize(n: number): string {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`
}

function Fallback({ path, why, retry }: { path: string; why: string; retry?: () => void }) {
  return (
    <div className="empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, paddingTop: '18vh' }}>
      {fileIcon(path, false, 40)}
      <div role={retry ? 'alert' : undefined}>{why}</div>
      <div className="file-fallback-actions">
        {retry && <button type="button" className="btn" onClick={retry}><RefreshCw size={14} /> Retry preview</button>}
        <button type="button" className="btn pr" onClick={() => void safe(api.call('openInApp', path))}><ExternalLink size={14} /> Open in default app</button>
        <button type="button" className="btn" onClick={() => void safe(api.call('reveal', path))}><FolderOpen size={14} /> Show in Finder</button>
      </div>
    </div>
  )
}

function DirectoryPreview({ path, entries }: { path: string; entries: string[] }) {
  const folder = path.replace(/\/+$/, '')
  const parent = folder.slice(0, folder.lastIndexOf('/')) || '/'
  return <div className="directory-preview">
    <div className="directory-tools">
      {folder && <button type="button" className="btn gh" title={parent} onClick={() => openFile(parent)}><ArrowUp size={15} />Parent folder</button>}
      <span>{entries.length} {entries.length === 1 ? 'item' : 'items'} shown</span>
    </div>
    {entries.length ? [...entries].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((name) => <PathLabel key={name} path={`${folder}/${name}`} root={folder || '/'} />)
      : <div className="empty">No items to show in this folder.</div>}
  </div>
}

function ImagePreview({ url, name, path }: { url: string; name: string; path: string }) {
  const [mode, setMode] = useState<'fit' | 'actual'>('fit')
  const [dimensions, setDimensions] = useState('')
  const [failed, setFailed] = useState(false)
  return <div className="image-preview">
    <div className="image-preview-tools">
      <div className="seg" role="radiogroup" aria-label="Image size" onKeyDown={navigateGroup}>
        {(['fit', 'actual'] as const).map((value) => <button type="button" key={value} role="radio" aria-checked={mode === value} tabIndex={mode === value ? 0 : -1} className={mode === value ? 'on' : ''} disabled={failed} onClick={() => setMode(value)}>{value === 'fit' ? 'Fit' : 'Actual size'}</button>)}
      </div>
      <span>{dimensions}</span>
    </div>
    <div className="scroll image-preview-scroll">{failed ? <Fallback path={path} why="Couldn’t display this image." /> : <div className={`fimg${mode === 'actual' ? ' actual' : ''}`}>
      <img src={url} alt={name} onLoad={(e) => setDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)} onError={() => setFailed(true)} />
    </div>}</div>
  </div>
}

function Body({ data, path, name, view, lines }: { data: FileData; path: string; name: string; view: 'preview' | 'source'; lines: FileLines | null }) {
  if (data.kind === 'dir') return <DirectoryPreview path={path} entries={data.entries} />
  if (data.kind === 'image') return <ImagePreview key={path} url={data.url} name={name} path={path} />
  if (data.kind === 'pdf') return <iframe title={name} src={data.url} style={{ width: '100%', height: '100%', border: 0, display: 'block' }} />
  if (data.kind === 'office') return <iframe title={name} src={data.url} sandbox="allow-scripts" style={{ width: '100%', height: '100%', border: 0, display: 'block', background: '#fff' }} />
  if (data.kind === 'media') return <div className="fmedia">{data.media === 'video' ? <video src={data.url} controls preload="metadata" aria-label={name} /> : <><div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--tx2)' }}>{fileIcon(path, false, 28)}<span>{name}</span></div><audio src={data.url} controls preload="metadata" aria-label={name} /></>}</div>
  if (data.kind === 'sheet') return view === 'source' && data.text != null ? <div style={{ padding: '14px 18px' }}><Markdown text={'```\n' + (data.text ?? '').replace(/```/g, '`\u200b``') + '\n```'} /></div> : <SheetGrid path={path} sheets={data.sheets} />
  if (data.kind === 'text') {
    const md = /\.(md|markdown|mdx)$/i.test(path)
    return (
      <div style={{ padding: '14px 18px' }}>
        {lines && !(md && view === 'preview') ? <WrittenLines text={data.text ?? ''} language={md ? 'markdown' : langOf(path)} lines={lines} name={name} /> : md && view === 'preview' ? <Markdown text={data.text ?? ''} base={path.split('/').slice(0, -1).join('/')} /> : <Markdown text={'```' + (md ? 'markdown' : langOf(path)) + '\n' + (data.text ?? '').replace(/```/g, '`\u200b``') + '\n```'} />}
        {data.truncated && <div style={{ color: 'var(--wn)', fontSize: 12.5 }}>Showing the first 2 MB.</div>}
      </div>
    )
  }
  return <Fallback path={path} why="Thunder can't preview this kind of file." />
}

// A file on its own, without the panel's tabs and buttons.
export function FilePeek({ path }: { path: string }) {
  const [got, setGot] = useState<{ path: string; data?: FileData; error?: string } | null>(null)
  useEffect(() => {
    let live = true
    void api.call('readFile', path).then((data) => { if (live) setGot({ path, data }) }, (e) => { if (live) setGot({ path, error: (e as Error).message }) })
    return () => { live = false }
  }, [path])
  if (got?.path !== path) return <div className="empty" role="status">Loading…</div>
  if (!got.data) return <Fallback path={path} why={got.error || 'Couldn’t read this file.'} />
  return <Body data={got.data} path={path} name={path.split('/').pop() ?? path} view="preview" lines={null} />
}

export function FileViewer() {
  const path = useStore((s) => s.viewer)
  const tabs = useStore((s) => s.fileTabs)
  const [fw, setFw] = usePanelWidth('files', Math.round(window.innerWidth * 0.45))
  const [result, setResult] = useState<FileResult | null>(null)
  const [revision, setRevision] = useState(0)
  const [sourcePath, setSourcePath] = useState<string | null>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const restoreTabFocus = useRef(false)
  const loaded = result?.path === path ? result : null
  const data = loaded?.data
  const pending = !loaded || loaded.revision !== revision
  const err = pending ? undefined : loaded.error
  const view = sourcePath === path ? 'source' : 'preview'
  const [lines, setLines] = useState<FileLines | null>(null)
  useEffect(() => {
    setLines(null)
    if (!path || data?.kind !== 'text') return
    let live = true
    void api.call('fileLines', path).then((l) => { if (live) setLines(l) }, () => {})
    return () => { live = false }
  }, [path, data])
  const refresh = () => setRevision((value) => value + 1)
  useEffect(() => {
    if (!path) return
    let live = true
    void api.call('readFile', path).then(
      (data) => { if (live) setResult({ path, revision, data }) },
      (error) => { if (live) setResult({ path, revision, error: (error as Error).message || 'Couldn’t read this file.' }) }
    )
    return () => { live = false }
  }, [path, revision])
  useLayoutEffect(() => {
    const current = tabList.current?.querySelector<HTMLButtonElement>('[data-file-tab][aria-pressed=true]')
    current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (restoreTabFocus.current) (current ?? closeButton.current)?.focus({ preventScroll: true })
    restoreTabFocus.current = false
  }, [path, tabs])
  useEffect(() => {
    if (!path) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open], .pop')) closeFileTab(path) }
    const onMsg = (e: MessageEvent) => { if (e.data?.relay === 'escape' && (e.origin === 'null' || String(e.origin).startsWith('relayfile:'))) closeFileTab(path) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('message', onMsg)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('message', onMsg) }
  }, [path])
  if (!path) return null
  const name = path.split('/').filter(Boolean).at(-1) ?? path
  const close = () => closeFileTab(path)
  const closeTab = (tab: string) => { restoreTabFocus.current = true; closeFileTab(tab) }
  const handleTabKeys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete', 'Backspace'].includes(e.key)) return
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-file-tab]')]
    const index = buttons.findIndex((button) => button === e.target)
    if (index < 0) return
    e.preventDefault()
    if (e.key === 'Delete' || e.key === 'Backspace') { closeTab(tabs[index]); return }
    const next = navigationIndex(e.key, index, buttons.length)
    if (next !== null) {
      buttons[next].focus({ preventScroll: true })
      set({ viewer: tabs[next] })
    }
  }
  const canToggle = data && ((data.kind === 'sheet' && data.text != null) || (data.kind === 'text' && /\.(md|markdown|mdx)$/i.test(path)))
  const slow = /\.(docx?|pptx?|key|pages|rtf|od[tp])$/i.test(path)
  return (
    <aside role="dialog" aria-modal="false" aria-label={`File ${name}`} className="file-pane" style={{ width: fw, maxWidth: '92vw' }}>
      <Resizer side="left" label="Resize file panel" width={fw} setWidth={setFw} min={360} max={() => Math.min(1300, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 420 : 0))} def={Math.round(window.innerWidth * 0.45)} />
      {tabs.length > 1 && <div ref={tabList} className="file-tabs drag" role="group" aria-label="Open files" onKeyDown={handleTabKeys}>{tabs.map((t) => {
        const title = t.split('/').filter(Boolean).at(-1) ?? t
        return <span key={t} className={`file-tab nodrag ${t === path ? 'on' : ''}`} title={t}>
          <button type="button" data-file-tab aria-pressed={t === path} aria-keyshortcuts="ArrowLeft ArrowRight Home End Delete" onClick={() => set({ viewer: t })}>{fileIcon(t, false, 13)}<span>{title}</span></button>
          <button type="button" className="file-tab-x" aria-label={`Close ${title}`} onClick={() => closeTab(t)}><X size={11} /></button>
        </span>
      })}</div>}
      <div className={`file-heading${tabs.length > 1 ? '' : ' drag'}`}>
          {fileIcon(path, data?.kind === 'dir', 18)}
          <div className="file-heading-name">
            <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={path}>{middleTruncate(path.replace(/^\/Users\/[^/]+/, '~').split('/').slice(0, -1).join('/'), 70)}{data && data.kind !== 'dir' ? ` · ${formatSize(data.size)}` : ''}</div>
          </div>
          {canToggle && <div className="seg nodrag" role="radiogroup" onKeyDown={navigateGroup} aria-label="View">{(['preview', 'source'] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={view === v} tabIndex={view === v ? 0 : -1} className={view === v ? 'on' : ''} onClick={() => setSourcePath(v === 'source' ? path : null)}>{v === 'preview' ? (data.kind === 'sheet' ? 'Table' : 'Preview') : 'Source'}</button>)}</div>}
          <span className="nodrag" style={{ display: 'inline-flex', gap: 2 }}>
          <button ref={refreshButton} type="button" className="ib" title="Reload preview" aria-label="Reload preview" aria-disabled={pending} onClick={() => { if (!pending) refresh() }}><RefreshCw size={16} /></button>
          <button type="button" className="ib" title="Copy path" aria-label="Copy path" onClick={async () => { if (await safe(api.call('copyText', path)) !== null) toast('Path copied') }}><Copy size={16} /></button>
          <button type="button" className="ib" title="Open in default app" aria-label="Open in default app" onClick={() => void safe(api.call('openInApp', path))}><ExternalLink size={16} /></button>
          <button type="button" className="ib" title="Show in Finder" aria-label="Show in Finder" onClick={() => void safe(api.call('reveal', path))}><FolderOpen size={16} /></button>
          <button ref={closeButton} type="button" className="ib" title="Close (Esc)" aria-label="Close" onClick={() => tabs.length > 1 ? closeTab(path) : close()}><X size={18} /></button>
          </span>
        </div>
        {data && pending && <div className="file-reload-status" role="status">Reloading preview…</div>}
        <div className={data && ['pdf', 'office', 'sheet', 'image', 'media'].includes(data.kind) ? '' : 'scroll'} style={{ flexGrow: 1, minHeight: 0, overflow: data && ['pdf', 'office', 'sheet', 'image'].includes(data.kind) ? 'hidden' : 'auto' }}>
          {err && <Fallback path={path} why={err} retry={() => { refreshButton.current?.focus(); refresh() }} />}
          {!data && !err && <div className="empty" role="status" style={{ paddingTop: '18vh' }}>{slow ? 'Rendering preview…' : 'Loading…'}</div>}
          {data && <Body key={`${path}:${loaded.revision}`} data={data} path={path} name={name} view={view} lines={lines} />}
        </div>
    </aside>
  )
}
