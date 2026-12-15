import { useEffect, useState } from 'react'
import { File, FileCode, FileImage, FileText, FileJson, Folder, FileSpreadsheet, FileArchive, FileVideo, FileAudio, Presentation, Copy, ExternalLink, FolderOpen, X } from 'lucide-react'
import { Markdown } from './md'
import { Resizer, usePanelWidth } from './resize'
import { SheetGrid } from './SheetGrid'
import { api, getState, set, toast, useStore } from './store'

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|swift|kt|c|h|cpp|cs|php|sh|zsh|sql|css|scss|html|vue|svelte|yml|yaml|toml|ini|lua|r)$/i

export function fileIcon(path: string, isDir = false, size = 16) {
  const p = { size, strokeWidth: 1.9, 'aria-hidden': true as const, style: { flexShrink: 0, color: 'var(--tx2)' } }
  if (isDir) return <Folder {...p} />
  if (/\.(png|jpe?g|gif|webp|svg|ico|avif|bmp)$/i.test(path)) return <FileImage {...p} />
  if (/\.(mp4|m4v|mov|webm|ogv)$/i.test(path)) return <FileVideo {...p} />
  if (/\.(mp3|m4a|aac|wav|ogg|oga|flac|opus)$/i.test(path)) return <FileAudio {...p} />
  if (/\.(pptx?|key|odp)$/i.test(path)) return <Presentation {...p} />
  if (/\.json$/i.test(path)) return <FileJson {...p} />
  if (/\.(csv|xlsx?|tsv|numbers|ods)$/i.test(path)) return <FileSpreadsheet {...p} />
  if (/\.(zip|tar|gz|tgz|7z)$/i.test(path)) return <FileArchive {...p} />
  if (/\.(md|txt|pdf|docx?|rtf|pages|odt)$/i.test(path)) return <FileText {...p} />
  if (CODE.test(path)) return <FileCode {...p} />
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
    <div className="pathrow" role="button" tabIndex={0} title={path} onClick={onClick ?? (() => openFile(path))} onKeyDown={(e) => e.key === 'Enter' && (onClick ?? (() => openFile(path)))()}>
      {fileIcon(path, isDir)}
      <span className="pname">{middleTruncate(name, 40)}</span>
      {dir && <span className="pdir">{middleTruncate(dir, 36)}</span>}
      <span style={{ flexGrow: 1 }} />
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

function formatSize(n: number): string {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`
}

function Fallback({ path, why }: { path: string; why: string }) {
  return (
    <div className="empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, paddingTop: '18vh' }}>
      {fileIcon(path, false, 40)}
      <div>{why}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn pr" onClick={() => void api.call('openInApp', path)}><ExternalLink size={14} /> Open in default app</button>
        <button type="button" className="btn" onClick={() => void api.call('reveal', path)}><FolderOpen size={14} /> Show in Finder</button>
      </div>
    </div>
  )
}

function Body({ data, path, name, view }: { data: FileData; path: string; name: string; view: 'preview' | 'source' }) {
  if (data.kind === 'dir') return <div style={{ padding: '10px 14px' }}>{(data.entries ?? []).map((n) => <PathLabel key={n} path={`${path}/${n}`} root={path} />)}</div>
  if (data.kind === 'image') return <div className="fimg"><img src={data.url} alt={name} /></div>
  if (data.kind === 'pdf') return <iframe title={name} src={data.url} style={{ width: '100%', height: '100%', border: 0, display: 'block' }} />
  if (data.kind === 'office') return <iframe title={name} src={data.url} sandbox="allow-scripts" style={{ width: '100%', height: '100%', border: 0, display: 'block', background: '#fff' }} />
  if (data.kind === 'media') return <div className="fmedia">{data.media === 'video' ? <video src={data.url} controls preload="metadata" aria-label={name} /> : <><div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--tx2)' }}>{fileIcon(path, false, 28)}<span>{name}</span></div><audio src={data.url} controls preload="metadata" aria-label={name} /></>}</div>
  if (data.kind === 'sheet') return view === 'source' && data.text != null ? <div style={{ padding: '14px 18px' }}><Markdown text={'```\n' + (data.text ?? '').replace(/```/g, '`\u200b``') + '\n```'} /></div> : <SheetGrid path={path} sheets={data.sheets} />
  if (data.kind === 'text') {
    const md = /\.(md|markdown|mdx)$/i.test(path)
    return (
      <div style={{ padding: '14px 18px' }}>
        {md && view === 'preview' ? <Markdown text={data.text ?? ''} base={path.split('/').slice(0, -1).join('/')} /> : <Markdown text={'```' + (md ? 'markdown' : langOf(path)) + '\n' + (data.text ?? '').replace(/```/g, '`\u200b``') + '\n```'} />}
        {data.truncated && <div style={{ color: 'var(--wn)', fontSize: 12.5 }}>Showing the first 2 MB.</div>}
      </div>
    )
  }
  return <Fallback path={path} why="Relay can't preview this kind of file." />
}

export function FileViewer() {
  const path = useStore((s) => s.viewer)
  const tabs = useStore((s) => s.fileTabs)
  const [fw, setFw] = usePanelWidth('files', Math.round(window.innerWidth * 0.45))
  const [data, setData] = useState<FileData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [view, setView] = useState<'preview' | 'source'>('preview')
  useEffect(() => {
    setData(null)
    setErr(null)
    setView('preview')
    if (!path) return
    let live = true
    void api.call('readFile', path).then((d) => live && setData(d)).catch((e) => live && setErr((e as Error).message))
    return () => { live = false }
  }, [path])
  useEffect(() => {
    if (!path) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-bg')) closeFileTab(path) }
    const onMsg = (e: MessageEvent) => { if (e.data?.relay === 'escape' && (e.origin === 'null' || String(e.origin).startsWith('relayfile:'))) closeFileTab(path) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('message', onMsg)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('message', onMsg) }
  }, [path])
  if (!path) return null
  const name = path.split('/').pop() ?? path
  const close = () => closeFileTab(path)
  const canToggle = data && ((data.kind === 'sheet' && data.text != null) || (data.kind === 'text' && /\.(md|markdown|mdx)$/i.test(path)))
  const slow = /\.(docx?|pptx?|key|pages|rtf|od[tp])$/i.test(path)
  return (
    <aside role="dialog" aria-modal="false" aria-label={`File ${name}`} className="file-pane" style={{ width: fw, maxWidth: '92vw' }}>
      <Resizer side="left" label="Resize file panel" width={fw} setWidth={setFw} min={360} max={() => Math.min(1300, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 420 : 0))} def={Math.round(window.innerWidth * 0.45)} />
      {tabs.length > 1 && <div className="file-tabs drag" role="tablist" aria-label="Open files">{tabs.map((t) => <span key={t} className={`file-tab nodrag ${t === path ? 'on' : ''}`} role="tab" aria-selected={t === path} title={t}><button type="button" onClick={() => set({ viewer: t })}>{fileIcon(t, false, 13)}<span>{middleTruncate(t.split('/').pop() ?? t, 22)}</span></button><button type="button" className="file-tab-x" aria-label={`Close ${t.split('/').pop()}`} onClick={() => closeFileTab(t)}><X size={11} /></button></span>)}</div>}
      <div className={tabs.length > 1 ? '' : 'drag'} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 8px 8px 14px', borderBottom: '1px solid var(--ln)', minHeight: 48 }}>
          {fileIcon(path, data?.kind === 'dir', 18)}
          <div style={{ minWidth: 0, flexGrow: 1 }}>
            <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={path}>{middleTruncate(path.replace(/^\/Users\/[^/]+/, '~').split('/').slice(0, -1).join('/'), 70)}{data && data.kind !== 'dir' ? ` · ${formatSize(data.size)}` : ''}</div>
          </div>
          {canToggle && <div className="seg" role="radiogroup" aria-label="View">{(['preview', 'source'] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v === 'preview' ? (data.kind === 'sheet' ? 'Table' : 'Preview') : 'Source'}</button>)}</div>}
          <span className="nodrag" style={{ display: 'inline-flex', gap: 2 }}>
          <button type="button" className="ib" title="Copy path" aria-label="Copy path" onClick={() => { void navigator.clipboard.writeText(path); toast('Path copied') }}><Copy size={16} /></button>
          <button type="button" className="ib" title="Open in default app" aria-label="Open in default app" onClick={() => void api.call('openInApp', path)}><ExternalLink size={16} /></button>
          <button type="button" className="ib" title="Show in Finder" aria-label="Show in Finder" onClick={() => void api.call('reveal', path)}><FolderOpen size={16} /></button>
          <button type="button" className="ib" title="Close (Esc)" aria-label="Close" onClick={close}><X size={18} /></button>
          </span>
        </div>
        <div className={data && ['pdf', 'office', 'sheet', 'image', 'media'].includes(data.kind) ? '' : 'scroll'} style={{ flexGrow: 1, minHeight: 0, overflow: data && ['pdf', 'office', 'sheet'].includes(data.kind) ? 'hidden' : 'auto' }}>
          {err && <Fallback path={path} why={err} />}
          {!data && !err && <div className="empty" style={{ paddingTop: '18vh' }}>{slow ? 'Rendering preview…' : 'Loading…'}</div>}
          {data && <Body data={data} path={path} name={name} view={view} />}
        </div>
    </aside>
  )
}
