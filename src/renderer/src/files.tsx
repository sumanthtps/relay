import { useEffect, useState } from 'react'
import { File, FileCode, FileImage, FileText, FileJson, Folder, FileSpreadsheet, FileArchive, FileVideo, FileAudio, Presentation, Copy, ExternalLink, FolderOpen, X } from 'lucide-react'
import { Markdown } from './md'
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
  set({ viewer: path })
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

function TableView({ rows }: { rows: string[][] }) {
  const width = Math.max(0, ...rows.map((r) => r.length))
  const [head, ...body] = rows
  const shown = body.slice(0, 2000)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ fontSize: 12, color: 'var(--tx3)', padding: '8px 14px', borderBottom: '1px solid var(--ln)' }}>{body.length.toLocaleString()} rows · {width} columns{shown.length < body.length ? ` · showing the first ${shown.length.toLocaleString()}` : ''}</div>
      <div className="scroll" style={{ flexGrow: 1, minHeight: 0 }}>
        <table className="ftable">
          <thead><tr><th className="rn" aria-label="Row" />{Array.from({ length: width }, (_, i) => <th key={i} scope="col">{head?.[i] ?? ''}</th>)}</tr></thead>
          <tbody>{shown.map((r, i) => <tr key={i}><td className="rn">{i + 1}</td>{Array.from({ length: width }, (_, j) => <td key={j} title={(r[j] ?? '').length > 40 ? r[j] : undefined}>{r[j] ?? ''}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </div>
  )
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
  if (data.kind === 'table') return view === 'source' ? <div style={{ padding: '14px 18px' }}><Markdown text={'```\n' + (data.text ?? '').replace(/```/g, '`\u200b``') + '\n```'} /></div> : <TableView rows={data.rows} />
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
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && set({ viewer: null })
    const onMsg = (e: MessageEvent) => { if (e.data?.relay === 'escape' && (e.origin === 'null' || String(e.origin).startsWith('relayfile:'))) set({ viewer: null }) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('message', onMsg)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('message', onMsg) }
  }, [path])
  if (!path) return null
  const name = path.split('/').pop() ?? path
  const close = () => set({ viewer: null })
  const canToggle = data && (data.kind === 'table' || (data.kind === 'text' && /\.(md|markdown|mdx)$/i.test(path)))
  const slow = /\.(docx?|pptx?|xlsx?|key|numbers|pages|rtf|od[tsp])$/i.test(path)
  return (
    <div className="modal-bg" style={{ paddingTop: '5vh' }} onClick={close}>
      <div role="dialog" aria-modal="true" aria-label={`File ${name}`} className="card rise" style={{ width: 'min(1100px, 94vw)', height: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: 'var(--sh)' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px 10px 16px', borderBottom: '1px solid var(--ln)' }}>
          {fileIcon(path, data?.kind === 'dir', 18)}
          <div style={{ minWidth: 0, flexGrow: 1 }}>
            <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={path}>{middleTruncate(path.replace(/^\/Users\/[^/]+/, '~').split('/').slice(0, -1).join('/'), 70)}{data && data.kind !== 'dir' ? ` · ${formatSize(data.size)}` : ''}</div>
          </div>
          {canToggle && <div className="seg" role="radiogroup" aria-label="View">{(['preview', 'source'] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v === 'preview' ? (data.kind === 'table' ? 'Table' : 'Preview') : 'Source'}</button>)}</div>}
          <button type="button" className="ib" title="Copy path" aria-label="Copy path" onClick={() => { void navigator.clipboard.writeText(path); toast('Path copied') }}><Copy size={16} /></button>
          <button type="button" className="ib" title="Open in default app" aria-label="Open in default app" onClick={() => void api.call('openInApp', path)}><ExternalLink size={16} /></button>
          <button type="button" className="ib" title="Show in Finder" aria-label="Show in Finder" onClick={() => void api.call('reveal', path)}><FolderOpen size={16} /></button>
          <button type="button" className="ib" title="Close (Esc)" aria-label="Close" onClick={close}><X size={18} /></button>
        </div>
        <div className={data && ['pdf', 'office', 'table', 'image', 'media'].includes(data.kind) ? '' : 'scroll'} style={{ flexGrow: 1, minHeight: 0, overflow: data && ['pdf', 'office', 'table'].includes(data.kind) ? 'hidden' : 'auto' }}>
          {err && <Fallback path={path} why={err} />}
          {!data && !err && <div className="empty" style={{ paddingTop: '18vh' }}>{slow ? 'Rendering preview…' : 'Loading…'}</div>}
          {data && <Body data={data} path={path} name={name} view={view} />}
        </div>
      </div>
    </div>
  )
}
