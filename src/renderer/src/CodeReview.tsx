import { useEffect, useMemo, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { Dropdown } from './Dropdown'
import { EffortPicker, EffortIcon, engineColor } from './Composer'
import { modelOptions } from './Settings'
import { Markdown } from './md'
import { api, safe, set, toast, useStore } from './store'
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

export type DLine = { t: ' ' | '+' | '-'; o: number | null; n: number | null; text: string }

export function parseDiff(diff: string): Map<string, DLine[][]> {
  const files = new Map<string, DLine[][]>()
  let hunks: DLine[][] | null = null
  let cur: DLine[] | null = null
  let o = 0
  let n = 0
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { const f = l.slice(4).replace(/^b\//, ''); hunks = []; files.set(f, hunks); cur = null; continue }
    if (l.startsWith('--- ') || l.startsWith('diff --git') || l.startsWith('index ')) continue
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l)
    if (h && hunks) { o = Number(h[1]); n = Number(h[2]); cur = []; hunks.push(cur); continue }
    if (!cur) continue
    if (l.startsWith('+')) cur.push({ t: '+', o: null, n: n++, text: l.slice(1) })
    else if (l.startsWith('-')) cur.push({ t: '-', o: o++, n: null, text: l.slice(1) })
    else if (l.startsWith(' ')) cur.push({ t: ' ', o: o++, n: n++, text: l.slice(1) })
  }
  return files
}

function snippet(files: Map<string, DLine[][]>, file: string, line: number | null): DLine[] {
  const hunks = files.get(file) ?? [...files.entries()].find(([k]) => k.endsWith(file) || file.endsWith(k))?.[1]
  if (!hunks || !line) return []
  for (const h of hunks) {
    const i = h.findIndex((x) => x.n === line)
    if (i < 0) continue
    let start = i
    while (start > 0 && i - start < 4 && (h[start - 1]!.t !== ' ' || i - start < 2)) start--
    return h.slice(start, Math.min(h.length, i + 2))
  }
  return []
}

function DiffBlock({ lines }: { lines: DLine[] }) {
  return (
    <table className="cr-diff"><tbody>
      {lines.map((l, i) => (
        <tr key={i} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}>
          <td className="ln">{l.o ?? ''}</td><td className="ln">{l.n ?? ''}</td><td className="sg">{l.t === ' ' ? '' : l.t}</td><td className="cd">{l.text}</td>
        </tr>
      ))}
    </tbody></table>
  )
}

export function Comment({ r, c, selected, onSelect, files, inline }: { r: Review; c: Review['comments'][number]; selected: boolean; onSelect: (v: boolean) => void; files: Map<string, DLine[][]>; inline?: boolean }) {
  const [edit, setEdit] = useState(false)
  const [d, setD] = useState({ title: c.title, detail: c.detail, suggestion: c.suggestion ?? '' })
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState('')
  const [copied, setCopied] = useState(false)
  const catalog = useStore((s) => s.catalog)
  const lines = snippet(files, c.file, c.line)
  const changed = lines.filter((l) => l.t !== ' ')
  const affected = `${c.file}${c.line ? `:${c.line}` : ''}\n${(changed.length ? changed : lines).map((l) => `${l.t === ' ' ? ' ' : l.t} ${l.text}`).join('\n')}`
  const publish = async () => {
    if (!confirm(`Post this comment on ${r.pr.owner}/${r.pr.repo}#${r.pr.number} as you?`)) return
    setBusy(true)
    const url = await safe(api.call('crPublishOne', r.id, c.id))
    setBusy(false)
    if (url) toast('Comment posted')
  }
  const sendReply = async () => {
    if (!reply.trim()) return
    if (c.published && !confirm('Post this reply on GitHub as you?')) return
    await safe(api.call('crReply', r.id, c.id, reply))
    setReply('')
  }
  if (c.resolved) return (
    <div className="cr-thread resolved">
      <div className="cr-file mono">{c.file}{c.line ? `:${c.line}` : ''}</div>
      <div className="cr-resolved"><I n="check" s={13} />{c.title}<span style={{ flex: 1 }} /><button type="button" className="btn gh sm" onClick={() => void api.call('crResolve', r.id, c.id, false)}>Unresolve</button></div>
    </div>
  )
  return (
    <div className={`cr-thread${inline ? ' inline' : ''}`}>
      {!inline && <div className="cr-file mono">{c.file}</div>}
      {!inline && lines.length > 0 && <DiffBlock lines={lines} />}
      <div className="cr-body-c">
        <div className="cr-c-head">
          {!c.published && !r.local && <input type="checkbox" aria-label="Include in review" checked={selected} onChange={(e) => onSelect(e.target.checked)} />}
          <span className="cr-who">{c.reviewers.map((x) => <span key={x} className="cr-chip">{x}</span>)}</span>
          <span style={{ flex: 1 }} />
          {!c.published && <button type="button" className="ib sm" title="Edit" aria-label="Edit comment" onClick={() => setEdit(!edit)}><I n="edit" s={13} /></button>}
          {r.local ? null : c.published ? (
            <button type="button" className="btn gh sm" onClick={() => void api.call('openExternal', c.published!)}>On GitHub <I n="link" s={12} /></button>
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
            {!inline && lines.length > 0 && <>
              <div className="cr-aff-l">Affected code:</div>
              <div className="cr-aff">
                <pre className="mono">{affected}</pre>
                <button type="button" className="ib sm cr-copy" title="Copy" aria-label="Copy affected code" onClick={() => { void api.call('copyText', affected); setCopied(true); setTimeout(() => setCopied(false), 1200) }}><I n={copied ? 'check' : 'copy'} s={13} /></button>
              </div>
            </>}
            {c.suggestion && <div className="cr-detail"><Markdown text={`**Suggestion:** ${c.suggestion}`} /></div>}
            <div className="cr-meta-l">Confidence: {(c.confidence ?? 0.5).toFixed(2)}<span title={`${c.reviewers.length} of ${r.reviewers.length} reviewers raised it`}> ({c.reviewers.length}/{r.reviewers.length})</span></div>
            <div className="cr-meta-l">Priority: <span style={{ color: SEV[c.severity] }}>{c.priority ?? (c.severity === 'high' ? 'P1' : c.severity === 'medium' ? 'P2' : 'P3')}</span></div>
          </>
        )}
        {(c.replies ?? []).map((x, i) => <div key={i} className="cr-reply-item"><span className="cr-me">You</span>{x.text}{x.url && <button type="button" className="linkish" onClick={() => void api.call('openExternal', x.url!)}><I n="link" s={11} /></button>}</div>)}
      </div>
      <div className="cr-reply">
        <input className="inp" placeholder={c.published ? 'Reply on GitHub…' : 'Reply…'} aria-label="Reply" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void sendReply()} />
      </div>
      <div className="cr-res"><button type="button" className="btn gh sm" onClick={() => void api.call('crResolve', r.id, c.id, true)}>Resolve conversation</button></div>
    </div>
  )
}

function ReviewView({ r }: { r: Review }) {
  const [diff, setDiff] = useState('')
  useEffect(() => { if (r.status === 'done') void api.call('crDiff', r.id).then(setDiff).catch(() => {}) }, [r.id, r.status])
  const files = useMemo(() => parseDiff(diff), [diff])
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
      {r.comments.map((c) => <Comment key={c.id} r={r} c={c} files={files} selected={sel.has(c.id)} onSelect={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(c.id); else n.delete(c.id); return n })} />)}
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

function modelName(id: string, catalog: { id: string; label: string }[]): string {
  return catalog.find((m) => m.id === id)?.label ?? id.replace(/^gpt-/i, 'GPT-').replace(/-([a-z])/g, (_, c: string) => ` ${c.toUpperCase()}`)
}

function Sec({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="crs">
      <div className="crs-h"><span>{title}</span>{action}</div>
      {children}
    </section>
  )
}

function Chips({ items, onRemove, onAdd, placeholder, mono, indent }: { items: string[]; onRemove: (v: string) => void; onAdd: (v: string) => void; placeholder: string; mono?: boolean; indent?: boolean }) {
  const [v, setV] = useState('')
  return (
    <div className={`crs-chips${indent ? ' indent' : ''}`}>
      {items.map((x) => <span key={x} className={`crs-chip${mono ? ' mono' : ''}`} title={x}>{x.length > 26 ? `${x.slice(0, 24)}…` : x}<button type="button" aria-label={`Remove ${x}`} onClick={() => onRemove(x)}><I n="x" s={10} /></button></span>)}
      <input className="crs-add" placeholder={placeholder} aria-label={placeholder} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && v.trim()) { onAdd(v.trim()); setV('') } }} />
    </div>
  )
}

function SidePanel({ cfg, setCfg }: { cfg: Config; setCfg: (p: Partial<Config>) => void }) {
  const catalog = useStore((s) => s.catalog)
  const [openList, setOpenList] = useState<string | null>(null)
  const [conns, setConns] = useState<{ notion: boolean; slack: boolean }>({ notion: false, slack: false })
  useEffect(() => { void api.call('connectorStatus', null, false).then((rows) => setConns({ notion: rows.some((r) => r.id === 'notion' && r.claude.state === 'connected'), slack: rows.some((r) => r.id === 'slack' && r.claude.state === 'connected') })).catch(() => {}) }, [])
  const opts = modelOptions(catalog)
  const eff = (m: string) => catalog.find((x) => x.id === m)?.efforts ?? ['low', 'medium', 'high']
  const engineOf = (m: string) => catalog.find((x) => x.id === m)?.engine ?? (m.startsWith('gpt') ? 'codex' : 'claude')
  const modelRow = (m: string, effort: Effort, onModel: (v: string) => void, onEffort: (e: Effort) => void, extra?: React.ReactNode) => (
    <div className="crs-row">
      <span className="dot" style={{ background: engineColor(engineOf(m)), width: 7, height: 7 }} />
      <Dropdown label="Model" value={m} options={opts} compact onChange={onModel} trigger={<span className="crs-model">{modelName(m, catalog)}<I n="chev" s={12} /></span>} />
      <span style={{ flex: 1 }} />
      <EffortPicker compact value={effort} efforts={eff(m)} onPick={onEffort} />
      {extra}
    </div>
  )
  return (
    <aside className="cr-side scroll">
      <Sec title="Reviewers" action={cfg.reviewers.length < 6 ? <button type="button" className="ib sm" title="Add reviewer" aria-label="Add reviewer" onClick={() => setCfg({ reviewers: [...cfg.reviewers, { model: 'haiku', effort: 'medium' }] })}><I n="plus" s={13} /></button> : null}>
        {cfg.reviewers.map((rv, i) => <div key={i}>{modelRow(rv.model, rv.effort,
          (v) => setCfg({ reviewers: cfg.reviewers.map((x, j) => (j === i ? { ...x, model: v } : x)) }),
          (e) => setCfg({ reviewers: cfg.reviewers.map((x, j) => (j === i ? { ...x, effort: e } : x)) }),
          <button type="button" className="ib sm crs-x" title="Remove" aria-label="Remove reviewer" disabled={cfg.reviewers.length < 2} onClick={() => setCfg({ reviewers: cfg.reviewers.filter((_, j) => j !== i) })}><I n="x" s={11} /></button>)}</div>)}
        <div className="crs-sub"><I n="threads" s={12} />Merged by</div>
        {modelRow(cfg.consolidator.model, cfg.consolidator.effort, (v) => setCfg({ consolidator: { ...cfg.consolidator, model: v } }), (e) => setCfg({ consolidator: { ...cfg.consolidator, effort: e } }), <span className="crs-xpad" />)}
      </Sec>
      <Sec title="Checklists" action={<button type="button" className="ib sm" title="New checklist" aria-label="New checklist" onClick={() => { const name = prompt('Checklist name'); if (name?.trim()) setCfg({ checklists: [...cfg.checklists, { id: `c${Date.now()}`, name: name.trim(), items: [], on: true }] }) }}><I n="plus" s={13} /></button>}>
        {cfg.checklists.map((c, i) => (
          <div key={c.id}>
            <div className="crs-row">
              <button type="button" className="crs-name" aria-expanded={openList === c.id} onClick={() => setOpenList(openList === c.id ? null : c.id)}><I n={openList === c.id ? 'chev' : 'chevr'} s={12} />{c.name}<span className="crs-n">{c.items.length}</span></button>
              <span style={{ flex: 1 }} />
              <label className="sw sm" aria-label={`Use ${c.name}`}><input type="checkbox" checked={c.on} onChange={(e) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) })} /><span className="tr"><span className="kn" /></span></label>
            </div>
            {openList === c.id && <Chips indent items={c.items} placeholder="Add a check" onRemove={(v) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, items: x.items.filter((y) => y !== v) } : x)) })} onAdd={(v) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, items: [...x.items, v] } : x)) })} />}
          </div>
        ))}
      </Sec>
      <Sec title="Options">
        <div className="crs-label">Focus</div>
        <Chips items={cfg.focus} placeholder="Add a focus area" onRemove={(v) => setCfg({ focus: cfg.focus.filter((x) => x !== v) })} onAdd={(v) => setCfg({ focus: [...cfg.focus, v] })} />
        <div className="crs-row" style={{ marginTop: 4 }}>
          <span className="crs-label" style={{ margin: 0 }}>Show from</span>
          <span style={{ flex: 1 }} />
          <div className="seg sm">{(['low', 'medium', 'high'] as const).map((v) => <button key={v} type="button" className={cfg.minSeverity === v ? 'on' : ''} onClick={() => setCfg({ minSeverity: v })}>{v[0]!.toUpperCase() + v.slice(1)}</button>)}</div>
        </div>
        <div className="crs-label">Ignore</div>
        <Chips mono items={cfg.ignore.filter(Boolean)} placeholder="Add a path or glob" onRemove={(v) => setCfg({ ignore: cfg.ignore.filter((x) => x !== v) })} onAdd={(v) => setCfg({ ignore: [...cfg.ignore, v] })} />
      </Sec>
      <Sec title="Connections">
        {(['notion', 'slack'] as const).map((k) => (
          <div key={k} className="crs-row">
            <ConnectorIcon name={k} size={16} />
            <span className="crs-cname">{k === 'notion' ? 'Notion' : 'Slack'}</span>
            <span className="crs-hint">{k === 'notion' ? 'specs as context' : 'share summaries'}</span>
            <span style={{ flex: 1 }} />
            {conns[k] ? <span className="crs-on"><I n="check" s={12} />On</span> : <button type="button" className="btn sm" onClick={() => set({ settingsOpen: true, settingsTab: 'connectors' })}>Connect</button>}
          </div>
        ))}
        {conns.notion && <Chips items={cfg.notionLinks} placeholder="Paste a Notion page link" onRemove={(v) => setCfg({ notionLinks: cfg.notionLinks.filter((x) => x !== v) })} onAdd={(v) => /^https:\/\//.test(v) && setCfg({ notionLinks: [...cfg.notionLinks, v] })} />}
      </Sec>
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
