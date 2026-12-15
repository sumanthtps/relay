import { useEffect, useMemo, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { Dropdown } from './Dropdown'
import { EffortPicker, EffortIcon, engineColor } from './Composer'
import { modelOptions } from './Settings'
import { Markdown } from './md'
import { api, safe, toast, useStore } from './store'
import type { Effort } from '../../shared/types'

type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>
type Config = Awaited<ReturnType<typeof api.call<'crConfig'>>>
type Pr = Awaited<ReturnType<typeof api.call<'crPrs'>>>[number]

const SEV: Record<string, string> = { high: 'var(--bd)', medium: 'var(--wn)', low: 'var(--tx3)' }

function tokens(u?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } | null): string {
  if (!u) return ''
  const t = u.inputTokens + u.outputTokens + u.cacheWriteTokens
  return t >= 1000 ? `${(t / 1000).toFixed(1)}k` : String(t)
}

function useReviews(): [Review[], (r: Review) => void] {
  const [list, setList] = useState<Review[]>([])
  const tick = useStore((s) => s.crTick)
  useEffect(() => { void api.call('crList').then(setList).catch(() => {}) }, [tick])
  return [list, (r) => setList((l) => [r, ...l.filter((x) => x.id !== r.id)])]
}

function Comment({ r, c, selected, onSelect }: { r: Review; c: Review['comments'][number]; selected: boolean; onSelect: (v: boolean) => void }) {
  const [edit, setEdit] = useState(false)
  const [d, setD] = useState({ title: c.title, detail: c.detail, suggestion: c.suggestion ?? '' })
  const [busy, setBusy] = useState(false)
  const publish = async () => {
    if (!confirm(`Post this comment on ${r.pr.owner}/${r.pr.repo}#${r.pr.number} as you?`)) return
    setBusy(true)
    const url = await safe(api.call('crPublishOne', r.id, c.id))
    setBusy(false)
    if (url) toast('Comment posted')
  }
  return (
    <div className={`cr-comment${c.published ? ' done' : ''}`}>
      <div className="cr-c-head">
        {!c.published && <input type="checkbox" aria-label="Include in review" checked={selected} onChange={(e) => onSelect(e.target.checked)} />}
        <span className="cr-sev" style={{ color: SEV[c.severity], borderColor: SEV[c.severity] }}>{c.severity}</span>
        <span className="cr-loc mono" title={`${c.file}${c.line ? `:${c.line}` : ''}`}>{c.file}{c.line ? `:${c.line}` : ''}</span>
        <span className="cr-by">{c.reviewers.map((x) => <span key={x} className="cr-chip">{x}</span>)}</span>
        <span style={{ flex: 1 }} />
        {!c.published && <button type="button" className="ib sm" title="Edit" aria-label="Edit comment" onClick={() => setEdit(!edit)}><I n="edit" s={13} /></button>}
        {c.published ? (
          <button type="button" className="btn gh sm" onClick={() => void api.call('openExternal', c.published!)}>Posted <I n="link" s={12} /></button>
        ) : (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void publish()}>{busy ? 'Posting…' : 'Publish'}</button>
        )}
      </div>
      {edit ? (
        <div className="cr-edit">
          <input className="inp" value={d.title} aria-label="Title" onChange={(e) => setD({ ...d, title: e.target.value })} />
          <textarea className="inp" value={d.detail} aria-label="Detail" onChange={(e) => setD({ ...d, detail: e.target.value })} />
          <textarea className="inp" value={d.suggestion} placeholder="Suggestion (optional)" aria-label="Suggestion" onChange={(e) => setD({ ...d, suggestion: e.target.value })} />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" className="btn gh sm" onClick={() => setEdit(false)}>Cancel</button>
            <button type="button" className="btn pr sm" onClick={() => void safe(api.call('crUpdateComment', r.id, c.id, { ...d, suggestion: d.suggestion || null })).then(() => setEdit(false))}>Save</button>
          </div>
        </div>
      ) : (
        <>
          <div className="cr-title">{c.title}</div>
          <div className="cr-detail"><Markdown text={c.detail} /></div>
          {c.suggestion && <div className="cr-sugg"><Markdown text={`**Suggestion:** ${c.suggestion}`} /></div>}
        </>
      )}
    </div>
  )
}

function ReviewView({ r }: { r: Review }) {
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [event, setEvent] = useState<'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'>('COMMENT')
  const [channel, setChannel] = useState('')
  const [busy, setBusy] = useState(false)
  const catalog = useStore((s) => s.catalog)
  const label = (m: string) => catalog.find((x) => x.id === m)?.label ?? m
  useEffect(() => { setSel(new Set(r.comments.filter((c) => !c.published).map((c) => c.id))) }, [r.id, r.comments.length])
  const open = r.comments.filter((c) => !c.published)
  const counts = { high: r.comments.filter((c) => c.severity === 'high').length, medium: r.comments.filter((c) => c.severity === 'medium').length, low: r.comments.filter((c) => c.severity === 'low').length }
  const publishAll = async () => {
    const n = [...sel].filter((id) => open.some((c) => c.id === id)).length
    const verb = event === 'APPROVE' ? 'approve' : event === 'REQUEST_CHANGES' ? 'request changes on' : 'comment on'
    if (!confirm(`Post a review to ${verb} ${r.pr.owner}/${r.pr.repo}#${r.pr.number} as you, with ${n} comment${n === 1 ? '' : 's'}?`)) return
    setBusy(true)
    const url = await safe(api.call('crPublishAll', r.id, event, [...sel]))
    setBusy(false)
    if (url) toast('Review posted')
  }
  return (
    <div className="cr-main scroll">
      <div className="cr-pr">
        <div className="cr-pr-title">{r.pr.title}</div>
        <div className="cr-pr-meta">
          <button type="button" className="linkish" onClick={() => void api.call('openExternal', r.pr.url)}>{r.pr.owner}/{r.pr.repo}#{r.pr.number}</button>
          {r.pr.author && <span>· {r.pr.author}</span>}
          {r.pr.head && <span className="mono">· {r.pr.head} → {r.pr.base}</span>}
          {r.pr.changedFiles > 0 && <span>· <span style={{ color: 'var(--ok)' }}>+{r.pr.additions}</span> <span style={{ color: 'var(--bd)' }}>−{r.pr.deletions}</span> in {r.pr.changedFiles} files</span>}
        </div>
      </div>
      <div className="cr-runs">
        {r.reviewers.map((x, i) => (
          <span key={i} className={`cr-run ${x.status}`} title={x.error ?? `${label(x.model)} · ${x.effort} effort${x.usage ? ` · ${tokens(x.usage)} tokens · ${x.seconds}s` : ''}`}>
            {x.status === 'running' ? <span className="pc-ic spin" /> : x.status === 'done' ? <I n="check" s={12} /> : <I n="x" s={12} />}
            <span className="dot" style={{ background: engineColor(catalog.find((m) => m.id === x.model)?.engine ?? 'claude'), width: 6, height: 6 }} />
            {label(x.model)}{x.status === 'done' ? ` · ${x.found}` : ''}{x.usage ? ` · ${tokens(x.usage)}` : ''}
          </span>
        ))}
        {r.consolidator && <span className={`cr-run ${r.consolidator.status}`} title={r.consolidator.error ?? 'Merges and ranks all comments'}>
          {r.consolidator.status === 'running' ? <span className="pc-ic spin" /> : <I n="threads" s={12} />}{label(r.consolidator.model)} merge{r.consolidator.usage ? ` · ${tokens(r.consolidator.usage)}` : ''}
        </span>}
        {r.status === 'running' && <button type="button" className="btn gh sm" onClick={() => void api.call('crStop', r.id)}>Stop</button>}
      </div>
      {r.status === 'running' && <div className="cr-stage"><span className="pc-ic spin" /> {r.stage}</div>}
      {r.status === 'failed' && <div className="cr-error">{r.error}</div>}
      {r.summary && <div className="cr-summary"><Markdown text={r.summary} /></div>}
      {r.status === 'done' && (
        <div className="cr-counts">
          <span style={{ color: SEV.high }}>{counts.high} high</span> · <span style={{ color: SEV.medium }}>{counts.medium} medium</span> · <span>{counts.low} low</span>
          {open.length > 0 && <button type="button" className="linkish" onClick={() => setSel(sel.size === open.length ? new Set() : new Set(open.map((c) => c.id)))}>{sel.size === open.length ? 'Clear selection' : 'Select all'}</button>}
        </div>
      )}
      {r.comments.map((c) => <Comment key={c.id} r={r} c={c} selected={sel.has(c.id)} onSelect={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(c.id); else n.delete(c.id); return n })} />)}
      {r.status === 'done' && r.comments.length === 0 && <div className="cr-empty">No problems found.</div>}
      {r.status === 'done' && (
        <div className="cr-publish">
          <div className="seg" role="radiogroup" aria-label="Review type">
            {([['COMMENT', 'Comment'], ['APPROVE', 'Approve'], ['REQUEST_CHANGES', 'Request changes']] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={event === v} className={event === v ? 'on' : ''} onClick={() => setEvent(v)}>{l}</button>)}
          </div>
          <button type="button" className="btn pr sm" disabled={busy || (event !== 'APPROVE' && ![...sel].some((id) => open.some((c) => c.id === id)))} onClick={() => void publishAll()}>{busy ? 'Posting…' : `Publish review${sel.size ? ` (${[...sel].filter((id) => open.some((c) => c.id === id)).length})` : ''}`}</button>
          <span style={{ flex: 1 }} />
          <ConnectorIcon name="slack" size={16} />
          <input className="inp" style={{ width: 140, height: 28, fontSize: 12.5 }} placeholder="#channel" aria-label="Slack channel" value={channel} onChange={(e) => setChannel(e.target.value)} />
          <button type="button" className="btn gh sm" disabled={!channel.trim()} onClick={() => { if (confirm(`Post the review summary to ${channel} on Slack?`)) void safe(api.call('crShareSlack', r.id, channel)).then((u) => u && toast('Shared to Slack')) }}>Share</button>
        </div>
      )}
      {r.reviewUrl && <button type="button" className="linkish" onClick={() => void api.call('openExternal', r.reviewUrl!)}>Open the posted review</button>}
    </div>
  )
}

function SidePanel({ cfg, setCfg }: { cfg: Config; setCfg: (p: Partial<Config>) => void }) {
  const catalog = useStore((s) => s.catalog)
  const [focus, setFocus] = useState('')
  const [notion, setNotion] = useState('')
  const [openList, setOpenList] = useState<string | null>(null)
  const [conns, setConns] = useState<{ notion: boolean; slack: boolean }>({ notion: false, slack: false })
  useEffect(() => { void api.call('connectorStatus', null, false).then((rows) => setConns({ notion: rows.some((r) => r.id === 'notion' && r.claude.state === 'connected'), slack: rows.some((r) => r.id === 'slack' && r.claude.state === 'connected') })).catch(() => {}) }, [])
  const opts = modelOptions(catalog)
  const eff = (m: string) => catalog.find((x) => x.id === m)?.efforts ?? ['low', 'medium', 'high']
  return (
    <aside className="cr-side scroll">
      <div className="cr-sec">Reviewers</div>
      {cfg.reviewers.map((rv, i) => (
        <div key={i} className="cr-rv">
          <Dropdown label="Reviewer model" value={rv.model} options={opts} compact onChange={(v) => setCfg({ reviewers: cfg.reviewers.map((x, j) => (j === i ? { ...x, model: v } : x)) })} />
          <EffortPicker compact value={rv.effort} efforts={eff(rv.model)} onPick={(e: Effort) => setCfg({ reviewers: cfg.reviewers.map((x, j) => (j === i ? { ...x, effort: e } : x)) })} />
          <span style={{ flex: 1 }} />
          <button type="button" className="ib sm" aria-label="Remove reviewer" disabled={cfg.reviewers.length < 2} onClick={() => setCfg({ reviewers: cfg.reviewers.filter((_, j) => j !== i) })}><I n="x" s={12} /></button>
        </div>
      ))}
      {cfg.reviewers.length < 6 && <button type="button" className="linkish" onClick={() => setCfg({ reviewers: [...cfg.reviewers, { model: 'haiku', effort: 'medium' }] })}><I n="plus" s={12} /> Add reviewer</button>}
      <div className="cr-lbl">Merges the comments</div>
      <div className="cr-rv">
        <Dropdown label="Consolidator model" value={cfg.consolidator.model} options={opts} compact onChange={(v) => setCfg({ consolidator: { ...cfg.consolidator, model: v } })} />
        <EffortPicker compact value={cfg.consolidator.effort} efforts={eff(cfg.consolidator.model)} onPick={(e: Effort) => setCfg({ consolidator: { ...cfg.consolidator, effort: e } })} />
      </div>
      <div className="cr-sec">Checklists</div>
      {cfg.checklists.map((c, i) => (
        <div key={c.id} className="cr-cl">
          <div className="cr-rv">
            <label className="cr-check"><input type="checkbox" checked={c.on} onChange={(e) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) })} />{c.name}</label>
            <span className="cr-n">{c.items.length}</span>
            <button type="button" className="ib sm" aria-label={`Edit ${c.name}`} onClick={() => setOpenList(openList === c.id ? null : c.id)}><I n={openList === c.id ? 'chev' : 'chevr'} s={12} /></button>
          </div>
          {openList === c.id && <textarea className="inp cr-items" aria-label={`${c.name} items`} value={c.items.join('\n')} onChange={(e) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, items: e.target.value.split('\n').filter((l, k, a) => l.trim() || k === a.length - 1) } : x)) })} />}
        </div>
      ))}
      <button type="button" className="linkish" onClick={() => { const name = prompt('Checklist name'); if (name?.trim()) setCfg({ checklists: [...cfg.checklists, { id: `c${Date.now()}`, name: name.trim(), items: [], on: true }] }) }}><I n="plus" s={12} /> New checklist</button>
      <div className="cr-sec">Options</div>
      <div className="cr-lbl">Focus areas</div>
      <div className="cr-chips">{cfg.focus.map((f) => <span key={f} className="cr-chip">{f}<button type="button" aria-label={`Remove ${f}`} onClick={() => setCfg({ focus: cfg.focus.filter((x) => x !== f) })}>×</button></span>)}
        <input className="inp" style={{ height: 26, fontSize: 12, width: 120 }} placeholder="Add, e.g. auth" value={focus} onChange={(e) => setFocus(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && focus.trim()) { setCfg({ focus: [...cfg.focus, focus.trim()] }); setFocus('') } }} />
      </div>
      <div className="cr-lbl">Lowest severity shown</div>
      <div className="seg">{(['low', 'medium', 'high'] as const).map((v) => <button key={v} type="button" className={cfg.minSeverity === v ? 'on' : ''} onClick={() => setCfg({ minSeverity: v })}>{v}</button>)}</div>
      <div className="cr-lbl">Ignore paths</div>
      <textarea className="inp cr-items" aria-label="Ignore paths" value={cfg.ignore.join('\n')} onChange={(e) => setCfg({ ignore: e.target.value.split('\n') })} />
      <div className="cr-sec">Connections</div>
      <div className="cr-rv"><ConnectorIcon name="notion" size={16} /><span>Notion</span><span style={{ flex: 1 }} /><span className="cr-n">{conns.notion ? 'connected' : 'not connected'}</span></div>
      <div className="cr-chips">{cfg.notionLinks.map((l) => <span key={l} className="cr-chip" title={l}>{l.replace(/^https?:\/\/(www\.)?notion\.so\//, '').slice(0, 28)}<button type="button" aria-label="Remove link" onClick={() => setCfg({ notionLinks: cfg.notionLinks.filter((x) => x !== l) })}>×</button></span>)}</div>
      <input className="inp" style={{ height: 28, fontSize: 12 }} disabled={!conns.notion} placeholder={conns.notion ? 'Paste a Notion spec link' : 'Connect Notion in Plugins'} value={notion} onChange={(e) => setNotion(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && /^https:\/\//.test(notion.trim())) { setCfg({ notionLinks: [...cfg.notionLinks, notion.trim()] }); setNotion('') } }} />
      <div className="cr-rv"><ConnectorIcon name="slack" size={16} /><span>Slack</span><span style={{ flex: 1 }} /><span className="cr-n">{conns.slack ? 'connected' : 'not connected'}</span></div>
    </aside>
  )
}

export function CodeReviewPage() {
  const [cfg, setCfgState] = useState<Config | null>(null)
  const [reviews, upsert] = useReviews()
  const [current, setCurrent] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [prs, setPrs] = useState<Pr[] | null>(null)
  const [prErr, setPrErr] = useState<string | null>(null)
  useEffect(() => { void api.call('crConfig').then(setCfgState) }, [])
  const loadPrs = () => { setPrErr(null); void api.call('crPrs').then(setPrs).catch((e) => { setPrs([]); setPrErr((e as Error).message) }) }
  useEffect(loadPrs, [])
  const setCfg = (p: Partial<Config>) => { if (!cfg) return; const next = { ...cfg, ...p }; setCfgState(next); void api.call('crSetConfig', p) }
  const start = async (link: string) => {
    const r = await safe(api.call('crStart', link))
    if (r) { upsert(r); setCurrent(r.id); setUrl('') }
  }
  const cur = reviews.find((r) => r.id === current) ?? null
  const byKind = useMemo(() => ({ requested: (prs ?? []).filter((p) => p.kind === 'requested'), mine: (prs ?? []).filter((p) => p.kind === 'mine') }), [prs])
  return (
    <div className="cr">
      <header className="cr-head drag"><span className="cr-h">Code review</span></header>
      <div className="cr-body">
        <nav className="cr-left scroll">
          <div className="cr-new nodrag">
            <input className="inp" placeholder="Paste a GitHub PR link" aria-label="Pull request link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && url.trim() && void start(url.trim())} />
            <button type="button" className="btn pr sm" disabled={!/github\.com\/.+\/pull\/\d+/.test(url)} onClick={() => void start(url.trim())}>Review</button>
          </div>
          {prErr && <div className="cr-n" style={{ padding: '4px 8px' }}>{prErr}</div>}
          {([['Review requests', byKind.requested], ['Your pull requests', byKind.mine]] as const).map(([t, list]) => (
            <div key={t}>
              <div className="cr-sec" style={{ display: 'flex', alignItems: 'center' }}>{t}<span style={{ flex: 1 }} />{t === 'Review requests' && <button type="button" className="ib sm" aria-label="Refresh pull requests" onClick={loadPrs}><I n="refresh" s={12} /></button>}</div>
              {prs === null && <div className="cr-n" style={{ padding: '2px 8px' }}>Loading…</div>}
              {prs && list.length === 0 && <div className="cr-n" style={{ padding: '2px 8px' }}>None open</div>}
              {list.map((p) => (
                <button key={p.url} type="button" className="cr-item" title={p.url} onClick={() => void start(p.url)}>
                  <span className="cr-item-t">{p.title}</span>
                  <span className="cr-item-s">{p.repo}#{p.number} · {p.author}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="cr-sec">Past reviews</div>
          {reviews.map((r) => (
            <div key={r.id} className={`cr-item ${current === r.id ? 'on' : ''}`} role="button" tabIndex={0} onClick={() => setCurrent(r.id)} onKeyDown={(e) => e.key === 'Enter' && setCurrent(r.id)}>
              <span className="cr-item-t"><span className={`dot${r.status === 'running' ? ' pulse' : ''}`} style={{ background: r.status === 'done' ? 'var(--ok)' : r.status === 'running' ? 'var(--ac)' : 'var(--bd)', marginRight: 6 }} />{r.pr.title}</span>
              <span className="cr-item-s">{r.pr.repo}#{r.pr.number} · {r.comments.length} comments<button type="button" className="ib sm cr-del" aria-label="Delete review" onClick={(e) => { e.stopPropagation(); if (confirm('Delete this review from Relay? Nothing on GitHub changes.')) void api.call('crDelete', r.id).then(() => { if (current === r.id) setCurrent(null); void api.call('crList').then(() => upsert({ ...r, id: '__gone__' })) }) }}><I n="trash" s={11} /></button></span>
            </div>
          ))}
        </nav>
        {cur ? <ReviewView r={cur} /> : (
          <div className="cr-main cr-empty-state">
            <I n="pr" s={30} />
            <div style={{ fontSize: 15, color: 'var(--tx)', fontWeight: 600 }}>Review a pull request</div>
            <div>Paste a link or pick a PR. {cfg ? `${cfg.reviewers.length} reviewers` : 'Reviewers'} read it in parallel, then one model merges and ranks their comments. Nothing is posted until you choose Publish.</div>
          </div>
        )}
        {cfg && <SidePanel cfg={cfg} setCfg={setCfg} />}
      </div>
    </div>
  )
}

export { EffortIcon }
