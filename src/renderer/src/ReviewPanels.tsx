import { useRef, useState } from 'react'
import type { ReviewCoverage, ReviewMode } from '../../core/codereview'
import { guidanceTitle } from '../../shared/reviewGuidance'
import { api } from './store'

const coverageLabels = {
  included: 'Included', ignored: 'Ignored', 'size-limit': 'Size limit', 'outside-selection': 'Outside selected files'
} as const

export function Coverage({ files, onFile, onLine }: { files: ReviewCoverage; onFile?: (path: string) => void; onLine?: (path: string, line: number, side: 'LEFT' | 'RIGHT', hunk: number) => void }) {
  const groups = Object.entries(coverageLabels).map(([status, label]) => ({ label, rows: files.filter((file) => file.status === status) }))
  return <div className="cr-coverage">
    {!files.length && <p>No file changes in this scope.</p>}
    {groups.filter(({ rows }) => rows.length).map(({ label, rows }) => {
      const hunks = rows.reduce((n, file) => n + file.hunks, 0)
      return <details key={label}>
        <summary>{label} · {rows.length} {rows.length === 1 ? 'file' : 'files'} · {hunks} {hunks === 1 ? 'hunk' : 'hunks'}</summary>
        <ul>{rows.map((file) => <li key={file.path}>
          {onFile ? <button type="button" className="linkish mono" onClick={() => onFile(file.path)}>{file.path}</button> : <span className="mono">{file.path}</span>}
          {file.ranges?.length ? <details>
            <summary>{file.hunks} {file.hunks === 1 ? 'hunk' : 'hunks'}</summary>
            <ul>{file.ranges.map((range, i) => {
              const label = `−${range.oldLine},${range.oldCount} +${range.newLine},${range.newCount}`
              return <li key={i}>{onLine ? <button type="button" className="linkish mono" onClick={() =>
                onLine(file.path, range.newCount ? range.newLine : range.oldLine, range.newCount ? 'RIGHT' : 'LEFT', i)}>{label}</button> : <span className="mono">{label}</span>}</li>
            })}</ul>
          </details> : <small>{file.hunks} {file.hunks === 1 ? 'hunk' : 'hunks'}</small>}
        </li>)}</ul>
      </details>
    })}
  </div>
}

type PreflightResult = Awaited<ReturnType<typeof api.call<'crPreflight'>>>

export function Preflight({ urls, mode, sessionId, disabled }: { urls: string[]; mode: ReviewMode; sessionId?: string; disabled?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [result, setResult] = useState<PreflightResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = async () => {
    dialog.current?.showModal()
    setResult(null)
    setError('')
    setBusy(true)
    try { setResult(await api.call('crPreflight', urls, mode, sessionId)) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <>
    <button type="button" className="btn gh sm" disabled={disabled || busy || (!sessionId && !urls.length)} onClick={() => void load()}>Preflight</button>
    <dialog className="cr-preview cr-inspect" ref={dialog} aria-label="Review preflight">
      <header><strong>Review preflight</strong><button type="button" className="btn sm" onClick={() => dialog.current?.close()}>Close</button></header>
      {busy && <p role="status">Reading review scope…</p>}
      {error && <p className="cr-error" role="alert">{error}</p>}
      {result && <>
        <Coverage files={result.coverage} />
        <details open><summary>Checklists · {result.checklists.length}</summary>
          {result.checklists.map((c) => <details key={c.id}><summary>{c.name}</summary><ul>{c.items.map((item, i) => <li key={i}>{item}</li>)}</ul></details>)}
        </details>
        <details><summary>Instructions · {(result.instructionEntries?.length ?? 0) + result.rules.length} sources</summary>
          {result.instructionEntries?.map((entry) => <details key={entry.id}><summary>{guidanceTitle(entry)}</summary><p className="cr-rule-text">{entry.text}</p></details>)}
          {result.rules.map(({ path, text }) => <details key={path}><summary className="mono">{path}</summary><p className="cr-rule-text">{text}</p></details>)}
          {!result.rules.length && !result.instructionEntries?.length && <p>No review instructions found.</p>}
        </details>
        <details><summary>Memory · {result.memoryEntries?.length ?? 0} matching notes</summary>
          {result.memoryEntries?.map((entry) => <details key={entry.id}><summary>{guidanceTitle(entry)}</summary><p className="cr-rule-text">{entry.text}</p></details>)}
        </details>
      </>}
    </dialog>
  </>
}

