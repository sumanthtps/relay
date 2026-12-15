import { useEffect, useState } from 'react'
import { File, FileCode, FileImage, FileText, FileJson, Folder, FileSpreadsheet, FileArchive, Copy, ExternalLink, FolderOpen, X } from 'lucide-react'
import { Markdown } from './md'
import { api, getState, set, toast, useStore } from './store'

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|swift|kt|c|h|cpp|cs|php|sh|zsh|sql|css|scss|html|vue|svelte|yml|yaml|toml|ini|lua|r)$/i

export function fileIcon(path: string, isDir = false, size = 16) {
  const p = { size, strokeWidth: 1.9, 'aria-hidden': true as const, style: { flexShrink: 0, color: 'var(--tx2)' } }
  if (isDir) return <Folder {...p} />
  if (/\.(png|jpe?g|gif|webp|svg|ico)$/i.test(path)) return <FileImage {...p} />
  if (/\.json$/i.test(path)) return <FileJson {...p} />
  if (/\.(csv|xlsx?|tsv)$/i.test(path)) return <FileSpreadsheet {...p} />
  if (/\.(zip|tar|gz|tgz|7z)$/i.test(path)) return <FileArchive {...p} />
  if (/\.(md|txt|pdf|docx?|rtf)$/i.test(path)) return <FileText {...p} />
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
  const map: Record<string, string> = { ts: 'ts', tsx: 'tsx', js: 'js', jsx: 'jsx', mjs: 'js', py: 'python', go: 'go', rs: 'rust', rb: 'ruby', sh: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', json: 'json', css: 'css', html: 'html', sql: 'sql', java: 'java', swift: 'swift', kt: 'kotlin', toml: 'toml' }
  return map[ext] ?? ''
}

export function FileViewer() {
  const path = useStore((s) => s.viewer)
  const [data, setData] = useState<Awaited<ReturnType<typeof api.call<'readFile'>>> | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  useEffect(() => {
    setData(null)
    setErr(null)
    if (!path) return
    void api.call('readFile', path).then(setData).catch((e) => setErr((e as Error).message))
  }, [path])
  useEffect(() => {
    if (data?.kind !== 'pdf' || !data.data) return
    const bytes = Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
    setPdfUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [data])
  useEffect(() => {
    if (!path) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && set({ viewer: null })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [path])
  if (!path) return null
  const name = path.split('/').pop() ?? path
  const close = () => set({ viewer: null })
  return (
    <div className="modal-bg" style={{ paddingTop: '5vh' }} onClick={close}>
      <div role="dialog" aria-modal="true" aria-label={`File ${name}`} className="card rise" style={{ width: 'min(1000px, 92vw)', height: '86vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: 'var(--sh)' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px 10px 16px', borderBottom: '1px solid var(--ln)' }}>
          {fileIcon(path, data?.kind === 'dir', 18)}
          <div style={{ minWidth: 0, flexGrow: 1 }}>
            <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={path}>{middleTruncate(path.replace(/^\/Users\/[^/]+/, '~').split('/').slice(0, -1).join('/'), 70)}{data ? ` · ${data.size < 1024 ? `${data.size} B` : data.size < 1048576 ? `${Math.round(data.size / 1024)} KB` : `${(data.size / 1048576).toFixed(1)} MB`}` : ''}</div>
          </div>
          <button type="button" className="ib" title="Copy path" aria-label="Copy path" onClick={() => { void navigator.clipboard.writeText(path); toast('Path copied') }}><Copy size={16} /></button>
          <button type="button" className="ib" title="Open in default app" aria-label="Open in default app" onClick={() => void api.call('openInApp', path)}><ExternalLink size={16} /></button>
          <button type="button" className="ib" title="Show in Finder" aria-label="Show in Finder" onClick={() => void api.call('reveal', path)}><FolderOpen size={16} /></button>
          <button type="button" className="ib" title="Close (Esc)" aria-label="Close" onClick={close}><X size={18} /></button>
        </div>
        <div className="scroll" style={{ flexGrow: 1, minHeight: 0, padding: data?.kind === 'pdf' ? 0 : '14px 18px' }}>
          {err && <div style={{ color: 'var(--bd)' }}>{err}</div>}
          {!data && !err && <div className="empty">Loading…</div>}
          {data?.kind === 'text' && (/\.(md|markdown)$/i.test(path) ? <Markdown text={data.text ?? ''} /> : <Markdown text={'```' + langOf(path) + '\n' + (data.text ?? '').replace(/```/g, '`​``') + '\n```'} />)}
          {data?.kind === 'text' && data.truncated && <div style={{ color: 'var(--wn)', fontSize: 12.5 }}>Showing the first 2 MB.</div>}
          {data?.kind === 'image' && (data.data ? <img src={data.data} alt={name} style={{ maxWidth: '100%', display: 'block', margin: '0 auto' }} /> : <div className="empty">Too large to preview.</div>)}
          {data?.kind === 'pdf' && (pdfUrl ? <embed src={pdfUrl} type="application/pdf" style={{ width: '100%', height: '100%', border: 0 }} /> : <div className="empty">Too large to preview. Open it in the default app.</div>)}
          {data?.kind === 'binary' && <div className="empty">This file can't be previewed. Open it in the default app.</div>}
          {data?.kind === 'dir' && (data.entries ?? []).map((n) => <PathLabel key={n} path={`${path}/${n}`} root={path} />)}
        </div>
      </div>
    </div>
  )
}
