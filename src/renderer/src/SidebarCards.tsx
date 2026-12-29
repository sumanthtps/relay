import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ApprovalCard } from './Chat'
import { I } from './icons'
import { Markdown } from './md'
import { ThreadAsk } from './ThreadNeeds'
import { MergeBar, ThreadChanges } from './ThreadChanges'
import { hideBrief } from '../../shared/brief'
import { canMerge } from '../../shared/threadState'
import { canSteer } from '../../shared/waves'
import { LATER_MS, type Need, type Row } from '../../shared/sidebar'
import type { Ticket } from '../../shared/tickets'
import type { Plan } from '../../shared/types'
import { api, approveDraft, openRiver, openRiverThread, openSession, putOff, refreshReviewAsks, safe, set, toast, useStore, useKept } from './store'

// A card beside the sidebar, level with its row and always fully on screen.
function Beside({ at, className, label, children, ...rest }: { at: number; className: string; label: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const card = ref.current!
    const place = () => { card.style.top = Math.max(10, Math.min(at, card.parentElement!.clientHeight - card.offsetHeight - 10)) + 'px' }
    const seen = new ResizeObserver(place)
    seen.observe(card)
    seen.observe(card.parentElement!)
    place()
    return () => seen.disconnect()
  }, [at])
  return <div ref={ref} className={`sb-card nodrag ${className}`} role="dialog" aria-label={label} {...rest}>{children}</div>
}

const summaryOf = (p: Plan) => hideBrief(p.rows.at(-1)?.resultSummary ?? '').trim()

export function openNeed(n: Need): void {
  if (n.review) set({ page: 'review', reviewId: n.review.id })
  else if (n.plans.length > 1 && n.projectId) void openRiver(n.projectId, n.plans[0]!.id)
  else if (n.plans[0] && n.projectId) void openRiverThread(n.projectId, n.sessionId!, n.plans[0].id)
  else void openSession(n.sessionId!, { planId: n.plans[0]?.id })
}

export function later(n: Need): void {
  putOff(n.key, Date.now() + LATER_MS)
  toast('Asking again in an hour', () => putOff(n.key, null))
}

// The words are the person's to change. Nothing reaches Linear before Post is pressed.
function TicketUpdate({ t }: { t: Ticket }) {
  const [text, setText] = useState(t.draft!.text)
  const busy = t.draft!.state === 'posting', unsure = t.draft!.state === 'unsure'
  const post = async () => {
    const how = await safe(api.call('postTicket', t.sessionId, text))
    if (how === 'posted') toast(`Posted on ${t.key}`)
  }
  return <>
    {unsure && <p>Linear did not confirm it. Look at the ticket before you post again.</p>}
    <textarea className="inp sb-update" aria-label={`Update for ${t.key}`} rows={6} maxLength={5000} disabled={busy} value={text} onChange={(e) => setText(e.target.value)} />
    <div className="sb-update-do">
      {!unsure && <button type="button" className="btn pr" disabled={busy || !text.trim()} onClick={() => void post()}>{busy ? 'Posting' : 'Post to Linear'}</button>}
      {unsure && <button type="button" className="btn" disabled={!text.trim()} onClick={() => void post()}>Post again</button>}
      <button type="button" className={unsure ? 'btn pr' : 'btn gh'} disabled={busy} onClick={() => void safe(api.call('skipTicket', t.sessionId))}>{unsure ? 'It is there' : 'Don’t post'}</button>
      <button type="button" className="btn gh" onClick={() => window.open(t.url, '_blank', 'noopener')}>See {t.key}</button>
    </div>
  </>
}

function Evidence({ n }: { n: Need }) {
  const [busy, setBusy] = useState(false)
  if (n.review) {
    const r = n.review
    const send = async () => {
      setBusy(true)
      toast('Sending as you', () => void safe(api.call('crUndo', r.id)).then((back) => { if (!back) toast('It is already on GitHub') }))
      const sent = await safe(api.call('crSendReview', r.id, 'COMMENT', r.comments.map((c) => c.id)))
      setBusy(false)
      if (sent) { toast(`Sent to #${r.number}`); refreshReviewAsks() }
    }
    return <>
      <ul className="sb-list scroll" tabIndex={0} aria-label="Comments">{r.comments.map((c) => <li key={c.id}><b>{c.title}</b><small title={c.file}>{c.file.split('/').pop()}{c.line ? `, line ${c.line}` : ''}</small></li>)}</ul>
      <button type="button" className="btn pr" disabled={busy} onClick={() => void send()}>{busy ? 'Sending' : `Send ${r.comments.length === 1 ? 'it' : `all ${r.comments.length}`}`}</button>
    </>
  }
  if (n.ticket) return <TicketUpdate key={n.key} t={n.ticket} />
  if (n.approvals.length) return <>{n.approvals.map((a) => <ApprovalCard key={a.id} a={a} />)}</>
  const p = n.plans[0]!
  if (n.plans.length > 1) return <p>Claude and Codex both tried. Compare them, then keep one.</p>
  if (p.status === 'draft') return <>
    <ol className="sb-list scroll" tabIndex={0} aria-label="Steps">{p.rows.map((r) => <li key={r.id}><b>{r.title}</b></li>)}</ol>
    <button type="button" className="btn pr" onClick={() => approveDraft(p.id)}>Start</button>
  </>
  if (p.asks?.length) return <ThreadAsk plan={p} reply />
  if (canMerge(p)) return <Changes p={p} />
  if (p.status === 'paused') return <p>{p.rows.filter((r) => r.status === 'done').length} of {p.rows.length} steps are done. Check them, then go on.</p>
  return <div className="sb-say scroll" tabIndex={0} role="region" aria-label="What happened"><Markdown text={summaryOf(p) || 'It stopped before the work was finished.'} reply /></div>
}

function Changes({ p }: { p: Plan }) {
  const [open, setOpen] = useState(true)
  return <>
    {summaryOf(p) && <div className="sb-say scroll" tabIndex={0} role="region" aria-label="Summary"><Markdown text={summaryOf(p)} reply /></div>}
    {open && <ThreadChanges plan={p} close={() => setOpen(false)} />}
    <MergeBar plan={p} open={open} toggle={() => setOpen(!open)} />
  </>
}

export function NeedInside({ n, close, count }: { n: Need; close: () => void; count?: string }) {
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { card.current?.focus({ preventScroll: true }) }, [n.key])
  const primary = () => card.current?.querySelector<HTMLButtonElement>('.btn.pr:enabled')
  return (
    <div ref={card} tabIndex={-1} className="sb-card-in" onKeyDown={(e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); primary()?.click() }
    }}>
      <h3>{n.ask}</h3>
      <small className="sb-from">{n.from}{count && ` · ${count}`}</small>
      <Evidence n={n} />
      <div className="sb-card-foot">
        <button type="button" className="btn" onClick={() => { close(); openNeed(n) }}>{n.plans.length > 1 ? 'Compare' : 'Open'}</button>
        <button type="button" className="ib" title="Not now, ask in an hour" aria-label="Not now, ask in an hour" onClick={() => { close(); later(n) }}><I n="clock" s={16} /></button>
        <span aria-hidden="true">⌘↩</span>
      </div>
    </div>
  )
}

export function NeedCard({ n, at, close }: { n: Need; at: number; close: () => void }) {
  return <Beside at={at} className="sb-need-card" label={n.ask}><NeedInside n={n} close={close} /></Beside>
}

export function Peek({ row, at, close, onEnter, onLeave }: { row: Row; at: number; close: () => void; onEnter: () => void; onLeave: () => void }) {
  const { session, plan } = row
  const live = useStore((s) => s.messages[session.id])
  const [last, setLast] = useState<string | null>(plan ? summaryOf(plan) || plan.request || '' : null)
  const [text, setText] = useKept(`peek:${plan?.id ?? session.id}`, '')
  const locked = plan ? !(canSteer(plan) || plan.status === 'running' && plan.rows.length === 1) : session.status !== 'idle'
  useEffect(() => {
    if (plan) return
    let current = true
    const pick = (list: { role: string; content: string }[]) => list.findLast((m) => m.role !== 'system' && m.content.trim())?.content ?? ''
    if (live?.length) setLast(pick(live))
    else void api.call('sessionDetail', session.id).then((d) => { if (current) setLast(pick(d.messages)) }, () => { if (current) setLast('') })
    return () => { current = false }
  }, [session.id, plan, live])
  const send = async () => {
    const t = text.trim()
    if (!t) return
    const sent = await safe<unknown>(plan ? api.call('steerThread', plan.id, t) : api.call('send', session.id, t))
    if (sent === null) return
    setText(undefined)
    toast(`Sent to ${row.title}`)
    close()
  }
  return (
    <Beside at={at} className="sb-peek" label={row.title} onPointerEnter={onEnter} onPointerLeave={() => { if (!text.trim()) onLeave() }}>
      <div className="sb-card-in">
        <h3>{row.title}</h3>
        <div className="sb-say scroll" tabIndex={0} role="region" aria-label="Last message">{last === null ? <p>Loading…</p> : last ? <Markdown text={last.length > 1200 ? last.slice(0, 1200) + '…' : last} reply /> : <p>Nothing here yet.</p>}</div>
        {!locked && <form onSubmit={(e) => { e.preventDefault(); void send() }}><input className="inp" aria-label={`Reply to ${row.title}`} placeholder="Reply" value={text} onChange={(e) => setText(e.target.value)} /></form>}
      </div>
    </Beside>
  )
}
