import { useEffect, useRef, useState } from 'react'
import { I } from './icons'
import { ReviewSettings, modelName, useReviewConfig } from './ReviewSettings'
import { ReviewWorkspace } from './ReviewWorkspace'
import { reviewLinks } from '../../shared/reviewDiff'
import './review.css'
import { api, safe, useStore } from './store'

type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>
type Pr = Awaited<ReturnType<typeof api.call<'crPrs'>>>[number]

function age(value: number | string) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function CodeReviewPage() {
  const catalog = useStore((s) => s.catalog)
  const hidden = useStore((s) => s.sidebarHidden)
  const tick = useStore((s) => s.crTick)
  const { cfg, setCfg } = useReviewConfig()
  const [reviews, setReviews] = useState<Review[]>([])
  const [current, setCurrent] = useState<string | null>(null)
  const [setup, setSetup] = useState<boolean | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [prs, setPrs] = useState<Pr[]>([])
  const [loading, setLoading] = useState(true)
  const [prErr, setPrErr] = useState('')
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('All')
  const input = useRef<HTMLTextAreaElement>(null)
  const cur = reviews.find((r) => r.id === current)
  const { urls, error, focus } = reviewLinks(url)
  const [security, setSecurity] = useState(false)
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('thunder:pinned-prs') ?? '[]') } catch { return [] } })
  const togglePin = (u: string) => { const n = pins.includes(u) ? pins.filter((x) => x !== u) : [u, ...pins].slice(0, 50); setPins(n); localStorage.setItem('thunder:pinned-prs', JSON.stringify(n)) }
  const loadPrs = () => {
    setLoading(true)
    setPrErr('')
    void api.call('crPrs').then(setPrs).catch((e) => setPrErr(e.message)).finally(() => setLoading(false))
  }
  useEffect(loadPrs, [])
  useEffect(() => {
    let live = true
    void safe(api.call('crList')).then((rows) => { if (live && rows) setReviews(rows) })
    return () => { live = false }
  }, [tick])
  const open = (id: string | null) => { setCurrent(id); setSetup(null) }
  const start = async (links: string[]) => {
    if (busy || !links.length) return
    setBusy(true)
    const mode = links === urls ? { focus: focus || undefined, security } : { security }
    const r = await safe(links.length === 1 ? api.call('crStart', links[0]!, mode) : api.call('crStartMany', links, mode))
    setBusy(false)
    if (r) {
      setReviews((rows) => rows.some((x) => x.id === r.id) ? rows : [r, ...rows])
      open(r.id)
      if (links === urls) setUrl((draft) => draft === url ? '' : draft)
    }
  }
  const remove = async (id: string) => {
    if (!confirm('Delete this review from Thunder? Nothing on GitHub changes.')) return
    if (await safe(api.call('crDelete', id)) !== null) setReviews((rows) => rows.filter((x) => x.id !== id))
  }
  const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase().trim())
  const past = reviews.filter((r) => matches(`${r.pr.title} ${r.pr.owner}/${r.pr.repo}#${r.pr.number} ${r.pr.author} ${r.pr.head} ${r.status}`))
  const requests = prs.filter((p) => matches(`${p.title} ${p.repo}#${p.number} ${p.author}`))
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
  const showSetup = setup ?? (!cur && !compact)
  return (
    <div className="cr" ref={page}>
      <header className="cr-head drag" style={hidden ? { paddingLeft: 178 } : undefined}>
        {cur ? <button className="btn gh sm nodrag" onClick={() => open(null)}><I n="back" />Code review</button> : <span className="cr-h">Code review</span>}
        {cur && <span className="cr-crumb">{cur.local ? cur.pr.repo : `${cur.pr.repo}#${cur.pr.number}`}</span>}
        <div className="cr-actions nodrag">
          {cur && !cur.local && cur.status !== 'running' && <button className="btn gh sm" disabled={busy} onClick={() => void start([cur.pr, ...(cur.related ?? [])].map((p) => p.url))}><I n="refresh" />Run again</button>}
          {cur && <button className="btn sm" onClick={() => open(null)}><I n="plus" />New review</button>}
          <button className="btn gh sm" title="Review settings" aria-label="Review settings" aria-expanded={showSetup} onClick={() => setSetup(!showSetup)}><I n="sliders" s={15} />Settings</button>
        </div>
      </header>
      <div className={`cr-body ${cur ? 'reading' : 'home'}`}>
        {cur ? <ReviewWorkspace key={cur.id} r={cur} compact={compact} /> : (
          <div className="cr-main scroll">
            <div className="cr-inbox">
              <div className="cr-kicker"><I n="pr" s={19} />New review</div>
              <div className="cr-composer">
                <textarea ref={input} autoFocus spellCheck={false} rows={Math.min(6, url.split('\n').length)} placeholder="Paste a GitHub pull request link, then optionally what to focus on" aria-label="Pull request link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void start(urls) }
                }} />
                <div className="cr-comp-row">
                  <button className="btn gh sm" onClick={() => setSetup(true)}><I n="threads" />{cfg ? `${cfg.reviewers.length} reviewer${cfg.reviewers.length === 1 ? '' : 's'}${cfg.reviewers.length > 1 ? ' · merged by ' + modelName(cfg.consolidator.model, catalog) : ''}` : 'Review settings'}</button>
                  <button className={'btn gh sm cr-toggle' + (security ? ' on' : '')} aria-pressed={security} title="Security review: look only for exploitable problems" onClick={() => setSecurity(!security)}><I n="shield" />Security</button>
                  {focus && urls.length > 0 && <span className="cr-focus" title="One-off focus for this review">Focus: {focus}</span>}
                  <span style={{ flex: 1 }} />
                  <button className="btn cr-primary" aria-label="Start review" disabled={busy || !urls.length} onClick={() => void start(urls)}>Start review{urls.length > 1 && ` (${urls.length})`}<I n="send" /></button>
                </div>
              </div>
              <div className={error ? 'cr-error' : 'cr-hint'}>{error || 'Add up to 6 related PRs. Nothing posts to GitHub until you publish.'}</div>
              <div className="cr-list-tools">
                <div className="cr-tabs">
                  {['All', 'Requested', 'Mine', 'History'].map((t) => <button key={t} aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</button>)}
                </div>
                <label className="cr-search"><I n="search" /><input type="search" aria-label="Search reviews and pull requests" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
                <button className="ib" disabled={loading} aria-label="Refresh pull requests" title="Refresh pull requests" onClick={loadPrs}><span className={loading ? 'spin' : ''}><I n="refresh" /></span></button>
              </div>
              {tab !== 'History' && prErr && <div className="cr-error" role="alert">{prErr} <button className="linkish" onClick={loadPrs}>Retry</button></div>}
              {([['Requested', 'Review requests', 'requested'], ['Mine', 'Your pull requests', 'mine']] as const).map(([filter, title, kind]) => {
                if (tab !== 'All' && tab !== filter) return null
                const list = requests.filter((p) => p.kind === kind).sort((a, b) => Number(pins.includes(b.url)) - Number(pins.includes(a.url)))
                return <section key={kind}>
                  <h3>{title}<span>{list.length}</span></h3>
                  {!list.length && !prErr && <div className="cr-none">{loading ? 'Loading pull requests…' : query ? 'No matching pull requests' : 'None open'}</div>}
                  {list.map((p) => <div className="cr-item" key={p.url}>
                    <I n="pr" s={17} color="var(--ok)" />
                    <button className="cr-open" disabled={busy} title={`Start review · ${p.url}`} onClick={() => void start([p.url])}>
                      <strong>{p.title}</strong><span>{p.repo} #{p.number} · {p.author}</span>
                    </button>
                    <time>{age(p.updatedAt)}</time>
                    <button className={'ib cr-pin' + (pins.includes(p.url) ? ' on' : '')} title={pins.includes(p.url) ? 'Unpin' : 'Pin to the top'} aria-pressed={pins.includes(p.url)} aria-label={`Pin ${p.title}`} onClick={() => togglePin(p.url)}><I n="pin" s={14} /></button>
                    <button className="ib" title="Add to new review" aria-label={`Add ${p.title} to new review`} disabled={urls.includes(p.url) || urls.length >= 6} onClick={() => pick(p)}><I n="plus" /></button>
                    <button className="btn sm" disabled={busy} onClick={() => void start([p.url])}>Review</button>
                  </div>)}
                </section>
              })}
              {(tab === 'All' || tab === 'History') && <section>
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
        {cfg && showSetup && <><button className="cr-shade" aria-label="Dismiss settings" onClick={() => setSetup(false)} /><ReviewSettings scopes={cur?.local ? [cur.local.github || cur.local.cwd] : cur ? [cur.pr, ...(cur.related ?? [])].map((p) => p.owner + '/' + p.repo) : urls.map((u) => u.split('/').slice(3, 5).join('/'))} cfg={cfg} setCfg={setCfg} close={() => setSetup(false)} /></>}
      </div>
    </div>
  )
}

export { EffortIcon } from './Composer'
