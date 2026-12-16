import { navigateGroup } from './navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { engineColor } from './Composer'
import { Markdown } from './md'
import { DiffToolbar, FileDiffCard, useDiffOptions } from './DiffView'
import { Comment, destination, priority, type Finding, type Review } from './ReviewComment'
import { matchPath, splitDiffByFile } from '../../shared/reviewDiff'
import { api, getState, safe, toast, useStore } from './store'

const severities = ['high', 'medium', 'low'] as const
const targetName = (p: Review['pr']) => `${p.owner}/${p.repo}#${p.number}`
const location = (c: Finding) => c.file + (c.line ? `:${c.line}` : '')

function Overview({ r }: { r: Review }) {
  const catalog = useStore((s) => s.catalog)
  const runs = [...r.reviewers, ...(r.consolidator ? [r.consolidator] : [])]
  const prs = [r.pr, ...(r.related ?? [])]
  const [expanded, setExpanded] = useState(true)
  const open = r.comments.filter((c) => !c.resolved && !c.published)
  const verdict = r.status === 'running' ? { label: 'Reviewing', tone: 'run' } : r.status === 'failed' ? { label: 'Review failed', tone: 'bad' } : open.some((c) => c.severity === 'high') ? { label: 'Blocking issues', tone: 'bad' } : open.some((c) => c.severity === 'medium') ? { label: 'Needs changes', tone: 'warn' } : { label: open.length ? 'Minor notes' : 'Looks good', tone: 'ok' }
  const label = (m: string) => catalog.find((x) => x.id === m)?.label ?? m
  return (
    <section className="cr-overview">
      <div className="cr-pr-title">
        <button className="ib sm" aria-label="Toggle review overview" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><I n={expanded ? 'chev' : 'chevr'} /></button>
        {r.pr.title}
        {verdict && <span className={'cr-verdict ' + verdict.tone}>{verdict.label}</span>}
        {r.status === 'running' && <button className="btn sm" onClick={() => void safe(api.call('crStop', r.id))}><I n="stop" />Stop</button>}
      </div>
      {expanded && r.mode && (r.mode.security || r.mode.focus || r.mode.scope || r.mode.rules?.length) && (
        <div className="cr-modes">
          {r.mode.security && <span className="cr-mode sec"><I n="shield" s={12} />Security review</span>}
          {r.mode.scope && r.mode.scope !== 'all' && <span className="cr-mode">{({ unstaged: 'Unstaged changes', staged: 'Staged changes', branch: 'Branch vs base', commit: 'Last commit' } as Record<string, string>)[r.mode.scope]}</span>}
          {r.mode.focus && <span className="cr-mode" title={r.mode.focus}>Focus: {r.mode.focus.slice(0, 60)}</span>}
          {!!r.mode.rules?.length && <span className="cr-mode" title={r.mode.rules.join(', ')}>Rules from {r.mode.rules.length === 1 ? r.mode.rules[0] : r.mode.rules.length + ' AGENTS.md files'}</span>}
        </div>
      )}
      {expanded && r.status === 'done' && (
        <div className="cr-stats">
          <div><b>{prs.reduce((n, p) => n + (p.changedFiles || 0), 0)}</b><span>files · <span className="rv-add">+{prs.reduce((n, p) => n + p.additions, 0)}</span> <span className="rv-del">−{prs.reduce((n, p) => n + p.deletions, 0)}</span></span></div>
          <div><b>{open.length}</b><span>{(['high', 'medium', 'low'] as const).map((sv) => { const n = open.filter((c) => c.severity === sv).length; return n ? <span key={sv} className={'cr-sev-dot ' + sv}>{n} {sv}</span> : null })}{!open.length && 'open findings'}</span></div>
          <div><b>{r.reviewers.filter((x) => x.status === 'done').length}/{r.reviewers.length}</b><span>reviewers finished</span></div>
          {prs.length > 1 && <div><b>{prs.length}</b><span>related PRs</span></div>}
        </div>
      )}
      {expanded && <>
        {prs.map((p) => <div key={p.url} className="cr-pr-meta">
          {r.local ? <span>{p.repo} · Local changes</span> : <button className="linkish" title={p.title} onClick={() => void api.call('openExternal', p.url)}>{targetName(p)}<I n="link" /></button>}
          {p !== r.pr && <span>{p.title}</span>}
          {p.author && <span>{p.author}</span>}
          {p.head && <span className="mono">{p.head}{p.base && ` → ${p.base}`}</span>}
          {!!p.changedFiles && (prs.length > 1 || r.status !== 'done') && <span>{p.changedFiles} file{p.changedFiles === 1 ? '' : 's'} <span className="rv-add">+{p.additions}</span><span className="rv-del">−{p.deletions}</span></span>}
        </div>)}
        {r.summary && <div className="cr-summary"><Markdown text={r.summary} /></div>}
        <div className="cr-runs"><span className="cr-runs-label">Reviewed by</span>
          {runs.map((x, i) => {
            const model = catalog.find((m) => m.id === x.model)
            const u = x.usage
            const tokens = u ? u.inputTokens + u.outputTokens + u.cacheWriteTokens : 0
            return <span key={i} className={`cr-run ${x.status}`} title={x.error ?? `${x.effort} effort · ${tokens.toLocaleString()} tokens · ${x.seconds}s`}>
              {x.status === 'running' ? <span className="pc-ic spin" /> : <I n={x.status === 'failed' ? 'x' : x === r.consolidator ? 'threads' : 'check'} color={engineColor(model?.engine ?? 'claude')} />}
              {model?.label ?? x.model}{x === r.consolidator ? ' merge' : x.status === 'done' ? ` · ${x.found}` : ''}
              {u && ` · ${tokens >= 1000 ? (tokens / 1000).toFixed(1) + 'k' : tokens}`}
            </span>
          })}
        </div>
        {r.contextUsed?.truncated && <div className="cr-error">Some changes were too large to include in this review.</div>}
        {r.history && <details className="cr-history">
          <summary>{r.history.lookups.reduce((n, l) => n + l.checked.length, 0)} related PRs checked · {r.history.sources.length} comments used{r.history.lookups.some((x) => x.partial) && ' · Partial history'}</summary>
          <div className="scroll">
            {r.history.lookups.map((l, i) => <div key={i}><b>{l.repo}</b> · {l.area} · {l.checked.length} related out of {l.scanned} scanned{l.partial && ' · Some GitHub requests failed'}</div>)}
            {r.history.sources.map((s, i) => {
              const label = `${s.source} · ${s.repo}${s.number ? '#' + s.number : ''} · ${s.path || 'Discussion'}`
              return s.url ? <button key={i} className="linkish" onClick={() => void api.call('openExternal', s.url!)}>{label}<I n="link" /></button> : <div key={i}>{label}</div>
            })}
          </div>
        </details>}
        {r.contextUsed && (r.contextUsed.instructions || r.contextUsed.memories > 0) && <div className="crs-hint">{r.contextUsed.instructions ? 'Custom instructions · ' : ''}{r.contextUsed.memories} saved notes used</div>}
        {runs.map((x, i) => x.error && <div key={i} className="cr-error"><b>{label(x.model)}</b> could not review: {x.error.replace(/\s*\(?https?:\S+/g, '').slice(0, 160)}</div>)}
      </>}
      {r.status === 'running' && <div className="cr-stage" role="status"><span className="pc-ic spin" />{r.stage}<span>{r.reviewers.filter((x) => x.status !== 'running').length}/{r.reviewers.length} finished</span></div>}
      {r.status === 'failed' && <div className="cr-error" role="alert">{r.error}</div>}
    </section>
  )
}

function PublishBar({ r, eligible, chosen, toggleAll }: { r: Review; eligible: Finding[]; chosen: Finding[]; toggleAll: () => void }) {
  const [event, setEvent] = useState<'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'>('COMMENT')
  const [summary, setSummary] = useState(r.summary)
  const [channel, setChannel] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const targets = [r.pr, ...(r.related ?? [])].filter((p) => !r.related?.length || chosen.some((c) => destination(r, c) === p))
  const publish = async () => {
    setBusy(true)
    const url = await safe(api.call('crPublishAll', r.id, event, chosen.map((c) => c.id), summary))
    setBusy(false)
    if (url) { dialog.current?.close(); toast('Review posted') }
  }
  const share = async () => {
    if (!confirm(`Post the review summary to ${channel.trim()} on Slack?`)) return
    setBusy(true)
    if (await safe(api.call('crShareSlack', r.id, channel))) toast('Shared to Slack')
    setBusy(false)
  }
  return (
    <footer className="cr-publish">
      <div className="cr-share">
        <ConnectorIcon name="slack" size={17} />
        <input className="inp" placeholder="#channel" aria-label="Slack channel" value={channel} onChange={(e) => setChannel(e.target.value)} />
        <button className="btn gh sm" disabled={busy || !channel.trim()} onClick={() => void share()}>Share</button>
      </div>
      {!r.local && <>
        {r.reviewUrl && <button className="linkish" onClick={() => void api.call('openExternal', r.reviewUrl!)}>Posted review<I n="link" /></button>}
        {!!eligible.length && <button className="linkish" onClick={toggleAll}>{chosen.length === eligible.length ? 'Clear selection' : 'Select all'}</button>}
        <button className="btn cr-primary" disabled={busy || !targets.length} onClick={() => dialog.current?.showModal()}>Preview review ({chosen.length})<I n="chevr" /></button>
        <dialog ref={dialog} className="cr-preview" aria-label="Publish review" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { if (busy) e.preventDefault() }}>
          <div className="cr-pr-title">Publish review<button className="ib" aria-label="Close preview" disabled={busy} onClick={() => dialog.current?.close()}><I n="x" /></button></div>
          <div className="seg" role="radiogroup" onKeyDown={navigateGroup} aria-label="Review type">
            {([['COMMENT', 'Comment'], ['APPROVE', 'Approve'], ['REQUEST_CHANGES', 'Request changes']] as const).map(([v, l]) => <button key={v} role="radio" aria-checked={event === v} tabIndex={event === v ? 0 : -1} className={event === v ? 'on' : ''} onClick={() => setEvent(v)}>{l}</button>)}
          </div>
          <label>Summary for {targets.length > 1 ? 'each pull request' : 'GitHub'}
            <textarea className="inp" rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </label>
          {targets.map((p) => <section key={p.url}>
            <strong>{targetName(p)}</strong>
            {chosen.filter((c) => destination(r, c) === p).map((c) => <details key={c.id}>
              <summary><span className={`cr-priority ${c.severity}`}>{priority(c)}</span> {c.title} <span className="mono">{location(c)}</span></summary>
              <Markdown text={c.detail} />{c.suggestion && <Markdown text={`**Suggestion** ${c.suggestion}`} />}
            </details>)}
          </section>)}
          <div className="cr-comp-row">
            <span>Posts as you on GitHub</span>
            <button className="btn pr" disabled={busy || !targets.length || (event !== 'APPROVE' && !summary.trim() && !chosen.length)} onClick={() => void publish()}>{busy ? 'Posting…' : `Publish review (${chosen.length})`}</button>
          </div>
        </dialog>
      </>}
    </footer>
  )
}

export function ReviewWorkspace({ r, compact }: { r: Review; compact: boolean }) {
  const [diff, setDiff] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (r.status !== 'done') return
    let live = true
    void safe(api.call('crDiff', r.id)).then((text) => {
      if (!live) return
      setDiff(text ?? '')
      // Avoid mounting thousands of rows from generated files on first paint.
      if (text && text.length > 100_000) {
        const chunks = splitDiffByFile(text)
        const paths = chunks.map((f) => f.path)
        const annotated = new Set(r.comments.map((c) => matchPath(paths, c.file)))
        setClosed(new Set(chunks.filter((f, i) => !annotated.has(f.path) && (i >= 3 || f.diff.length > 100_000)).map((f) => f.path)))
      }
    })
    return () => { live = false }
  }, [r.id, r.status, attempt])
  const [opts, setOpts] = useDiffOptions()
  const [closed, setClosed] = useState(new Set<string>())
  const [viewedFiles, setViewedFiles] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('thunder:viewed:' + r.id) ?? '[]')) } catch { return new Set() } })
  const [excluded, setExcluded] = useState(new Set<string>())
  const [onlyCommented, setOnly] = useState(true)
  const [nav, setNav] = useState<boolean | null>(null)
  const [tab, setView] = useState<'findings' | 'files' | null>(null)
  const view = tab ?? (r.comments.length ? 'findings' : 'files')
  const showNav = nav ?? !compact
  const [query, setQuery] = useState('')
  const [severity, setSeverity] = useState('')
  const [state, setState] = useState('all')
  const [active, setActive] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const chunks = useMemo(() => splitDiffByFile(diff ?? ''), [diff])

  const { groups, paths } = useMemo(() => {
    const names = chunks.map((f) => f.path)
    const groups = new Map<string, Finding[]>()
    const paths = new Map<string, string>()
    for (const c of r.comments) {
      const path = matchPath(names, c.file) ?? ''
      paths.set(c.id, path)
      if (!groups.has(path)) groups.set(path, [])
      groups.get(path)!.push(c)
    }
    return { groups, paths }
  }, [chunks, r.comments])
  const orphan = groups.get('') ?? []
  const eligible = r.comments.filter((c) => !c.resolved && !c.published && destination(r, c))
  const chosen = eligible.filter((c) => !excluded.has(c.id))
  const selected = new Set(chosen.map((c) => c.id))
  const toggle = (id: string, include: boolean) => setExcluded((prev) => {
    const next = new Set(prev)
    if (include) next.delete(id)
    else next.add(id)
    return next
  })
  const filterFiles = !!r.comments.length && onlyCommented
  const visible = chunks.filter((f) => !filterFiles || groups.has(f.path))
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase())
  const findings = r.comments.filter((c) => (!severity || c.severity === severity)
    && (state === 'all' || (state === 'open' ? !c.resolved : state === 'resolved' ? c.resolved : c.published))
    && matches(`${location(c)} ${c.title} ${c.detail} ${c.reviewers.join(' ')}`))
  const fileList = chunks.filter((f) => matches(f.path))
  const jump = (path: string, id?: string) => {
    if (!id && !groups.has(path)) setOnly(false)
    setClosed((s) => { const next = new Set(s); next.delete(path); return next })
    setActive(id ?? path)
    if (compact) setNav(false)
    requestAnimationFrame(() => {
      const el = body.current?.querySelector<HTMLElement>(id ? `[data-finding="${CSS.escape(id)}"]` : `[data-path="${CSS.escape(path)}"]`)
      el?.scrollIntoView({ block: id ? 'center' : 'start', inline: 'nearest' })
      body.current?.querySelector('.cr-index [aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    })
  }
  const step = (delta: number) => {
    if (!findings.length || diff === null) return
    const index = findings.findIndex((c) => c.id === active)
    const c = findings[((index < 0 && delta < 0 ? 0 : index) + delta + findings.length) % findings.length]!
    jump(paths.get(c.id)!, c.id)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || getState().settingsOpen || getState().palette || document.querySelector('dialog[open],.reading .cr-side')) return
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable],[role="listbox"]')) return
      if (e.key === 'j' || e.key === 'k') { e.preventDefault(); step(e.key === 'j' ? 1 : -1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    const el = body.current?.querySelector(`[data-finding="${CSS.escape(active)}"]`)
    el?.classList.add('target')
    return () => el?.classList.remove('target')
  }, [active, closed, opts, r.comments])
  if (r.status !== 'done') return <div className="cr-main scroll"><Overview r={r} /></div>
  const collapsed = visible.length > 0 && visible.every((f) => closed.has(f.path))
  return (
    <div ref={body} className={`cr-work ${showNav ? 'with-nav' : 'no-nav'}`}>
      <nav className="cr-index" aria-label="Review navigator">
        <div className="cr-tabs">
          <button aria-pressed={view === 'findings'} onClick={() => setView('findings')}>Findings <span>{r.comments.length}</span></button>
          <button aria-pressed={view === 'files'} onClick={() => setView('files')}>Files <span>{chunks.length}</span></button>
          <button className="ib sm" aria-label="Close navigator" onClick={() => setNav(false)}><I n="x" /></button>
        </div>
        <label className="cr-search"><I n="search" /><input type="search" aria-label="Search review" placeholder={view === 'files' ? 'Find a file' : 'Find an issue or path'} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        {view === 'findings' && <>
          <div className="cr-counts">{severities.map((s) => <button key={s} className={`cr-priority ${s}`} aria-pressed={severity === s} onClick={() => setSeverity(severity === s ? '' : s)}>{r.comments.filter((c) => c.severity === s).length} {s}</button>)}</div>
          <select aria-label="Finding status" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="all">All findings</option><option value="open">Open</option><option value="resolved">Resolved</option><option value="posted">Published</option>
          </select>
        </>}
        <div className="scroll">
          {view === 'findings' ? findings.map((c) => <button className={`cr-jump sev-${c.severity}${c.resolved || c.published ? ' quiet' : ''}`} key={c.id} aria-current={active === c.id} onClick={() => jump(paths.get(c.id)!, c.id)}>
            <span className={`cr-priority ${c.severity}`}>{priority(c)}</span>
            <span>{c.title}<small title={location(c)}>{c.resolved ? 'Resolved · ' : c.published ? 'Posted · ' : ''}{location(c)}</small></span>
          </button>) : fileList.map((f) => <button key={f.path} className="cr-jump" aria-current={active === f.path} onClick={() => jump(f.path)}>
            <I n="doc" /><span>{f.path.split('/').pop()}<small title={f.path}>{f.path}</small></span><span>{groups.get(f.path)?.length}</span>
          </button>)}
          {!(view === 'findings' ? findings : fileList).length && <div className="cr-none">No {view} to show</div>}
        </div>
      </nav>
      <button className="cr-shade" aria-label="Dismiss navigator" onClick={() => setNav(false)} />
      <div className="cr-reading">
        <div className="cr-tools">
          <button className="ib" aria-label="Toggle navigator" title="Toggle navigator" aria-expanded={showNav} onClick={() => setNav(!showNav)}><I n="sidebar" /></button>
          <DiffToolbar opts={opts} setOpts={setOpts} right={<>
            {r.comments.length > 0 && <label className="dv-opt"><input type="checkbox" checked={filterFiles} onChange={(e) => setOnly(e.target.checked)} />Only files with comments</label>}
            {!!visible.length && <button className="ib sm" title={collapsed ? 'Expand all files' : 'Collapse all files'} aria-label={collapsed ? 'Expand all files' : 'Collapse all files'} onClick={() => setClosed(new Set(collapsed ? [] : visible.map((f) => f.path)))}><I n={collapsed ? 'expand' : 'shrink'} /></button>}
          </>} />
        </div>
        <div className="cr-main scroll">
          <Overview r={r} />
          {!r.comments.length && <div className="cr-clear"><I n="check" />No problems found.</div>}
          {diff === null && <div className="cr-none">Loading changes…</div>}
          {diff === '' && <div className="cr-none">Diff unavailable. <button className="linkish" onClick={() => { setDiff(null); setAttempt(attempt + 1) }}>Retry</button></div>}
          {visible.map((f) => <FileDiffCard key={f.path} {...f} review={r} comments={groups.get(f.path) ?? []} opts={opts}
            open={!closed.has(f.path)} toggle={() => setClosed((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n })}
            loadFile={() => api.call('crFile', r.id, f.path)} selected={selected} onSelect={toggle}
            viewed={viewedFiles.has(f.path)} onViewed={(v) => { const n = new Set(viewedFiles); if (v) n.add(f.path); else n.delete(f.path); setViewedFiles(n); localStorage.setItem('thunder:viewed:' + r.id, JSON.stringify([...n])); if (v) setClosed((s) => new Set(s).add(f.path)) }} />)}
          {diff !== null && orphan.length > 0 && <div className="cr-none">Other comments</div>}
          {diff !== null && orphan.map((c) => <Comment key={c.id} r={r} c={c} files={new Map()} selected={selected.has(c.id)} onSelect={(v) => toggle(c.id, v)} />)}
        </div>
        <div className="cr-bottom">
          {!!r.comments.length && <div className="cr-step">
            <button className="ib sm" aria-label="Previous finding" title="Previous finding (K)" disabled={!findings.length} onClick={() => step(-1)}><I n="send" /></button>
            <button className="ib sm" aria-label="Next finding" title="Next finding (J)" disabled={!findings.length} onClick={() => step(1)}><I n="down" /></button>
            <span>{r.comments.filter((c) => !c.resolved).length} open</span>
          </div>}
          <PublishBar r={r} eligible={eligible} chosen={chosen} toggleAll={() => setExcluded(new Set(chosen.length === eligible.length ? eligible.map((c) => c.id) : []))} />
        </div>
      </div>
    </div>
  )
}
