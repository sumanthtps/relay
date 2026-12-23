import { useEffect, useRef, useState } from 'react'
import { I } from './icons'
import { ReviewSettings, modelName, useReviewConfig, type SettingsRequest } from './ReviewSettings'
import { ReviewWorkspace } from './ReviewWorkspace'
import { Preflight } from './ReviewPanels'
import { ManualReviewComments } from './ManualReviewComments'
import { removeReviewLink, reviewLinks } from '../../shared/reviewDiff'
import type { ReviewMode } from '../../core/codereview'
import type { ManualReviewComment } from '../../shared/reviewNotes'
import { GITHUB_SIGNED_OUT } from '../../shared/github'
import type { MergeCursor, PullQueueItem, PullQueueKind } from '../../core/pullQueues'
import './review.css'
import { api, safe, set, toast, useStore } from './store'

type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>
type Pr = PullQueueItem
type RequestStatus = 'todo' | 'running' | 'ready' | 'updated' | 'failed' | 'posted'
type InboxView = { name: string; tab: string; query: string; repo: string; updated: boolean; status?: RequestStatus | ''; grouped?: boolean }
const requestStatusLabels: Record<RequestStatus, string> = {
  todo: 'To review', running: 'Reviewing', ready: 'Ready to triage', updated: 'PR updated', failed: 'Review stopped', posted: 'Review posted'
}
const queueTabs = [
  ['Requested', 'Needs my review', 'requested'],
  ['Awaiting', 'Awaiting others', 'awaiting'],
  ['Reviewed', 'Reviewed by me', 'reviewed'],
  ['Merged', 'Merged by me', 'merged']
] as const

const reviewTarget = (r: Review) => r.local ? [r.local.cwd, r.pr.head, r.mode?.scope ?? 'all'].join('\n') :
  [r.pr, ...(r.related ?? [])].map((p) => p.url.toLowerCase()).sort().join('\n')

function age(value: number | string) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function requestStatus(pr: Pr, run?: Review): RequestStatus {
  if (!run) return 'todo'
  if (run.status === 'running') return 'running'
  if (run.status === 'failed') return 'failed'
  if (run.reviewUrl) return 'posted'
  return Date.parse(pr.updatedAt) > run.createdAt ? 'updated' : 'ready'
}

function PullPreview({ pr, run, busy, canAdd, close, pick, start, open }: {
  pr: Pr; run?: Review; busy: boolean; canAdd: boolean; close: () => void; pick: () => void; start: () => void; open: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="cr-preview cr-pr-preview" aria-label="Pull request details" onClose={close}>
    <div className="cr-pr-title">Pull request<button className="ib" aria-label="Close pull request details" onClick={() => dialog.current?.close()}><I n="x" /></button></div>
    <div className="cr-pr-preview-title"><span className="mono">{pr.repo}#{pr.number}</span><h2>{pr.title}</h2>
      <p>{pr.author || 'Unknown author'} · {pr.kind === 'merged' ? 'Merged' : 'Updated'} {age(pr.updatedAt)}</p>
    </div>
    {run && <div className="cr-pr-preview-run"><strong>{requestStatusLabels[requestStatus(pr, run)]}</strong><span>{run.comments.length} findings · {age(run.createdAt)}</span></div>}
    <div className="cr-comp-row">
      <button className="btn gh sm" onClick={() => void safe(api.call('openExternal', pr.url))}>Open on GitHub<I n="link" /></button>
      <button className="btn gh sm" onClick={() => void safe(api.call('copyText', pr.url)).then((result) => { if (result !== null) toast('Pull request link copied') })}>Copy link</button>
    </div>
    <div className="cr-comp-row">
      <button className="btn sm" disabled={!canAdd} onClick={() => { dialog.current?.close(); pick() }}>Add to review</button>
      {run ? <button className="btn cr-primary" onClick={() => { dialog.current?.close(); open(run.id) }}>Open latest review</button> :
        <button className="btn cr-primary" disabled={busy} onClick={() => { dialog.current?.close(); start() }}>Review this PR</button>}
    </div>
  </dialog>
}

export function CodeReviewPage() {
  const catalog = useStore((s) => s.catalog)
  const hidden = useStore((s) => s.sidebarHidden)
  const tick = useStore((s) => s.crTick)
  const { cfg, setCfg, editGuidance } = useReviewConfig()
  const [reviews, setReviews] = useState<Review[]>([])
  const current = useStore((s) => s.reviewId)
  const [showSetup, setSetup] = useState(false)
  const [request, setRequest] = useState<SettingsRequest>()
  const showPanel = (request: SettingsRequest) => { setRequest(request); setSetup(true) }
  const [url, setUrl] = useState('')
  const [manualComments, setManualComments] = useState<ManualReviewComment[]>([])
  const [showManual, setShowManual] = useState(false)
  const [busy, setBusy] = useState(false)
  const [prs, setPrs] = useState<Pr[]>([])
  const [loading, setLoading] = useState<PullQueueKind[]>(['requested', 'awaiting', 'reviewed'])
  const [queueErrors, setQueueErrors] = useState<Partial<Record<PullQueueKind, string>>>({})
  const [renderLimit, setRenderLimit] = useState<Partial<Record<PullQueueKind, number>>>({})
  const [mergeRows, setMergeRows] = useState<Pr[]>([])
  const [mergeJob, setMergeJob] = useState(0)
  const [mergeStatus, setMergeStatus] = useState({ checked: 0, done: false, loading: false })
  const mergeCursor = useRef<MergeCursor | null>(null)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('All')
  const [repo, setRepo] = useState('')
  const [updated, setUpdated] = useState(false)
  const [reviewStatus, setReviewStatus] = useState<RequestStatus | ''>('')
  const [grouped, setGrouped] = useState(() => localStorage.getItem('thunder:review-group-repo') === 'true')
  const [inspecting, setInspecting] = useState<Pr | null>(null)
  const groupRows = (enabled: boolean) => { setGrouped(enabled); localStorage.setItem('thunder:review-group-repo', String(enabled)) }
  const [views, setViews] = useState<InboxView[]>(() => { try { return JSON.parse(localStorage.getItem('thunder:review-inbox') ?? '[]') } catch { return [] } })
  const [viewName, setViewName] = useState('')
  const [savedName, selectView] = useState('')
  const [showViews, setShowViews] = useState(false)
  const saveViews = (next: InboxView[]) => { setViews(next); localStorage.setItem('thunder:review-inbox', JSON.stringify(next)) }
  const input = useRef<HTMLTextAreaElement>(null)
  const cur = reviews.find((r) => r.id === current)
  const { urls, error, focus } = reviewLinks(url)
  const scopes = cur?.local ? [cur.local.github, cur.local.cwd].filter((s): s is string => !!s)
    : cur ? [cur.pr, ...(cur.related ?? [])].map((p) => p.owner + '/' + p.repo) : urls.map((u) => u.split('/').slice(3, 5).join('/'))
  const [security, setSecurity] = useState(false)
  const [options, setOptions] = useState<ReviewMode>({})
  const runMode = { ...options, focus: options.focus ?? (focus || undefined), security, manualComments }
  const effectiveSetup = options.setup ?? cfg
  const reviewerSummary = effectiveSetup
    ? `${effectiveSetup.reviewers.length} reviewer${effectiveSetup.reviewers.length === 1 ? '' : 's'}${effectiveSetup.reviewers.length > 1 ? ' · merged by ' + modelName(effectiveSetup.consolidator.model, catalog) : ''}`
    : 'Review settings'
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('thunder:pinned-prs') ?? '[]') } catch { return [] } })
  const togglePin = (u: string) => { const n = pins.includes(u) ? pins.filter((x) => x !== u) : [u, ...pins].slice(0, 50); setPins(n); localStorage.setItem('thunder:pinned-prs', JSON.stringify(n)) }
  const loadQueue = async (kind: 'requested' | 'awaiting' | 'reviewed') => {
    setLoading((kinds) => kinds.includes(kind) ? kinds : [...kinds, kind])
    setQueueErrors((errors) => ({ ...errors, [kind]: undefined }))
    try {
      const rows = await api.call('crPullQueue', kind)
      setPrs((prev) => [...prev.filter((p) => p.kind !== kind), ...rows])
    } catch (e) { setQueueErrors((errors) => ({ ...errors, [kind]: (e as Error).message })) }
    finally { setLoading((kinds) => kinds.filter((k) => k !== kind)) }
  }
  const loadPrs = () => { for (const kind of ['requested', 'awaiting', 'reviewed'] as const) void loadQueue(kind) }
  useEffect(loadPrs, [])
  const signedOut = Object.values(queueErrors).includes(GITHUB_SIGNED_OUT)
  const settingsOpen = useStore((s) => s.settingsOpen)
  const settingsWasOpen = useRef(settingsOpen)
  useEffect(() => {
    if (settingsWasOpen.current && !settingsOpen && signedOut) retryQueues()
    settingsWasOpen.current = settingsOpen
  }, [settingsOpen])
  const restartMerges = () => {
    mergeCursor.current = null
    setMergeRows([])
    setMergeStatus({ checked: 0, done: false, loading: true })
    setQueueErrors((errors) => ({ ...errors, merged: undefined }))
    setMergeJob((job) => job + 1)
  }
  const retryQueues = () => {
    loadPrs()
    if (queueErrors.merged) restartMerges()
  }
  useEffect(() => {
    if (tab === 'Merged' && !mergeJob) restartMerges()
  }, [tab, mergeJob])
  useEffect(() => {
    if (!mergeJob || !mergeStatus.loading) return
    let active = true
    const scan = async () => {
      try {
        do {
          const page = await api.call('crMergePage', mergeCursor.current)
          if (!active) return
          mergeCursor.current = page.cursor
          setMergeRows((rows) => [...new Map([...rows, ...page.rows].map((p) => [p.url, p])).values()])
          setMergeStatus((prev) => ({ checked: prev.checked + page.checked, done: !page.cursor, loading: !!page.cursor }))
        } while (active && mergeCursor.current)
      } catch (e) {
        if (active) {
          setQueueErrors((errors) => ({ ...errors, merged: (e as Error).message }))
          setMergeStatus((prev) => ({ ...prev, loading: false }))
        }
      }
    }
    void scan()
    return () => { active = false }
  }, [mergeJob, mergeStatus.loading])
  useEffect(() => {
    let live = true
    void safe(api.call('crList')).then((rows) => { if (live && rows) setReviews(rows) })
    return () => { live = false }
  }, [tick])
  useEffect(() => { setSetup(false); setRequest(undefined) }, [current])
  const open = (id: string | null) => { set({ reviewId: id ?? undefined }) }
  const start = async (links: string[], mode: ReviewMode = links === urls ? runMode : { ...options, security }) => {
    if (busy || !links.length) return
    setBusy(true)
    const r = await safe(links.length === 1 ? api.call('crStart', links[0]!, mode) : api.call('crStartMany', links, mode))
    setBusy(false)
    if (r) {
      setReviews((rows) => rows.some((x) => x.id === r.id) ? rows : [r, ...rows])
      open(r.id)
      if (links === urls) setUrl((draft) => draft === url ? '' : draft)
      if (links === urls) setManualComments((comments) => comments.filter((note) => !manualComments.includes(note)))
      setOptions({})
    }
  }
  const rerun = async (files?: string[]) => {
    if (!cur || busy) return
    setBusy(true)
    const next = await safe(api.call('crRerun', cur.id, files))
    setBusy(false)
    if (next) {
      setReviews((rows) => rows.some((x) => x.id === next.id) ? rows : [next, ...rows])
      open(next.id)
    }
  }
  const remove = async (id: string) => {
    if (!confirm('Delete this review from Thunder? Nothing on GitHub changes.')) return
    if (await safe(api.call('crDelete', id)) !== null) setReviews((rows) => rows.filter((x) => x.id !== id))
  }
  const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase().trim())
  const allPrs = [...prs, ...mergeRows]
  const repos = [...new Set([...allPrs.map((p) => p.repo), ...reviews.flatMap((r) => r.local ? [r.local.github ?? r.pr.repo] : [r.pr, ...(r.related ?? [])].map((p) => p.owner + '/' + p.repo))].filter(Boolean))].sort()
  const past = reviews.filter((r) => (!repo || (r.local ? [r.local.github ?? r.pr.repo] : [r.pr, ...(r.related ?? [])].map((p) => p.owner + '/' + p.repo)).includes(repo))
    && matches(`${r.pr.title} ${r.pr.owner}/${r.pr.repo}#${r.pr.number} ${r.pr.author} ${r.pr.head} ${r.status}`))
  const lastRun = new Map<string, number>()
  const latest = new Map<string, Review>()
  for (const r of reviews) for (const p of [r.pr, ...(r.related ?? [])]) {
    if (p.url && !latest.has(p.url.toLowerCase())) latest.set(p.url.toLowerCase(), r)
  }
  for (const r of reviews) if (r.status === 'done') for (const p of [r.pr, ...(r.related ?? [])]) {
    lastRun.set(p.url.toLowerCase(), Math.max(lastRun.get(p.url.toLowerCase()) ?? 0, r.createdAt))
  }
  const requests = allPrs.filter((p) => (!repo || p.repo === repo) && matches(`${p.title} ${p.repo}#${p.number} ${p.author}`) &&
    (p.kind !== 'requested' || !reviewStatus || reviewStatus === requestStatus(p, latest.get(p.url.toLowerCase()))) &&
    (!updated || (lastRun.has(p.url.toLowerCase()) && Date.parse(p.updatedAt) > lastRun.get(p.url.toLowerCase())!)))
  const earlier = cur ? reviews.filter((r) => r.status === 'done' && r.id !== cur.id && r.createdAt <= cur.createdAt && reviewTarget(r) === reviewTarget(cur)) : []
  const pick = (p: Pr) => {
    setUrl((s) => s.trim() ? s.trim() + '\n' + p.url : p.url)
    input.current?.focus()
    input.current?.scrollIntoView({ block: 'nearest' })
  }
  const page = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) => setCompact(entry!.contentRect.width <= 870))
    obs.observe(page.current!)
    return () => obs.disconnect()
  }, [])
  return (
    <div className="cr" ref={page}>
      <header className="cr-head drag" style={hidden ? { paddingLeft: 178 } : undefined}>
        {cur ? <button className="btn gh sm nodrag" onClick={() => open(null)}><I n="back" />Code review</button> : <span className="cr-h">Code review</span>}
        {cur && <span className="cr-crumb">{cur.local ? cur.pr.repo : `${cur.pr.repo}#${cur.pr.number}`}</span>}
        <div className="cr-actions nodrag">
          {cur && cur.status !== 'running' && <button className="btn gh sm" disabled={busy} onClick={() => void rerun()}><I n="refresh" />Run again</button>}
          {cur && <button className="btn sm" onClick={() => open(null)}><I n="plus" />New review</button>}
          <button className="btn gh sm" title="Review settings" aria-label="Review settings" aria-expanded={showSetup} onClick={() => { setRequest(undefined); setSetup(!showSetup) }}><I n="sliders" s={15} />Settings</button>
        </div>
      </header>
      <div className={`cr-body ${cur ? 'reading' : 'home'}`}>
        {cur ? <ReviewWorkspace key={cur.id} r={cur} compact={compact} earlier={earlier} onOpen={open} onRerun={rerun} busy={busy}
          onRemember={(note) => showPanel({ tab: 'Memory', note })} /> : (
          <div className="cr-main scroll">
            <div className="cr-inbox">
              <h2 className="cr-kicker"><I n="pr" s={21} />New review</h2>
              <div className="cr-composer">
                <textarea ref={input} autoFocus spellCheck={false} rows={Math.min(6, url.split('\n').length)} placeholder="Paste a GitHub pull request link, then optionally what to focus on" aria-label="Pull request link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void start(urls) }
                }} />
                {urls.length > 0 && <div className="cr-picked" aria-label="Selected pull requests">
                  {urls.map((u) => {
                    const repo = u.split('/').slice(3, 5).join('/')
                    const tag = repo + '#' + u.split('/').pop()
                    const pr = prs.find((p) => p.url === u)
                    return <div key={u}><I n="pr" s={14} /><strong>{tag}</strong><span title={pr?.title}>{pr?.title}</span>
                      <button className="ib sm" aria-label={`Remove ${tag}`} onClick={() => setUrl(removeReviewLink(url, u))}><I n="x" /></button>
                    </div>
                  })}
                </div>}
                {runMode.focus && urls.length > 0 && <div className="cr-focus" title="One-off focus for this review">Focus: {runMode.focus}</div>}
                <div className="cr-composer-bar">
                  <div className="cr-composer-options">
                    <button className="btn gh sm" aria-label={`Settings for this review · ${reviewerSummary}`} onClick={() => showPanel({ tab: 'This run' })}><I n="threads" />{reviewerSummary}</button>
                    <button className={'btn gh sm cr-toggle' + (security ? ' on' : '')} aria-pressed={security} title="Security review: look only for exploitable problems" onClick={() => setSecurity(!security)}><I n="shield" />Security</button>
                    {!!urls.length && <button type="button" className="btn gh sm" onClick={() => setShowManual(true)}>
                      <I n="quote" s={13} />Manual comments{manualComments.length > 0 && ` (${manualComments.length})`}
                    </button>}
                  </div>
                  <div className="cr-composer-submit">
                    <Preflight urls={urls} mode={runMode} disabled={busy} />
                    <button className="btn cr-primary" aria-label="Start review" disabled={busy || !urls.length} onClick={() => void start(urls)}>Start review{urls.length > 1 && ` (${urls.length})`}<I n="send" /></button>
                  </div>
                </div>
              </div>
              <div className="cr-composer-meta">
                <div className={error ? 'cr-error' : 'cr-hint'}>{error || 'Add up to 6 related PRs. Nothing posts to GitHub until you publish.'}</div>
                {cfg && effectiveSetup && <div className="cr-plan">
                  <button onClick={() => showPanel({ tab: 'Setup' })}><I n="sliders" s={13} />
                    {({ low: 'All levels', medium: 'Medium +', high: 'High only' })[effectiveSetup.minSeverity]} · {effectiveSetup.checklists.filter((c) => c.on).length} checklists
                  </button>
                </div>}
              </div>
              <div className="cr-list-tools">
                <nav className="cr-tabs" aria-label="Review queues">
                  <button aria-pressed={tab === 'All'} onClick={() => setTab('All')}>All</button>
                  {queueTabs.map(([key, label, kind]) => <button key={key} aria-pressed={key === tab} onClick={() => setTab(key)}>{label}<span>{
                    loading.includes(kind) || (kind === 'merged' && !mergeStatus.done && !mergeRows.length) ? '…' : requests.filter((p) => p.kind === kind).length
                  }</span></button>)}
                  <button aria-pressed={tab === 'History'} onClick={() => setTab('History')}>History</button>
                </nav>
                <div className="cr-inbox-toolbar">
                  <label className="cr-search"><I n="search" /><input type="search" aria-label="Search reviews and pull requests" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
                  {tab !== 'History' && <div className="cr-queue-options">
                    {(tab === 'All' || tab === 'Requested') && <select className="inp" aria-label="Review request status" value={reviewStatus}
                      onChange={(e) => setReviewStatus(e.target.value as RequestStatus | '')}>
                      <option value="">All request statuses</option>
                      {Object.entries(requestStatusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>}
                    <label><input type="checkbox" checked={grouped} onChange={(e) => groupRows(e.target.checked)} />Group by repository</label>
                  </div>}
                  <div className="cr-inbox-actions">
                    <button className="ib" disabled={tab === 'Merged' ? mergeStatus.loading : !!loading.length} aria-label="Refresh pull requests" title="Refresh pull requests" onClick={tab === 'Merged' ? restartMerges : loadPrs}><span className={loading.length ? 'spin' : ''}><I n="refresh" /></span></button>
                    <button type="button" className="btn gh sm" aria-expanded={showViews} onClick={() => setShowViews(!showViews)}>Inbox views</button>
                  </div>
                </div>
              </div>
              {showViews && <div className="cr-inbox-views">
                <select className="inp" aria-label="Saved inbox view" value={savedName} onChange={(e) => {
                  const view = views.find((v) => v.name === e.target.value)
                  selectView(view?.name ?? '')
                  setViewName(view?.name ?? '')
                  setTab(view?.tab === 'Mine' ? 'Awaiting' : view?.tab ?? 'All'); setQuery(view?.query ?? ''); setRepo(view?.repo ?? ''); setUpdated(view?.updated ?? false)
                  setReviewStatus(view?.status ?? ''); groupRows(view?.grouped ?? false)
                }}><option value="">All inbox items</option>{views.map((v) => <option key={v.name}>{v.name}</option>)}</select>
                <select className="inp" aria-label="Inbox repository" value={repo} onChange={(e) => setRepo(e.target.value)}>
                  <option value="">All repositories</option>
                  {repo && !repos.includes(repo) && <option>{repo}</option>}
                  {repos.map((p) => <option key={p}>{p}</option>)}
                </select>
                <label><input type="checkbox" checked={updated} onChange={(e) => setUpdated(e.target.checked)} />Updated since last review</label>
                <form onSubmit={(e) => {
                  e.preventDefault()
                  const name = viewName.trim()
                  if (!name) return
                  saveViews([...views.filter((v) => v.name !== name), { name, tab, query, repo, updated, status: reviewStatus, grouped }])
                  selectView(name)
                }}>
                  <input className="inp" aria-label="Inbox view name" placeholder="View name" value={viewName} maxLength={48} onChange={(e) => setViewName(e.target.value)} />
                  <button type="submit" className="btn sm" disabled={!viewName.trim()}>Save view</button>
                  {savedName && <button type="button" className="btn gh sm" onClick={() => { saveViews(views.filter((v) => v.name !== savedName)); selectView(''); setViewName('') }}>Delete view</button>}
                </form>
              </div>}
              {signedOut && tab !== 'History' && <div className="cr-error" role="alert">
                GitHub is signed out, so your pull requests can’t load. <button className="linkish" onClick={() => set({ settingsOpen: true, settingsTab: 'accounts' })}>Sign in</button> <button className="linkish" onClick={retryQueues}>Retry</button>
              </div>}
              {queueTabs.map(([filter, title, kind]) => {
                if (signedOut || (tab !== 'All' && tab !== filter)) return null
                const list = requests.filter((p) => p.kind === kind).sort((a, b) => Number(pins.includes(b.url)) - Number(pins.includes(a.url)) || b.updatedAt.localeCompare(a.updatedAt))
                const limit = renderLimit[kind] ?? 40
                const groups = new Map<string, Pr[]>()
                for (const p of list.slice(0, limit)) {
                  const key = grouped ? p.repo : ''
                  const rows = groups.get(key) ?? []
                  rows.push(p)
                  groups.set(key, rows)
                }
                const active = kind === 'merged' ? mergeStatus.loading : loading.includes(kind)
                const empty = kind === 'requested' ? 'No open PRs request your review.' : kind === 'awaiting' ? 'None of your open PRs are awaiting review.' :
                  kind === 'reviewed' ? 'No submitted reviews found.' : 'No merges by your GitHub account found.'
                return <section key={kind} className="cr-queue-section">
                  <h3>{title}<span>{list.length}</span></h3>
                  {queueErrors[kind] && <div className="cr-error" role="alert">{queueErrors[kind]} <button className="linkish" onClick={() => {
                    if (kind === 'merged') {
                      setQueueErrors((errors) => ({ ...errors, merged: undefined }))
                      setMergeStatus((prev) => ({ ...prev, loading: true }))
                      setMergeJob((job) => job + 1)
                    } else void loadQueue(kind)
                  }}>Retry</button></div>}
                  {kind === 'merged' && <div className="cr-merge-status">
                    {active ? <><span role="status">Checking merge history · {mergeStatus.checked.toLocaleString()} PRs checked</span>
                      <button type="button" className="btn gh sm" onClick={() => setMergeStatus((prev) => ({ ...prev, loading: false }))}>Pause</button></> :
                      !mergeJob ? <button className="btn sm" onClick={restartMerges}>Load merge history</button> :
                        mergeStatus.done ? <span>{mergeStatus.checked.toLocaleString()} merged PRs checked across your accessible repositories</span> :
                          !queueErrors.merged && <button type="button" className="btn sm" onClick={() => setMergeStatus((prev) => ({ ...prev, loading: true }))}>Resume merge history</button>}
                  </div>}
                  {!list.length && !queueErrors[kind] && (kind !== 'merged' || mergeStatus.done) && <div className="cr-none">{active ? 'Loading pull requests…' : query || repo || updated || (kind === 'requested' && reviewStatus) ? 'No matching pull requests' : empty}</div>}
                  {[...groups].map(([group, entries]) => <div key={group} className={group ? 'cr-queue-group' : undefined}>
                    {group && <h4 className="mono">{group}</h4>}
                    {entries.map((p) => {
                    const run = kind === 'requested' ? latest.get(p.url.toLowerCase()) : undefined
                    const action = run ? () => open(run.id) : kind === 'requested' || kind === 'awaiting' ? () => void start([p.url]) :
                      () => void api.call('openExternal', p.url)
                    const status = requestStatus(p, run)
                    return <div className="cr-item cr-pr-row" key={p.url}>
                    <I n="pr" s={17} color="var(--ok)" />
                    <button className="cr-open" title={p.url} onClick={() => setInspecting(p)}>
                      <strong>{p.title}</strong><span>{p.repo} #{p.number} · {p.author}</span>
                    </button>
                    <div className="cr-item-meta">
                      {kind === 'requested' && <span className={`cr-todo-status ${status}`}>{requestStatusLabels[status]}</span>}
                      <time>{age(p.updatedAt)}</time>
                    </div>
                    <div className="cr-item-actions">
                      <button className={'ib cr-pin' + (pins.includes(p.url) ? ' on' : '')} title={pins.includes(p.url) ? 'Unpin' : 'Pin to the top'} aria-pressed={pins.includes(p.url)} aria-label={`Pin ${p.title}`} onClick={() => togglePin(p.url)}><I n="pin" s={14} /></button>
                      <button className="ib" title="Add to new review" aria-label={`Add ${p.title} to new review`} disabled={urls.includes(p.url) || urls.length >= 6} onClick={() => pick(p)}><I n="plus" /></button>
                      <button className="btn sm" disabled={busy} onClick={action}>{run ? 'Open review' : kind === 'requested' || kind === 'awaiting' ? 'Review' : 'Open on GitHub'}</button>
                    </div>
                  </div>})}</div>)}
                  {list.length > limit && <button type="button" className="btn sm" onClick={() => setRenderLimit((prev) => ({ ...prev, [kind]: limit + 40 }))}>Show more ({list.length - limit})</button>}
                </section>
              })}
              {(tab === 'All' || tab === 'History') && <section className="cr-queue-section">
                <h3>Past reviews<span>{past.length}</span></h3>
                {!past.length && <div className="cr-none">{query ? 'No matching reviews' : 'Your reviews will appear here.'}</div>}
                {past.map((r) => <div className="cr-item" key={r.id}>
                  {r.status === 'running' ? <span className="pc-ic spin" /> : <I n={r.status === 'done' ? 'check' : 'x'} s={17} color={r.status === 'done' ? 'var(--ok)' : 'var(--bd)'} />}
                  <button className="cr-open" onClick={() => open(r.id)}>
                    <strong>{r.pr.title}</strong>
                    <span>{r.local ? `${r.pr.repo} · Local` : `${r.pr.owner}/${r.pr.repo} #${r.pr.number}`}{r.related?.length ? ` + ${r.related.length} related` : ''} · {r.status === 'done' ? `${r.comments.filter((c) => !c.resolved).length} open / ${r.comments.length} findings` : r.status === 'running' ? r.stage : r.error}</span>
                  </button>
                  <time title={new Date(r.createdAt).toLocaleString()}>{age(r.createdAt)}</time>
                  <button className="ib cr-del" aria-label="Delete review" title="Delete review" onClick={() => void remove(r.id)}><I n="trash" /></button>
                </div>)}
              </section>}
            </div>
          </div>
        )}
        {cfg && showSetup && <><button className="cr-shade" aria-label="Dismiss settings" onClick={() => setSetup(false)} /><ReviewSettings scopes={scopes} request={request}
          cfg={cfg} setCfg={setCfg} editGuidance={editGuidance} reviews={reviews} onOpenReview={open}
          close={() => setSetup(false)} run={!cur ? { mode: options, onChange: setOptions } : undefined} /></>}
        {inspecting && <PullPreview pr={inspecting} run={latest.get(inspecting.url.toLowerCase())} busy={busy}
          canAdd={urls.length < 6 && !urls.includes(inspecting.url)} close={() => setInspecting(null)} pick={() => pick(inspecting)}
          start={() => void start([inspecting.url])} open={open} />}
        {showManual && <ManualReviewComments entries={manualComments} close={() => setShowManual(false)} onChange={setManualComments} />}
      </div>
    </div>
  )
}

export { EffortIcon } from './Composer'
