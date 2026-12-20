import { useEffect, useRef, useState } from 'react'
import { parseDiff, splitDiffByFile } from '../../shared/reviewDiff'
import type { ReviewCoverage, ReviewMode } from '../../core/codereview'
import { isManualFinding } from '../../shared/reviewNotes'
import { guidanceTitle } from '../../shared/reviewGuidance'
import type { Finding, Review } from './ReviewComment'
import { api, safe } from './store'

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

type CheckGroup = Awaited<ReturnType<typeof api.call<'crChecks'>>>[number]
type CheckRun = CheckGroup['runs'][number]
function CheckDetails({ id, group, run, onLine }: { id: string; group: CheckGroup; run: CheckRun; onLine: (path: string, line: number) => void }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.call<'crCheckAnnotations'>>> | null>(null)
  const [loading, setLoading] = useState(false)
  const load = async () => {
    setLoading(true)
    setRows(await safe(api.call('crCheckAnnotations', id, group.target, run.id)))
    setLoading(false)
  }
  return <details>
    <summary>{run.name} · {(run.conclusion ?? run.status).replaceAll('_', ' ')}</summary>
    <div className="cr-check-actions">
      {run.url && <button type="button" className="linkish" onClick={() => void api.call('openExternal', run.url!)}>Open check</button>}
      {!!run.annotationCount && !rows && <button type="button" className="btn sm" disabled={loading} onClick={() => void load()}>{loading ? 'Loading…' : `Load annotations (${run.annotationCount})`}</button>}
    </div>
    {rows?.map((a, i) => <div className="cr-annotation" key={i}>
      <button type="button" className="linkish mono" onClick={() => onLine(a.path, a.start_line)}>{a.path}:{a.start_line}</button>
      {a.title && <strong>{a.title}</strong>}<p>{a.message}</p>
    </div>)}
  </details>
}

export function ReviewChecks({ id, onLine }: { id: string; onLine: (path: string, line: number) => void }) {
  const [checks, setChecks] = useState<CheckGroup[] | null>(null)
  const [loading, setLoading] = useState(false)
  const load = async () => {
    setLoading(true)
    setChecks(await safe(api.call('crChecks', id)))
    setLoading(false)
  }
  const runs = checks?.flatMap((group) => group.runs) ?? []
  const failures = runs.filter((run) => ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(run.conclusion ?? '')).length
  return <details className="cr-evidence-panel" onToggle={(e) => { if (e.currentTarget.open && checks === null && !loading) void load() }}>
    <summary>CI checks{checks && runs.length ? ` · ${failures ? failures + ' failed · ' : ''}${runs.length} total` : ''}</summary>
    <button type="button" className="btn sm" onClick={() => void load()} disabled={loading}>{loading ? 'Loading…' : 'Refresh checks'}</button>
    {checks?.map((group) => <section key={group.target}>
      <strong>{group.target} · <span className="mono">{group.sha.slice(0, 8)}</span></strong>
      {group.error ? <p>Checks unavailable for this commit.</p> : !group.runs.length && <p>No check runs reported for this commit.</p>}
      {group.runs.map((run) => <CheckDetails key={run.id} id={id} group={group} run={run} onLine={onLine} />)}
    </section>)}
    {checks?.length === 0 && <p>This review has no recorded commit.</p>}
  </details>
}

export function useReviewFreshness(r: Review) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.call<'crFreshness'>>> | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [checking, setChecking] = useState(false)
  const enabled = !r.local && r.status === 'done' && !!r.pr.commit
  useEffect(() => {
    if (!enabled) return
    let live = true
    let active = false
    const refresh = async () => {
      if (active) return
      active = true
      setChecking(true)
      try {
        const result = await api.call('crFreshness', r.id)
        if (live) { setRows(result); setUnavailable(result.some((row) => row.unavailable)) }
      } catch {
        if (live) setUnavailable(true)
      } finally {
        active = false
        if (live) setChecking(false)
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 60000)
    return () => { live = false; window.removeEventListener('focus', refresh); window.clearInterval(timer) }
  }, [r.id, enabled])
  const changed = rows?.flatMap((row) => row.head && row.head !== row.reviewed ? [{ ...row, head: row.head }] : []) ?? []
  return { changed, checking, unavailable, moved: new Set(changed.flatMap((row) => row.moved)) }
}

export function compareFindings(previous: Review, current: Review, previousDiff: string, currentDiff: string) {
  const eligible = (c: Finding) => !isManualFinding(c)
  const old = previous.comments.filter(eligible)
  const still: Finding[] = []
  const added: Finding[] = []
  const available = new Set(splitDiffByFile(currentDiff).map((f) => f.path))
  const excluded = new Set(current.coverage?.filter((f) => f.status !== 'included').map((f) => f.path))
  const normalize = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  for (const finding of current.comments.filter(eligible)) {
    const candidates = old.filter((other) => other.file === finding.file && normalize(other.title) === normalize(finding.title))
    const match = candidates.sort((a, b) => Math.abs((a.line ?? 0) - (finding.line ?? 0)) - Math.abs((b.line ?? 0) - (finding.line ?? 0)))[0]
    if (match) { old.splice(old.indexOf(match), 1); still.push(finding) }
    else added.push(finding)
  }
  const outside = old.filter((c) => excluded.has(c.file) || (!!current.mode?.files?.length && !available.has(c.file)))
  const previousFiles = new Map(splitDiffByFile(previousDiff).map((file) => [file.path, file.diff]))
  const currentFiles = new Map(splitDiffByFile(currentDiff).map((file) => [file.path, file.diff]))
  const changed = [...new Set([...previousFiles.keys(), ...currentFiles.keys()])].filter((path) => previousFiles.get(path) !== currentFiles.get(path)).map((path) => ({
    path, before: previousFiles.get(path), after: currentFiles.get(path)
  }))
  return { added, still, removed: old.filter((c) => !outside.includes(c)), outside, changed }
}

export function ReviewComparison({ r, earlier, diff, go, onOpen }: { r: Review; earlier: Review[]; diff: string; go: (file: string, id?: string) => void; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [base, setBase] = useState(r.sourceReviewId && earlier.some((x) => x.id === r.sourceReviewId) ? r.sourceReviewId : earlier[0]?.id ?? '')
  const [before, setBefore] = useState<{ id: string; diff: string } | null>(null)
  useEffect(() => {
    if (!open || !base) return
    let live = true
    void safe(api.call('crDiff', base)).then((result) => { if (live && result !== null) setBefore({ id: base, diff: result }) })
    return () => { live = false }
  }, [open, base])
  const previous = earlier.find((item) => item.id === base)
  const comparison = previous && before?.id === base ? compareFindings(previous, r, before.diff, diff) : null
  return <details className="cr-evidence-panel" onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>Changes since last review</summary>
    {!earlier.length ? <p>Run another review of this target to compare findings and diffs.</p> : <>
      <label className="cr-comparison-select">Compare with<select className="inp" value={base} onChange={(e) => setBase(e.target.value)}>
        {earlier.map((item) => <option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString()}{item.mode?.files?.length ? ' · Selected files' : ''}</option>)}
      </select></label>
      {comparison && previous && <>
        <div className="cr-compare-groups">
          {([
            ['New', comparison.added, false], ['Still open or reported', comparison.still, false],
            ['No longer reported', comparison.removed, true], ['Outside current review scope', comparison.outside, true]
          ] as const).map(([label, rows, old]) => <details key={label}><summary>{label} · {rows.length}</summary>
            {rows.map((c) => <button type="button" className="linkish" key={c.id} onClick={() => old ? onOpen(previous.id) : go(c.file, c.id)}>{c.title} · {c.file}{c.line && `:${c.line}`}</button>)}
          </details>)}
        </div>
        {[r.pr, ...(r.related ?? [])].map((pr) => {
          const prev = [previous.pr, ...(previous.related ?? [])].find((p) => p.url === pr.url)
          return pr.url && prev?.commit && pr.commit && prev.commit !== pr.commit ?
            <button key={pr.url} type="button" className="linkish" onClick={() => void api.call('openExternal', `https://github.com/${pr.owner}/${pr.repo}/compare/${prev.commit}...${pr.commit}`)}>Open intervening diff on GitHub · {pr.repo}#{pr.number}</button> : null
        })}
        <details><summary>Changed diff snapshots · {comparison.changed.length} files</summary>
          {comparison.changed.map(({ path, before, after }) => <details key={path}>
            <summary className="mono">{path}</summary>
            <div className="cr-snapshot-pair">
              <div><strong>Previous</strong><pre>{before ?? 'No change in previous snapshot'}</pre></div>
              <div><strong>Current</strong><pre>{after ?? 'No change in current snapshot'}</pre></div>
            </div>
          </details>)}
        </details>
      </>}
    </>}
  </details>
}

export function changedCodeMatches(files: ReturnType<typeof splitDiffByFile>, query: string) {
  const hits: { path: string; hunk: number; line: number; side: 'LEFT' | 'RIGHT'; text: string }[] = []
  const term = query.trim().toLowerCase()
  if (!term) return hits
  for (const file of files) {
    const hunks = parseDiff(file.diff).get(file.path) ?? []
    for (const [hunk, rows] of hunks.entries()) for (const row of rows) {
      if (row.t === '+' && row.text.toLowerCase().includes(term)) hits.push({ path: file.path, hunk, side: 'RIGHT', line: row.n!, text: row.text })
      if (row.t === '-' && row.text.toLowerCase().includes(term)) hits.push({ path: file.path, hunk, side: 'LEFT', line: row.o!, text: row.text })
      if (hits.length >= 501) return hits
    }
  }
  return hits
}
