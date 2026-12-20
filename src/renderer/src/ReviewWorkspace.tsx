import { navigateGroup } from './navigation'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { engineColor } from './Composer'
import { Markdown } from './md'
import { DiffToolbar, FileDiffCard, useDiffOptions } from './DiffView'
import { Comment, CommentDrafts, destination, isOpenFinding, priority, type Finding, type Review } from './ReviewComment'
import { Coverage, ReviewChecks, ReviewComparison, changedCodeMatches, useReviewFreshness } from './ReviewPanels'
import type { ReviewMemory } from '../../core/codereview'
import { diffOutline, matchPath, parseDiff, splitDiffByFile, type DiffAnchor } from '../../shared/reviewDiff'
import { githubCommentBody } from '../../shared/githubReviewMarkdown'
import { isManualFinding } from '../../shared/reviewNotes'
import { copyReviewText, ReviewToolDialog, reviewReport } from './ReviewTools'
import { api, getState, safe, toast, useStore } from './store'

const severities = ['high', 'medium', 'low'] as const
const targetName = (p: Review['pr']) => `${p.owner}/${p.repo}#${p.number}`
function location(c: Finding) {
  if (c.originalNote !== undefined && c.line === null) return 'General comment'
  if (c.anchor && (c.anchor.side === 'LEFT' || c.anchor.start !== c.anchor.end)) {
    const lines = c.anchor.start === c.anchor.end ? `line ${c.anchor.end}` : `lines ${c.anchor.start}–${c.anchor.end}`
    return `${c.file} · ${c.anchor.side === 'LEFT' ? 'old' : 'new'} ${lines}`
  }
  return c.file + (c.line ? `:${c.line}` : '')
}

type Remember = (note: ReviewMemory) => void

function History({ r, onRemember }: { r: Review; onRemember?: Remember }) {
  const { lookups, sources, checks } = r.history!
  const count = new Set(lookups.flatMap((l) => l.checked.map((n) => l.repo.toLowerCase() + '#' + n))).size
  return <details className="cr-history">
    <summary>{checks?.length ? `${checks.length} history-based check${checks.length === 1 ? '' : 's'} · ` : ''}
      {count} related PR{count === 1 ? '' : 's'} checked · {sources.length} comment{sources.length === 1 ? '' : 's'} used{lookups.some((x) => x.partial) && ' · Partial history'}</summary>
    {!!checks?.length && <div className="cr-lessons">
      <strong>How reviewers used previous feedback</strong>
      {checks.map(({ sourceId, file, check }, i) => {
        const source = sources[sourceId - 1]
        if (!source) return null
        const label = source.repo + (source.number ? '#' + source.number : ' · Local')
        return <div key={i}>
          <div>{check}</div>
          <div className="cr-evidence">
            {source.url ? <button className="linkish" onClick={() => void api.call('openExternal', source.url!)}>{label}<I n="link" /></button> : <span>{label}</span>}
            <span className="mono" title={file}>{file}</span>
            {onRemember && <button className="btn sm" onClick={() => onRemember({
              id: crypto.randomUUID(), text: check, on: true, scope: r.local?.github || r.local?.cwd || source.repo,
              area: source.area === 'other' ? undefined : source.area, origin: 'custom',
              source: { reviewId: r.id, label, file, url: source.url }
            })}><I n="plus" />Add to memory</button>}
          </div>
        </div>
      })}
    </div>}
    <div className="scroll">
      {lookups.map((l, i) => <div key={i}>
        <b>{l.repo}</b> · {l.area} · {l.checked.length} related out of {l.scanned} scanned{l.partial && ' · Some GitHub requests failed'}
        {l.checked.length > 0 && <details className="cr-checked">
          <summary>View checked pull requests</summary>
          <div>{l.checked.map((n) => <button key={n} className="linkish" onClick={() => void api.call('openExternal', `https://github.com/${l.repo}/pull/${n}`)}>#{n}</button>)}</div>
        </details>}
      </div>)}
      {sources.map((s, i) => {
        const label = `${s.source} · ${s.repo}${s.number ? '#' + s.number : ''} · ${s.path || 'Discussion'}`
        return s.url ? <button key={i} className="linkish" onClick={() => void api.call('openExternal', s.url!)}>{label}<I n="link" /></button> : <div key={i}>{label}</div>
      })}
    </div>
  </details>
}

function reviewVerdict(r: Review) {
  if (r.status === 'running') return { label: 'Reviewing', tone: 'run' }
  if (r.status === 'failed') return { label: 'Review failed', tone: 'bad' }
  const unresolved = r.comments.filter((c) => !c.resolved && !isManualFinding(c) && c.disposition !== 'false-positive')
  if (unresolved.some((c) => c.severity === 'high')) return { label: 'Blocking issues', tone: 'bad' }
  if (unresolved.some((c) => c.severity === 'medium')) return { label: 'Needs changes', tone: 'warn' }
  if (r.contextUsed?.truncated || r.reviewers.some((x) => x.status === 'failed') || r.consolidator?.status === 'failed') {
    return { label: 'Partial review', tone: 'warn' }
  }
  if (unresolved.length) return { label: 'Minor notes', tone: 'ok' }
  if (r.comments.some((c) => isManualFinding(c) && isOpenFinding(c))) return { label: 'Review ready', tone: 'ok' }
  return { label: r.comments.some((c) => !isManualFinding(c)) ? 'All resolved' : 'Looks good', tone: 'ok' }
}

function Overview({ r, onRemember }: { r: Review; onRemember?: Remember }) {
  const catalog = useStore((s) => s.catalog)
  const runs = [...r.reviewers, ...(r.consolidator ? [r.consolidator] : [])]
  const prs = [r.pr, ...(r.related ?? [])]
  const [expanded, setExpanded] = useState(true)
  const open = r.comments.filter(isOpenFinding)
  const verdict = reviewVerdict(r)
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
        {r.history && <History r={r} onRemember={onRemember} />}
        {r.contextUsed && (r.contextUsed.instructions || r.contextUsed.memories > 0) && <div className="crs-hint">{r.contextUsed.instructions ? 'Custom instructions · ' : ''}{r.contextUsed.memories} saved {r.contextUsed.memories === 1 ? 'note' : 'notes'} used</div>}
        {runs.map((x, i) => x.error && <div key={i} className="cr-error"><b>{label(x.model)}</b> could not review: {x.error.replace(/\s*\(?https?:\S+/g, '').slice(0, 160)}</div>)}
      </>}
      {r.status === 'running' && <div className="cr-stage" role="status"><span className="pc-ic spin" />{r.stage}<span>{r.reviewers.filter((x) => x.status !== 'running').length}/{r.reviewers.length} finished</span></div>}
      {r.status === 'failed' && <div className="cr-error" role="alert">{r.error}</div>}
    </section>
  )
}

type ReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'
type PublishDraft = { event: ReviewEvent; summary?: string; excluded: string[] }
type NavigatorTab = 'findings' | 'files' | 'code'
type FindingOrder = 'priority' | 'file' | 'agreement'
type ReadingPosition = { tab: NavigatorTab | null; active: string; order: FindingOrder; onlyCommented: boolean }
type ReviewJump = { path: string; id?: string; line?: number; side?: DiffAnchor['side']; hunk?: number }
const positionKey = (id: string) => 'thunder:review-position:' + id
function reviewPosition(id: string): ReadingPosition {
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey(id)) ?? 'null')
    if (saved) return { tab: saved.tab, active: saved.active ?? '', order: saved.order ?? 'priority', onlyCommented: !!saved.onlyCommented }
  } catch { }
  return { tab: null, active: '', order: 'priority', onlyCommented: false }
}
const publishDraftKey = (id: string) => 'thunder:publish-draft:' + id
function readPublishDraft(id: string): PublishDraft {
  try { return JSON.parse(localStorage.getItem(publishDraftKey(id)) ?? 'null') ?? { event: 'COMMENT', excluded: [] } }
  catch { return { event: 'COMMENT', excluded: [] } }
}

function PublishBar({ r, eligible, chosen, toggleAll, draft, updateDraft, stale }: { r: Review; eligible: Finding[]; chosen: Finding[]; toggleAll: () => void; draft: PublishDraft; updateDraft: (patch: Partial<PublishDraft>) => void; stale: boolean }) {
  const { event } = draft
  const summary = draft.summary ?? r.summary
  const [channel, setChannel] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const slack = useRef<HTMLDialogElement>(null)
  const targets = chosen.length ? [r.pr, ...(r.related ?? [])].filter((p) => chosen.some((c) => destination(r, c) === p)) : [r.pr]
  const publish = async () => {
    setBusy(true)
    const url = await safe(api.call('crPublishAll', r.id, event, chosen.map((c) => c.id), summary))
    setBusy(false)
    if (url) { updateDraft({ event: 'COMMENT', summary: undefined, excluded: [] }); dialog.current?.close(); toast('Review posted') }
  }
  const share = async () => {
    if (!confirm(`Post the review summary to ${channel.trim()} on Slack?`)) return
    setBusy(true)
    if (await safe(api.call('crShareSlack', r.id, channel))) { slack.current?.close(); toast('Shared to Slack') }
    setBusy(false)
  }
  return (
    <footer className="cr-publish">
      <div className="cr-share">
        <button type="button" className="btn gh sm" disabled={busy} aria-label="Copy review as Markdown" onClick={() => copyReviewText(reviewReport(r), 'Review copied as Markdown')}><I n="copy" s={13} />Copy report</button>
        <button type="button" className="ib sm" disabled={busy} title="Share to Slack" aria-label="Share to Slack" onClick={() => slack.current?.showModal()}><ConnectorIcon name="slack" size={16} /></button>
        <dialog ref={slack} className="cr-preview" aria-label="Share to Slack" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { if (busy) e.preventDefault() }}>
          <div className="cr-pr-title">Share review to Slack<button type="button" className="ib" aria-label="Close Slack sharing" disabled={busy} onClick={() => slack.current?.close()}><I n="x" /></button></div>
          <form className="cr-slack-form" onSubmit={(e) => { e.preventDefault(); if (!busy && channel.trim()) void share() }}>
            <label>Slack channel<input className="inp" placeholder="#channel" aria-label="Slack channel" value={channel} onChange={(e) => setChannel(e.target.value)} disabled={busy} /></label>
            <button type="submit" className="btn pr sm" disabled={busy || !channel.trim()}>{busy ? 'Sharing…' : 'Share'}</button>
          </form>
        </dialog>
      </div>
      {!r.local && <>
        {r.reviewUrl && <button className="linkish" onClick={() => void api.call('openExternal', r.reviewUrl!)}>Posted review<I n="link" /></button>}
        {!!eligible.length && <button className="linkish" onClick={toggleAll}>{chosen.length === eligible.length ? 'Clear selection' : 'Select all'}</button>}
        <button className="btn cr-primary" disabled={busy || !targets.length} onClick={() => dialog.current?.showModal()}>Preview review ({chosen.length})<I n="chevr" /></button>
        <dialog ref={dialog} className="cr-preview" aria-label="Publish review" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { if (busy) e.preventDefault() }}>
          <div className="cr-pr-title">Publish review<button className="ib" aria-label="Close preview" disabled={busy} onClick={() => dialog.current?.close()}><I n="x" /></button></div>
          <div className="seg" role="radiogroup" onKeyDown={navigateGroup} aria-label="Review type">
            {([['COMMENT', 'Comment'], ['APPROVE', 'Approve'], ['REQUEST_CHANGES', 'Request changes']] as const).map(([v, l]) => <button key={v} role="radio" aria-checked={event === v} tabIndex={event === v ? 0 : -1} className={event === v ? 'on' : ''} onClick={() => updateDraft({ event: v })}>{l}</button>)}
          </div>
          <label>Summary for {targets.length > 1 ? 'each pull request' : 'GitHub'}
            <textarea className="inp" rows={4} value={summary} onChange={(e) => updateDraft({ summary: e.target.value })} />
          </label>
          {targets.map((p) => <section key={p.url}>
            <strong>{targetName(p)}</strong>
            {chosen.filter((c) => destination(r, c) === p).map((c) => <details key={c.id}>
              <summary>{isManualFinding(c) ? <span className="cr-chip">Your comment</span> : <span className={`cr-priority ${c.severity}`}>{priority(c)}</span>} {c.title} <span className="mono">{location(c)}</span></summary>
              <div className="cr-github-comment-preview"><Markdown text={githubCommentBody(c)} /></div>
            </details>)}
          </section>)}
          <div className="cr-comp-row">
            <span>{stale ? 'Run again before publishing. The PR revision changed.' : event !== 'APPROVE' && !summary.trim() ? 'Add a summary for GitHub.' : 'Posts as you on GitHub'}</span>
            <button className="btn pr" disabled={stale || busy || !targets.length || (event !== 'APPROVE' && !summary.trim())} onClick={() => void publish()}>{busy ? 'Posting…' : `Publish review (${chosen.length})`}</button>
          </div>
        </dialog>
      </>}
    </footer>
  )
}

export function ReviewWorkspace({ r, compact, onRemember, earlier, onOpen, onRerun, busy }: {
  r: Review; compact: boolean; onRemember: Remember; earlier: Review[]; onOpen: (id: string) => void
  onRerun: (files?: string[]) => Promise<void>; busy: boolean
}) {
  const [focused, setFocused] = useState(false)
  const [saved] = useState(() => reviewPosition(r.id))
  const [drafts] = useState(() => new Map())
  const reader = useRef<HTMLDivElement>(null)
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
  const [publishDraft, setPublishDraft] = useState(() => readPublishDraft(r.id))
  useEffect(() => {
    const key = publishDraftKey(r.id)
    if (publishDraft.event === 'COMMENT' && publishDraft.summary === undefined && !publishDraft.excluded.length) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(publishDraft))
  }, [r.id, publishDraft])
  const updateDraft = (patch: Partial<PublishDraft>) => setPublishDraft((prev) => ({ ...prev, ...patch }))
  const [onlyCommented, setOnly] = useState(saved.onlyCommented)
  const [unviewed, setUnviewed] = useState(false)
  const [fileSelection, setFileSelection] = useState(new Set<string>())
  const [selectFiles, setSelectFiles] = useState(false)
  const [outline, setOutline] = useState(false)
  const [evidence, setEvidence] = useState(false)
  const [evidenceWidth, setEvidenceWidth] = useState(340)
  const [inlineDraft, setInlineDraft] = useState<{ path: string; first: number; anchor: DiffAnchor; body: string } | null>(null)
  const [savingInline, setSavingInline] = useState(false)
  const [nav, setNav] = useState<boolean | null>(null)
  const [tab, setView] = useState<NavigatorTab | null>(saved.tab)
  const view = tab ?? (r.comments.length ? 'findings' : 'files')
  const showNav = nav ?? !compact
  const [query, setQuery] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [codeQuery, setCodeQuery] = useState('')
  const [severity, setSeverity] = useState('')
  const [state, setState] = useState('all')
  const [active, setActive] = useState(saved.active)
  const [order, setOrder] = useState<FindingOrder>(saved.order)
  const [tool, setTool] = useState<'jump' | 'keys' | null>(null)
  const [pendingJump, setPendingJump] = useState<ReviewJump | null>(null)
  const restored = useRef(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const chunks = useMemo(() => splitDiffByFile(diff ?? ''), [diff])
  const hits = useMemo(() => view === 'code' ? changedCodeMatches(chunks, codeQuery) : [], [chunks, codeQuery, view])
  const freshness = useReviewFreshness(r)
  const stale = freshness.changed.length > 0
  const sideBySide = evidence && !compact && !focused
  useEffect(() => {
    if (r.status === 'done') localStorage.setItem(positionKey(r.id), JSON.stringify({ tab, active, order, onlyCommented }))
  }, [r.id, r.status, tab, active, order, onlyCommented])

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
  const eligible = r.comments.filter((c) => isOpenFinding(c) && destination(r, c))
  const excluded = new Set(publishDraft.excluded)
  const chosen = eligible.filter((c) => !excluded.has(c.id))
  const selected = new Set(chosen.map((c) => c.id))
  const toggle = (id: string, include: boolean) => setPublishDraft((prev) => {
    const next = new Set(prev.excluded)
    if (include) next.delete(id)
    else next.add(id)
    return { ...prev, excluded: [...next] }
  })
  const findings = r.comments.filter((c) => (!severity || (c.severity === severity && !isManualFinding(c)))
    && (state === 'all' || (state === 'open' ? isOpenFinding(c) : state === 'resolved' ? c.resolved : state === 'posted' ? c.published : c.disposition === state))
    && `${location(c)} ${c.title} ${c.detail} ${c.reviewers.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))
  findings.sort((a, b) => {
    if (order === 'file') return a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0)
    if (order === 'agreement') return b.reviewers.length - a.reviewers.length || (b.confidence ?? 0) - (a.confidence ?? 0)
    return priority(a).localeCompare(priority(b))
  })
  const hasFilters = !!(query.trim() || severity || state !== 'all')
  const shownIds = view === 'findings' && hasFilters ? new Set(findings.map((c) => c.id)) : null
  const displayed = (path: string) => (groups.get(path) ?? []).filter((c) => !shownIds || shownIds.has(c.id))
  const orphan = displayed('')
  const filterFiles = !!r.comments.length && onlyCommented
  const visible = chunks.filter((f) => (!(filterFiles || shownIds) || displayed(f.path).length) && (!unviewed || !viewedFiles.has(f.path)))
  const matchesToPublish = eligible.filter((c) => findings.includes(c))
  const updateSelection = (items: Finding[], include: boolean) => setPublishDraft((prior) => {
    const excluded = new Set(prior.excluded)
    for (const c of items) if (include) excluded.delete(c.id); else excluded.add(c.id)
    return { ...prior, excluded: [...excluded] }
  })
  const completed = r.comments.filter((c) => !isOpenFinding(c)).length
  const current = findings.find((c) => c.id === active) ?? findings.find(isOpenFinding) ?? findings[0]
  const currentIndex = findings.indexOf(current)
  const currentPath = current && paths.get(current.id)
  const snippet = useMemo(() => parseDiff(focused && currentPath ? chunks.find((f) => f.path === currentPath)?.diff ?? '' : ''), [focused, currentPath, chunks])
  const activeId = focused ? current?.id : active
  const fileList = chunks.filter((f) => f.path.toLowerCase().includes(fileQuery.trim().toLowerCase()) && (!unviewed || !viewedFiles.has(f.path)))
  const unviewedFiles = chunks.filter((f) => !viewedFiles.has(f.path))
  const activeFile = paths.get(active) ?? active
  const activeFileDiff = chunks.find((f) => f.path === activeFile)?.diff ?? ''
  const symbols = useMemo(() => outline ? diffOutline(activeFileDiff) : [], [activeFileDiff, outline])
  const selectedFiles = chunks.filter((f) => fileSelection.has(f.path)).map((f) => f.path)
  const selectFile = (path: string, checked: boolean) => setFileSelection((prior) => {
    const next = new Set(prior)
    if (checked) next.add(path)
    else next.delete(path)
    return next
  })
  const jump = (path: string, id?: string) => {
    if (!id) setFocused(false)
    if (path && viewedFiles.has(path)) setUnviewed(false)
    if (!id && !displayed(path).length) {
      setOnly(false)
      if (shownIds) setView('files')
    }
    setClosed((s) => { const next = new Set(s); next.delete(path); return next })
    setActive(id ?? path)
    if (compact) setNav(false)
    setPendingJump({ path, id })
  }
  const goLine = (path: string, line: number, side: 'LEFT' | 'RIGHT' = 'RIGHT', hunk?: number) => {
    const found = matchPath(chunks.map((f) => f.path), path)
    if (!found) { toast('This line is outside the review diff'); return }
    if (opts.hideWs && (side === 'LEFT' || view === 'code')) setOpts({ ...opts, hideWs: false })
    jump(found)
    setPendingJump({ path: found, line, side, hunk })
  }
  useLayoutEffect(() => {
    if (diff === null || restored.current) return
    restored.current = true
    const path = paths.get(saved.active) ?? saved.active
    if (saved.active && (paths.has(saved.active) || chunks.some((file) => file.path === path))) {
      jump(path, paths.has(saved.active) ? saved.active : undefined)
    }
  }, [diff])
  useLayoutEffect(() => {
    if (!pendingJump) return
    const { path, id, line, side, hunk } = pendingJump
    const file = reader.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
    const finding = id && reader.current?.querySelector<HTMLElement>(`[data-finding="${CSS.escape(id)}"]`)
    const comment = id ? r.comments.find((c) => c.id === id) : undefined
    const number = line ?? comment?.line
    const column = (side ?? comment?.anchor?.side) === 'LEFT' ? 'old' : 'new'
    const row = number && file?.querySelector<HTMLElement>((hunk === undefined ? '' : `[data-hunk="${hunk}"] `) + `[data-${column}-line="${number}"]`)
    const hunkRow = hunk !== undefined ? file?.querySelector<HTMLElement>(`[data-hunk="${hunk}"]`) : undefined
    const target = finding || row || hunkRow || file
    reader.current?.querySelector('.cr-line-target')?.classList.remove('cr-line-target')
    if ((id || line) && !finding) (row || hunkRow)?.closest('tr')?.classList.add('cr-line-target')
    if (id && focused && reader.current) reader.current.scrollTop = 0
    else target?.scrollIntoView({ block: id || line ? 'center' : 'start', inline: 'nearest' })
    if (line && !row && !hunkRow) toast('This line is outside the visible diff hunks')
    body.current?.querySelector('.cr-index [aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    setPendingJump(null)
  }, [pendingJump, focused, r.comments])
  const selectAnchor = (path: string, side: DiffAnchor['side'], line: number, extend: boolean) => {
    setInlineDraft((draft) => {
      const first = extend && draft?.path === path && draft.anchor.side === side ? draft.first : line
      return { path, first, anchor: { side, start: Math.min(first, line), end: Math.max(first, line) }, body: draft?.body ?? '' }
    })
  }
  const saveInline = async () => {
    if (!inlineDraft || savingInline) return
    setSavingInline(true)
    const saved = await safe(api.call('crAddInline', r.id, inlineDraft.path, inlineDraft.anchor, inlineDraft.body))
    setSavingInline(false)
    if (saved) { setInlineDraft(null); toast('Inline comment added to the review draft') }
  }
  const fullDiff = () => {
    setFocused(false)
    if (current) jump(currentPath ?? '', current.id)
  }
  const nextOpen = findings.slice(currentIndex + 1).concat(findings.slice(0, currentIndex)).find(isOpenFinding)
  const step = (delta: number) => {
    if (!findings.length || diff === null) return
    const index = findings.findIndex((c) => c.id === activeId)
    const c = findings[((index < 0 && delta < 0 ? 0 : index) + delta + findings.length) % findings.length]!
    jump(paths.get(c.id)!, c.id)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || getState().settingsOpen || getState().palette || document.querySelector('dialog[open],.reading .cr-side')) return
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable],[role="listbox"]')) return
      if (r.status !== 'done') return
      if (e.key === 'j' || e.key === 'k') { e.preventDefault(); step(e.key === 'j' ? 1 : -1) }
      if (e.key === '/') { e.preventDefault(); setNav(true); requestAnimationFrame(() => searchInput.current?.focus()) }
      if (e.key === 'g' && chunks.length) { e.preventDefault(); setTool('jump') }
      if (e.key === 'x' && current && eligible.includes(current)) { e.preventDefault(); toggle(current.id, !selected.has(current.id)) }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  })
  useEffect(() => {
    const el = body.current?.querySelector(`[data-finding="${CSS.escape(activeId ?? '')}"]`)
    el?.classList.add('target')
    return () => el?.classList.remove('target')
  }, [activeId, focused, closed, opts, r.comments, sideBySide, shownIds])
  if (r.status !== 'done') return <div className="cr-main scroll"><Overview r={r} /></div>
  const collapsed = visible.length > 0 && visible.every((f) => closed.has(f.path))
  const clearFindingFilters = () => { setQuery(''); setSeverity(''); setState('all') }
  const openFile = (path: string, id?: string) => {
    if (id && shownIds && !shownIds.has(id)) clearFindingFilters()
    jump(matchPath(chunks.map((f) => f.path), path) ?? path, id)
  }
  const nextUnviewed = () => {
    const index = chunks.findIndex((f) => f.path === activeFile)
    const next = chunks.slice(index + 1).concat(chunks.slice(0, index + 1)).find((f) => !viewedFiles.has(f.path))
    if (next) { setView('files'); setUnviewed(true); jump(next.path) }
  }
  const hitGroups = new Map<string, typeof hits>()
  for (const hit of hits.slice(0, 500)) {
    const rows = hitGroups.get(hit.path) ?? []
    rows.push(hit)
    hitGroups.set(hit.path, rows)
  }
  return (
    <CommentDrafts.Provider value={{ drafts, remember: onRemember }}><div ref={body} className={`cr-work ${showNav ? 'with-nav' : 'no-nav'}`}>
      <nav className="cr-index" aria-label="Review navigator">
        <div className="cr-tabs">
          <button aria-pressed={view === 'findings'} onClick={() => setView('findings')}>Findings <span>{r.comments.length}</span></button>
          <button aria-pressed={view === 'files'} onClick={() => setView('files')}>Files <span>{chunks.length}</span></button>
          <button aria-pressed={view === 'code'} onClick={() => { setView('code'); setFocused(false) }}>Code</button>
          <button className="ib sm" aria-label="Close navigator" onClick={() => setNav(false)}><I n="x" /></button>
        </div>
        <label className="cr-search"><I n="search" />{view === 'code' ?
          <input ref={searchInput} type="search" aria-label="Search changed code" placeholder="Search added and deleted lines" value={codeQuery} onChange={(e) => setCodeQuery(e.target.value)} /> :
          view === 'files' ? <input ref={searchInput} type="search" aria-label="Search review files" placeholder="Find a file" value={fileQuery} onChange={(e) => setFileQuery(e.target.value)} /> :
          <input ref={searchInput} type="search" aria-label="Search review" placeholder="Find an issue or path" value={query} onChange={(e) => setQuery(e.target.value)} />}</label>
        {view === 'findings' && <>
          <div className="cr-counts">{severities.map((s) => <button key={s} className={`cr-priority ${s}`} aria-pressed={severity === s} onClick={() => setSeverity(severity === s ? '' : s)}>{r.comments.filter((c) => c.severity === s && !isManualFinding(c)).length} {s}</button>)}</div>
          <div className="cr-find-filters">
            <select aria-label="Finding status" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="all">All findings</option><option value="open">Open</option><option value="resolved">Resolved</option><option value="posted">Published</option>
              <option value="confirmed">Confirmed</option><option value="false-positive">False positive</option><option value="needs-verification">Needs verification</option>
            </select>
            <select aria-label="Sort findings" value={order} onChange={(e) => setOrder(e.target.value as FindingOrder)}>
              <option value="priority">Priority order</option><option value="file">File order</option><option value="agreement">Agreement order</option>
            </select>
          </div>
          {hasFilters && <div className="cr-find-filter-actions"><span>{findings.length} matching</span><button className="linkish" onClick={clearFindingFilters}>Clear filters</button></div>}
          {!r.local && hasFilters && !!matchesToPublish.length && <button type="button" className="btn gh sm cr-select-filtered" onClick={() =>
            updateSelection(matchesToPublish, matchesToPublish.some((c) => !selected.has(c.id)))}>
            {matchesToPublish.some((c) => !selected.has(c.id)) ? 'Include matching findings' : 'Exclude matching findings'}</button>}
        </>}
        {view === 'files' && <div className="cr-file-controls">
          <div><label><input type="checkbox" checked={unviewed} onChange={(e) => { setUnviewed(e.target.checked); if (e.target.checked) setOnly(false) }} />Unviewed</label>
            <span>{chunks.length - unviewedFiles.length}/{chunks.length} viewed</span></div>
          <div><button className="btn sm" disabled={!unviewedFiles.length} onClick={nextUnviewed}>Next unviewed file</button>
            <button className="btn gh sm" aria-pressed={selectFiles} onClick={() => setSelectFiles(!selectFiles)}>Select files</button></div>
          {selectFiles && <button className="btn sm" disabled={!selectedFiles.length || busy} onClick={() => void onRerun(selectedFiles)}>Review selected files ({selectedFiles.length})</button>}
          <label><input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} />Function outline</label>
          {outline && !activeFileDiff && <small>Select a file to see its outline.</small>}
          {outline && !!activeFileDiff && !symbols.length && <small>No symbol headings in this diff.</small>}
          {symbols.length > 0 && <div className="cr-symbols">{symbols.map((symbol) =>
            <button className="linkish mono" type="button" key={`${symbol.hunk}:${symbol.newLine}`} title={symbol.label} onClick={() => goLine(activeFile, symbol.newLine, 'RIGHT', symbol.hunk)}>{symbol.label}</button>)}</div>}
        </div>}
        <div className="scroll">
          {view === 'findings' ? findings.map((c) => <button key={c.id} className={`cr-jump sev-${c.severity}${!isOpenFinding(c) ? ' quiet' : ''}`} aria-current={activeId === c.id} onClick={() => jump(paths.get(c.id)!, c.id)}>
            {isManualFinding(c) ? <I n="quote" /> : <span className={`cr-priority ${c.severity}`}>{priority(c)}</span>}
            <span>{c.title}<small title={location(c)}>{freshness.moved.has(c.id) ? 'Anchor changed · ' : ''}{c.resolved ? 'Resolved · ' : c.published ? 'Posted · ' : c.disposition ? c.disposition.replaceAll('-', ' ') + ' · ' : ''}{location(c)}</small></span>
          </button>) : view === 'files' ? fileList.map((f) => <div className="cr-file-nav-row" key={f.path}>
            {selectFiles && <input type="checkbox" aria-label={`Select ${f.path} for review`} checked={fileSelection.has(f.path)} onChange={(e) => selectFile(f.path, e.target.checked)} />}
            <button className="cr-jump" aria-current={activeFile === f.path} onClick={() => jump(f.path)}>
              <I n={viewedFiles.has(f.path) ? 'check' : 'doc'} /><span>{f.path.split('/').pop()}<small title={f.path}>{f.path}</small></span><span>{groups.get(f.path)?.length}</span>
            </button>
          </div>) : <>
            {hits.length > 500 && <p className="crs-hint">Showing the first 500 matches</p>}
            {[...hitGroups].map(([path, rows]) => <div key={path} className="cr-code-results">
              <strong className="mono" title={path}>{path}</strong>
              {rows.map((hit) => <button type="button" className="cr-jump mono" key={`${hit.side}:${hit.line}:${hit.hunk}`} title={hit.text}
                onClick={() => goLine(path, hit.line, hit.side, hit.hunk)}><span className={hit.side === 'LEFT' ? 'rv-del' : 'rv-add'}>{hit.side === 'LEFT' ? '−' : '+'}{hit.line}</span><span>{hit.text}</span></button>)}
            </div>)}
          </>}
          {!(view === 'findings' ? findings : view === 'files' ? fileList : hits).length && <div className="cr-none">{view === 'code' ? codeQuery.trim() ? 'No matching changed lines' : 'Enter text to search the diff' : `No ${view} to show`}</div>}
        </div>
      </nav>
      <button className="cr-shade" aria-label="Dismiss navigator" onClick={() => setNav(false)} />
      <div className="cr-reading">
        <div className="cr-tools">
          <button className="ib" aria-label="Toggle navigator" title="Toggle navigator" aria-expanded={showNav} onClick={() => setNav(!showNav)}><I n="sidebar" /></button>
          {!!r.comments.length && <button className={`btn sm cr-toggle${focused ? ' on' : ''}`} aria-pressed={focused} disabled={diff === null}
            onClick={() => { if (focused) fullDiff(); else { setFocused(true); setView('findings'); if (current) jump(currentPath ?? '', current.id) } }}>
            {focused ? 'Full diff' : 'Focus mode'}
          </button>}
          {!compact && !focused && !!r.comments.length && <button className="btn sm" aria-pressed={evidence} onClick={() => {
            setEvidence(!evidence)
            if (!evidence && current) jump(currentPath ?? '', current.id)
          }}>Finding pane</button>}
          {!!chunks.length && <button className="btn gh sm" title="Jump to line (G)" onClick={() => setTool('jump')}>Jump to line</button>}
          <button className="ib sm" title="Review shortcuts" aria-label="Review shortcuts" onClick={() => setTool('keys')}><kbd>?</kbd></button>
          {focused ? <div className="cr-focus-tools">
            <span aria-live="polite">{current ? `Finding ${currentIndex + 1} of ${findings.length}` : 'No matching findings'}</span>
            <span>J / K to navigate</span>
          </div> : <DiffToolbar opts={opts} setOpts={setOpts} right={<>
            {r.comments.length > 0 && <label className="dv-opt"><input type="checkbox" checked={filterFiles} onChange={(e) => setOnly(e.target.checked)} />Only files with comments</label>}
            {!!visible.length && <button className="ib sm" title={collapsed ? 'Expand all files' : 'Collapse all files'} aria-label={collapsed ? 'Expand all files' : 'Collapse all files'} onClick={() => setClosed(new Set(collapsed ? [] : visible.map((f) => f.path)))}><I n={collapsed ? 'expand' : 'shrink'} /></button>}
          </>} />}
        </div>
        {stale && <div className="cr-revision-warning" role="status">
          <span><b>PR revision changed</b> · {freshness.changed.map((row) => `${row.label} ${row.reviewed.slice(0, 8)} → ${row.head.slice(0, 8)}`).join(', ')}
            {!!freshness.moved.size && ` · ${freshness.moved.size} changed anchors`}</span>
          <button type="button" className="btn sm" disabled={busy} onClick={() => void onRerun()}>Review latest revision</button>
        </div>}
        <div className="cr-reading-split">
          <div ref={reader} className={`cr-main scroll${focused ? ' cr-focus-reader' : ''}`}>
            {focused ? current ? <section className="cr-focus-card">
              <div className="cr-progress">
                <span>{completed} of {r.comments.length} closed</span>
                <progress max={r.comments.length} value={completed} />
              </div>
              <Comment key={current.id} r={r} c={current} files={snippet} selected={selected.has(current.id)} onSelect={(v) => toggle(current.id, v)} moved={freshness.moved.has(current.id)}
                onResolved={nextOpen && !current.published ? () => jump(paths.get(nextOpen.id)!, nextOpen.id) : undefined} />
              <div className="cr-comp-row">
                <button className="btn gh sm" onClick={() => step(-1)} disabled={findings.length < 2}><I n="back" />Previous</button>
                {currentPath && <button className="linkish" onClick={fullDiff}>Show in diff</button>}
                <button className="btn sm" onClick={() => step(1)} disabled={findings.length < 2}>Next<I n="chevr" /></button>
              </div>
            </section> : <div className="cr-none">No findings match these filters. <button className="linkish" onClick={clearFindingFilters}>Clear filters</button></div> : <>
              <Overview r={r} onRemember={onRemember} />
              <section className="cr-review-evidence" aria-label="Review evidence">
                {r.coverage && <details className="cr-evidence-panel"><summary>Review coverage · {r.coverage.filter((f) => f.status === 'included').length}/{r.coverage.length} files included</summary>
                  <Coverage files={r.coverage} onFile={jump} onLine={goLine} />
                </details>}
                {!r.local && <ReviewChecks id={r.id} onLine={goLine} />}
                <ReviewComparison r={r} earlier={earlier} diff={diff ?? ''} go={openFile} onOpen={onOpen} />
                {freshness.unavailable && <small>GitHub revision check unavailable. Publishing will check again.</small>}
              </section>
              {!r.comments.length && <div className="cr-clear"><I n="check" />{r.contextUsed?.truncated || r.reviewers.some((x) => x.status === 'failed') ? 'No findings in the completed checks.' : 'No problems found.'}</div>}
              {diff === null && <div className="cr-none">Loading changes…</div>}
              {diff === '' && <div className="cr-none">Diff unavailable. <button className="linkish" onClick={() => { setDiff(null); setAttempt(attempt + 1) }}>Retry</button></div>}
              {visible.map((f) => <FileDiffCard key={f.path} {...f} review={r} comments={sideBySide ? [] : displayed(f.path)} opts={opts}
                open={!closed.has(f.path)} toggle={() => setClosed((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n })}
                loadFile={() => api.call('crFile', r.id, f.path)} selected={selected} onSelect={toggle}
                moved={freshness.moved} onAnchor={r.local || stale ? undefined : (side, line, extend) => selectAnchor(f.path, side, line, extend)}
                anchor={inlineDraft?.path === f.path ? inlineDraft.anchor : undefined}
                viewed={viewedFiles.has(f.path)} onViewed={(v) => { const n = new Set(viewedFiles); if (v) n.add(f.path); else n.delete(f.path); setViewedFiles(n); localStorage.setItem('thunder:viewed:' + r.id, JSON.stringify([...n])); if (v) setClosed((s) => new Set(s).add(f.path)) }} />)}
              {!sideBySide && diff !== null && orphan.length > 0 && <div className="cr-none">Other comments</div>}
              {!sideBySide && diff !== null && orphan.map((c) => <Comment key={c.id} r={r} c={c} files={new Map()} moved={freshness.moved.has(c.id)} selected={selected.has(c.id)} onSelect={(v) => toggle(c.id, v)} />)}
            </>}
          </div>
          {sideBySide && <>
            <div className="cr-evidence-resizer" role="separator" tabIndex={0} aria-label="Resize finding pane" aria-orientation="vertical"
              aria-valuemin={250} aria-valuemax={600} aria-valuenow={evidenceWidth}
              onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setEvidenceWidth((w) => Math.min(600, Math.max(250, w + (e.key === 'ArrowLeft' ? 20 : -20)))) } }}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setEvidenceWidth((w) => Math.max(250, Math.min(600, w - e.movementX))) }} />
            <aside className="cr-finding-pane scroll" aria-label="Finding beside diff" style={{ width: evidenceWidth }}>
              {current ? <Comment key={current.id} r={r} c={current} files={new Map()} moved={freshness.moved.has(current.id)} selected={selected.has(current.id)} onSelect={(v) => toggle(current.id, v)} /> : <p>No matching findings.</p>}
            </aside>
          </>}
        </div>
        {inlineDraft && <form className="cr-inline-draft" onSubmit={(e) => { e.preventDefault(); void saveInline() }}>
          <div><strong>Inline comment</strong> <span className="mono">{inlineDraft.path} · {inlineDraft.anchor.side === 'LEFT' ? 'old' : 'new'} line{inlineDraft.anchor.start === inlineDraft.anchor.end ? '' : 's'} {inlineDraft.anchor.start}{inlineDraft.anchor.start !== inlineDraft.anchor.end && `–${inlineDraft.anchor.end}`}</span></div>
          <textarea className="inp" aria-label="Inline comment text" rows={2} maxLength={65536} value={inlineDraft.body} onChange={(e) => setInlineDraft({ ...inlineDraft, body: e.target.value })} />
          <div><small>Shift-click another line to select a range.</small><button type="button" className="btn gh sm" disabled={savingInline} onClick={() => setInlineDraft(null)}>Cancel</button>
            <button type="submit" className="btn sm" disabled={savingInline || stale || !inlineDraft.body.trim()}>Add to review</button></div>
        </form>}
        <div className="cr-bottom">
          {!!r.comments.length && <div className="cr-step">
            <button className="ib sm" aria-label="Previous finding" title="Previous finding (K)" disabled={!findings.length} onClick={() => step(-1)}><I n="send" /></button>
            <button className="ib sm" aria-label="Next finding" title="Next finding (J)" disabled={!findings.length} onClick={() => step(1)}><I n="down" /></button>
            <span>{r.comments.length - completed} open</span>
          </div>}
          <PublishBar r={r} eligible={eligible} chosen={chosen} draft={publishDraft} updateDraft={updateDraft} stale={stale}
            toggleAll={() => updateSelection(eligible, chosen.length !== eligible.length)} />
        </div>
      </div>
      {tool && <ReviewToolDialog key={tool} kind={tool} paths={chunks.map((file) => file.path)} initialPath={activeFile} close={() => setTool(null)}
        jump={(path, line, side) => {
          const diff = chunks.find((file) => file.path === path)?.diff
          const hunks = diff ? parseDiff(diff).get(path) : undefined
          if (!hunks?.some((hunk) => hunk.some((row) => (side === 'LEFT' ? row.o : row.n) === line))) return false
          goLine(path, line, side)
          return true
        }} />}
    </div></CommentDrafts.Provider>
  )
}
