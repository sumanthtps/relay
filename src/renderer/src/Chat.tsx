import { useEffect, useMemo, useRef, useState } from 'react'
import { I } from './icons'
import { Markdown } from './md'
import { PathChip, middleTruncate } from './files'
import { Composer, engineColor } from './Composer'
import { api, getState, laneKey, loadSessionData, modelInfo, newChat, openSession, safe, set, useStore } from './store'

const modelLabel = (id: string) => modelInfo(id)?.label ?? id
import type { ApprovalRequest, ChatMessage, Plan, RelayEvent, Session } from '../../shared/types'

export function fmtPct(n: number): string {
  if (n > 0 && n < 0.1) return '<0.1'
  return n < 1 ? n.toFixed(1) : String(Math.round(n))
}

export function planEstimate(plan: Plan): { claude: [number, number]; codex: [number, number]; conf: string } {
  const sum = (e: 'claude' | 'codex') => plan.rows.filter((r) => r.status !== 'skipped').reduce((a, r) => [a[0] + r.estimate[e].low, a[1] + r.estimate[e].high] as [number, number], [0, 0] as [number, number])
  const confs = plan.rows.map((r) => r.estimate[r.assignment.engine].confidence)
  const conf = confs.includes('low') ? 'low' : confs.includes('medium') ? 'medium' : 'high'
  return { claude: sum('claude'), codex: sum('codex'), conf }
}

export function estLine(plan: Plan): string {
  const e = planEstimate(plan)
  const parts: string[] = []
  if (e.claude[1] > 0) parts.push(`Claude ${fmtPct(e.claude[0])}–${fmtPct(e.claude[1])}%`)
  if (e.codex[1] > 0) parts.push(`Codex ${fmtPct(e.codex[0])}–${fmtPct(e.codex[1])}%`)
  return parts.join(' · ') || 'under 1%'
}

export function ApprovalCard({ a }: { a: ApprovalRequest }) {
  const danger = a.sideEffect === 'exec' || a.sideEffect === 'write'
  const decide = (d: 'allow_once' | 'allow_session' | 'always' | 'deny') => void safe(api.call('resolveApproval', a.id, d))
  return (
    <div className="card rise" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, borderColor: danger ? 'var(--wn)' : 'var(--ln)' }} role="group" aria-label="Permission request">
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <I n="shield" s={16} style={{ color: danger ? 'var(--wn)' : 'var(--ac)', marginTop: 2 }} />
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{a.engine === 'claude' ? 'Claude Code' : 'Codex'} wants to {a.sideEffect === 'exec' ? 'run a command' : a.sideEffect === 'write' ? 'make a change' : 'use a tool'}</div>
          <div className="mono" style={{ color: 'var(--tx2)', wordBreak: 'break-word', marginTop: 2 }}>{a.summary}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button type="button" className="btn dn" onClick={() => decide('deny')}>Deny</button>
        <button type="button" className="btn gh" onClick={() => decide('always')} title="Always allow this in this project">Always</button>
        <button type="button" className="btn gh" onClick={() => decide('allow_session')}>This chat</button>
        <button type="button" className="btn pr" onClick={() => decide('allow_once')}>Allow</button>
      </div>
    </div>
  )
}

export function ToolEvents({ events, limit = 8 }: { events: RelayEvent[]; limit?: number }) {
  const calls = events.filter((e) => e.kind === 'tool_call' || e.kind === 'diff' || e.kind === 'error' || (e.kind === 'status' && ['escalated', 'rerouted', 'failed'].includes(String(e.payload.state))))
  const shown = calls.slice(-limit)
  if (!shown.length) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, margin: '4px 0' }}>
      {calls.length > shown.length && <div className="tool">… {calls.length - shown.length} earlier</div>}
      {shown.map((e) => {
        if (e.kind === 'tool_call')
          return (
            <div key={e.id} className="tool">
              <I n="terminal" s={11} />
              <span className="mono" style={{ fontSize: 11.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {String(e.payload.tool)} {summarizeInput(e.payload.input)}
              </span>
            </div>
          )
        if (e.kind === 'diff')
          return (
            <div key={e.id} className="tool" style={{ flexWrap: 'wrap' }}><I n="edit" s={14} />{((e.payload.files as any[]) ?? []).map((f) => <PathChip key={f.path} text={f.path} />)}</div>
          )
        if (e.kind === 'error') return <div key={e.id} className="tool" style={{ color: 'var(--bd)' }}><I n="x" s={11} />{String(e.payload.message)}</div>
        return (
          <div key={e.id} className="tool" style={{ color: e.payload.state === 'failed' ? 'var(--bd)' : 'var(--wn)' }}>
            <I n="refresh" s={11} />
            {e.payload.state === 'escalated' ? `Retried on ${e.payload.model}: ${String(e.payload.reason ?? '').slice(0, 120)}` : e.payload.state === 'rerouted' ? `Moved to ${e.payload.model}: ${e.payload.reason}` : `Failed: ${String(e.payload.reason ?? '').slice(0, 160)}`}
          </div>
        )
      })}
    </div>
  )
}

const VERBS = ['Thinking', 'Pondering', 'Tinkering', 'Untangling', 'Noodling', 'Puzzling', 'Brewing', 'Wrangling', 'Mulling', 'Sleuthing', 'Conjuring', 'Dilly-dallying']

export function ActivityLine({ events, engine, since }: { events: RelayEvent[]; engine?: string; since?: number }) {
  const [i, setI] = useState(() => Math.floor(Math.random() * VERBS.length))
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % VERBS.length), 3000)
    return () => clearInterval(t)
  }, [])
  const last = [...events].reverse().find((e) => e.kind === 'tool_call' && (!since || e.at >= since))
  const current = last ? `${toolVerb(String(last.payload.tool))} ${summarizeInput(last.payload.input)}`.trim() : ''
  const color = engine === 'codex' ? 'var(--cx)' : engine === 'claude' ? 'var(--cl)' : 'var(--ac)'
  return (
    <div className="activity" role="status" aria-live="polite">
      <span className="dots" style={{ color }}><i /><i /><i /></span>
      <span style={{ color: 'var(--tx2)' }}>{VERBS[i]}</span>
      {current && <span className="mono" style={{ color: 'var(--tx3)', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>· {current}</span>}
    </div>
  )
}

function toolVerb(tool: string): string {
  if (tool === 'Bash') return 'Running'
  if (tool === 'Read') return 'Reading'
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') return 'Editing'
  if (tool === 'Grep' || tool === 'Glob' || tool === 'WebSearch') return 'Searching'
  if (tool === 'WebFetch') return 'Fetching'
  if (tool.startsWith('mcp__')) return tool.split('__')[1] ?? 'Using'
  return tool
}

export function StepsRow({ events }: { events: RelayEvent[] }) {
  const [open, setOpen] = useState(false)
  const n = events.filter((e) => e.kind === 'tool_call' || e.kind === 'diff').length
  if (!n) return null
  return (
    <div>
      <button type="button" className="steps-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <I n="chevr" s={14} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }} />
        {n} step{n === 1 ? '' : 's'}
      </button>
      {open && <ToolEvents events={events} limit={200} />}
    </div>
  )
}

function summarizeInput(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const o = input as Record<string, unknown>
  const v = o.command ?? o.file_path ?? o.pattern ?? o.url ?? o.query ?? o.path
  if (v) return String(v).slice(0, 140)
  try {
    return JSON.stringify(o).slice(0, 120)
  } catch {
    return ''
  }
}

export function quoteSelection(sessionId: string, fallback: string): string {
  const sel = window.getSelection()?.toString().trim()
  return (sel && fallback.includes(sel.slice(0, 40)) ? sel : fallback).slice(0, 2000)
}

export async function askInSideChat(session: Session, text: string): Promise<void> {
  const st = getState()
  let sideId = st.sideChat[session.id] ?? null
  if (!sideId) {
    const side = await safe(api.call('createSideChat', session.id))
    if (!side) return
    sideId = side.id
    set((s) => ({ sessions: [...s.sessions.filter((x) => x.id !== side.id), side] }))
  }
  set((s) => ({ sideChat: { ...s.sideChat, [session.id]: sideId }, quote: { ...s.quote, [sideId!]: text }, pane: 'panel' }))
}

function MsgActions({ text, session }: { text: string; session: Session }) {
  const sm = { width: 26, height: 26, minWidth: 26 }
  return (
    <div className="acts">
      <button type="button" className="ib" style={sm} title="Quote and ask here" aria-label="Quote and ask here" onClick={() => set((s) => ({ quote: { ...s.quote, [session.id]: quoteSelection(session.id, text) } }))}><I n="quote" s={13} /></button>
      {!session.parentId && <button type="button" className="ib" style={sm} title="Ask in a side chat" aria-label="Ask in a side chat" onClick={() => void askInSideChat(session, quoteSelection(session.id, text))}><I n="threads" s={13} /></button>}
      <button type="button" className="ib" style={sm} title="Copy" aria-label="Copy" onClick={() => void navigator.clipboard.writeText(text)}><I n="copy" s={13} /></button>
    </div>
  )
}

function PlanDecision({ plan }: { plan: Plan }) {
  const autoAt = useStore((s) => s.autoApprove[plan.id])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!autoAt || plan.status !== 'draft') return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [autoAt, plan.status])
  const counting = plan.status === 'draft' && plan.autoApprove && plan.withinBudget && autoAt && autoAt > now
  const statusText: Record<string, string> = { running: 'Running', done: 'Done', failed: 'Finished with problems', cancelled: 'Cancelled', paused: 'Paused' }
  const doneCount = plan.rows.filter((r) => r.status === 'done').length
  return (
    <div className="card rise" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 14px' }}>
      {plan.status === 'running' ? <span className="dot pulse" style={{ background: 'var(--ac)' }} /> : <span className="dot" style={{ background: plan.status === 'draft' ? 'var(--wn)' : plan.status === 'done' ? 'var(--ok)' : 'var(--bd)' }} />}
      <I n="threads" s={15} style={{ color: 'var(--tx3)' }} />
      <button type="button" style={{ all: 'unset', cursor: 'pointer', flexGrow: 1, minWidth: 0 }} onClick={() => set({ openPlanId: plan.id, pane: 'panel' })}>
        <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {plan.status === 'draft' ? (plan.rows.length === 1 ? `Start thread: ${plan.title}?` : `Run the plan for ${plan.title}?`) : plan.title}
        </div>
        <div style={{ fontSize: 12, color: 'var(--tx3)' }} title="Estimated share of each plan's 5-hour window, as a range">
          {plan.rows.length === 1 ? `Thread · ${modelLabel(plan.rows[0].assignment.model)}` : `${plan.rows.length} steps`} · {plan.status === 'draft' ? estLine(plan) : `${statusText[plan.status] ?? plan.status} · ${doneCount}/${plan.rows.length}`}
          {plan.status === 'draft' && !plan.withinBudget && <span style={{ color: 'var(--wn)' }}> · over budget</span>}
          {counting && <span style={{ color: 'var(--ac)' }}> · starting in {Math.ceil((autoAt - now) / 1000)}s</span>}
        </div>
      </button>
      {plan.status === 'draft' && (
        <>
          {counting ? (
            <button type="button" className="btn gh" onClick={() => void safe(api.call('cancelAutoApprove', plan.id))}>Cancel</button>
          ) : (
            <button type="button" className="btn gh" onClick={() => set({ openPlanId: plan.id, pane: 'panel' })}>Review</button>
          )}
          <button type="button" className="btn pr" onClick={() => void safe(api.call('approvePlan', plan.id))}>Run</button>
        </>
      )}
      {plan.status !== 'draft' && <I n="chevr" s={14} style={{ color: 'var(--tx3)' }} />}
    </div>
  )
}

function ReviewCard({ m, session }: { m: ChatMessage; session: Session }) {
  const meta = (m.meta ?? {}) as Record<string, any>
  const findings: any[] = meta.findings ?? []
  const [sel, setSel] = useState<number[]>(() => findings.map((_, i) => i))
  const [posting, setPosting] = useState(false)
  useEffect(() => setSel(findings.map((_, i) => i)), [findings.length])
  const sev: Record<string, string> = { high: 'var(--bd)', medium: 'var(--wn)', low: 'var(--tx3)' }
  const stageText: Record<string, string> = { fetching: 'Reading the pull request', first: 'First pass on a light model', verify: `Verifying on ${meta.verifyModel ?? 'a heavy model'}` }
  return (
    <div className="card rise" style={{ overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--ln)' }}>
        <I n="pr" s={18} style={{ color: 'var(--ac)' }} />
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta.info?.title ?? 'Pull request review'}</div>
          <a href={meta.pr} className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)' }} onClick={(e) => { e.preventDefault(); void api.call('openExternal', meta.pr) }}>{String(meta.pr).replace('https://github.com/', '')}</a>
          {meta.info && <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}> · {meta.info.author} · +{meta.info.additions} −{meta.info.deletions} in {meta.info.changedFiles} files</span>}
        </div>
      </div>
      {meta.stage !== 'done' && meta.stage !== 'error' && (
        <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 8, color: 'var(--tx2)', fontSize: 13 }}><span className="dot pulse" style={{ background: 'var(--ac)' }} />{stageText[meta.stage] ?? 'Working'}…</div>
      )}
      {meta.stage === 'error' && <div style={{ padding: '12px 14px', color: 'var(--bd)', fontSize: 13 }}>{meta.error}</div>}
      {meta.stage === 'done' && (
        <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Markdown text={meta.summary || ''} />
          {meta.truncated && <div style={{ fontSize: 12, color: 'var(--wn)' }}>The diff was large, so part of it was left out of the review.</div>}
          {findings.length === 0 && <div style={{ color: 'var(--ok)', fontSize: 13 }}>No problems found.</div>}
          {findings.map((f, i) => (
            <label key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid var(--ln)', cursor: meta.posted ? 'default' : 'pointer' }}>
              {!meta.posted && <input type="checkbox" checked={sel.includes(i)} onChange={(e) => setSel(e.target.checked ? [...sel, i] : sel.filter((x) => x !== i))} style={{ marginTop: 4 }} aria-label={`Include ${f.title}`} />}
              <div style={{ flexGrow: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: sev[f.severity] }}>{f.severity}</span>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{f.title}</span>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{f.file}{f.line ? `:${f.line}` : ''}</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--tx2)', marginTop: 2 }}><Markdown text={f.detail + (f.suggestion ? `\n\n**Suggestion:** ${f.suggestion}` : '')} /></div>
              </div>
            </label>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--ln)', paddingTop: 10 }}>
            <span style={{ fontSize: 12, color: 'var(--tx3)', flexGrow: 1 }}>{meta.firstModel} first pass · verified by {meta.verifyModel}</span>
            {meta.posted ? (
              <button type="button" className="btn gh" onClick={() => void api.call('openExternal', meta.posted)}><I n="link" s={14} />Posted {meta.postedCount} comment{meta.postedCount === 1 ? '' : 's'}</button>
            ) : (
              <button type="button" className="btn pr" disabled={posting} onClick={async () => {
                if (!confirm(`Post a review with ${sel.length} finding${sel.length === 1 ? '' : 's'} to ${String(meta.pr).replace('https://github.com/', '')}? It is posted as you and others on the PR will see it.`)) return
                setPosting(true)
                await safe(api.call('postReview', session.id, m.id, sel))
                setPosting(false)
              }}>{posting ? 'Posting…' : `Post to GitHub${findings.length ? ` (${sel.length})` : ''}`}</button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function MessageView({ m, session, plans, until }: { m: ChatMessage; session: Session; plans: Plan[]; until?: number }) {
  const meta = (m.meta ?? {}) as Record<string, any>
  const isFinal = meta.kind === 'final'
  const lane = useStore((s) => s.lanes[laneKey(session.id, isFinal ? '__final__' : null)])
  if (m.role === 'user')
    return (
      <div className="msg" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
        {(m.meta as any)?.quote && <div style={{ fontSize: 12, color: 'var(--tx3)', borderLeft: '2px solid var(--ln2)', paddingLeft: 8, maxWidth: '80%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{String((m.meta as any).quote)}</div>}
        <div style={{ background: 'var(--rs)', borderRadius: 16, padding: '9px 14px', maxWidth: '80%', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</div>
      </div>
    )
  if (m.role === 'system' && meta.kind === 'routed')
    return (
      <button type="button" className="steps-toggle" style={{ alignSelf: 'flex-start' }} onClick={() => set({ openPlanId: meta.planId, pane: 'panel' })}>
        <I n="threads" s={14} />{m.content}<I n="chevr" s={14} />
      </button>
    )
  if (m.role === 'system')
    return (
      <div style={{ fontSize: 12.5, color: meta.kind === 'error' ? 'var(--bd)' : 'var(--wn)', display: 'flex', gap: 6, alignItems: 'center' }}>
        <I n={meta.kind === 'error' ? 'x' : 'refresh'} s={12} />
        {m.content}
      </div>
    )
  if (meta.kind === 'review') return <ReviewCard m={m} session={session} />
  if (meta.kind === 'plan') {
    const plan = plans.find((p) => p.id === meta.planId)
    return plan ? <PlanDecision plan={plan} /> : null
  }
  const streaming = meta.streaming === true
  const text = streaming ? (lane?.text ?? '') : m.content
  return (
    <div className="msg" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {!streaming && !isFinal && lane && <StepsRow events={lane.events.filter((e) => e.at >= m.createdAt && (!until || e.at < until))} />}
      {text ? <Markdown text={text} /> : streaming ? null : meta.error ? null : <span style={{ color: 'var(--tx3)' }}>(no text)</span>}
      {meta.error && !streaming && <div style={{ color: 'var(--bd)', fontSize: 12.5 }}>{String(meta.error).slice(0, 400)}</div>}
      {streaming && <ActivityLine events={(lane?.events ?? []).filter((e) => e.at >= m.createdAt)} engine={meta.engine} />}
      {!streaming && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {meta.model && (
            <span style={{ fontSize: 11.5, color: 'var(--tx3)', display: 'inline-flex', alignItems: 'center', gap: 5 }} title={meta.reason ? `Why: ${meta.reason}` : undefined}>
              <span className="dot" style={{ background: engineColor(meta.engine), width: 6, height: 6 }} />
              {modelLabel(meta.model)}
              {meta.effort ? ` · ${meta.effort}` : ''}
              {meta.usage ? ` · ${Math.round((meta.usage.inputTokens + meta.usage.cacheReadTokens + meta.usage.outputTokens) / 100) / 10}k tokens` : ''}
            </span>
          )}
          <MsgActions text={m.content} session={session} />
        </div>
      )}
    </div>
  )
}

function SelectionPopover({ session, container }: { session: Session; container: React.RefObject<HTMLDivElement | null> }) {
  const [pos, setPos] = useState<{ x: number; y: number; text: string } | null>(null)
  useEffect(() => {
    const el = container.current
    if (!el) return
    const onUp = () =>
      setTimeout(() => {
        const sel = window.getSelection()
        const text = sel?.toString().trim() ?? ''
        if (!sel || !text || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
          setPos(null)
          return
        }
        const r = sel.getRangeAt(0).getBoundingClientRect()
        const box = el.getBoundingClientRect()
        setPos({ x: Math.min(Math.max(r.left + r.width / 2 - box.left, 90), box.width - 90), y: r.top - box.top + el.scrollTop - 44, text: text.slice(0, 4000) })
      }, 0)
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.('.selpop')) setPos(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPos(null)
    el.addEventListener('mouseup', onUp)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('mouseup', onUp)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [container])
  if (!pos) return null
  const done = () => {
    window.getSelection()?.removeAllRanges()
    setPos(null)
  }
  return (
    <div className="selpop rise" role="toolbar" aria-label="Selection actions" style={{ position: 'absolute', left: pos.x, top: Math.max(4, pos.y), transform: 'translateX(-50%)', zIndex: 30 }}>
      <button type="button" onClick={() => { set((s) => ({ quote: { ...s.quote, [session.id]: pos.text } })); done(); setTimeout(() => document.getElementById('composer')?.focus(), 0) }}><I n="quote" s={15} />Reply</button>
      {!session.parentId && <button type="button" onClick={() => { void askInSideChat(session, pos.text); done() }}><I n="threads" s={15} />Ask in side chat</button>}
      <button type="button" aria-label="Copy" title="Copy" onClick={() => { void navigator.clipboard.writeText(pos.text); done() }}><I n="copy" s={15} /></button>
    </div>
  )
}

export function ChatView({ session, compact }: { session: Session; compact?: boolean }) {
  const sidebarHidden = useStore((s) => s.sidebarHidden)
  const messages = useStore((s) => s.messages[session.id]) ?? []
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id)
  const project = useStore((s) => s.projects.find((p) => p.id === session.projectId))
  const pane = useStore((s) => s.pane)
  const settings = useStore((s) => s.settings)
  const mainLane = useStore((s) => s.lanes[laneKey(session.id, null)])
  const scroller = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const [showAll, setShowAll] = useState(false)
  const stick = useRef(true)
  const lastLen = (mainLane?.text.length ?? 0) + messages.length + approvals.length
  const lastUserId = [...messages].reverse().find((m) => m.role === 'user')?.id
  useEffect(() => {
    if (!messages.length && !compact) void loadSessionData(session.id)
  }, [session.id])
  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: 'end' })
  }, [lastLen, session.id])
  useEffect(() => {
    if (lastUserId && settings?.scrollOnSend !== false) {
      stick.current = true
      end.current?.scrollIntoView({ block: 'end' })
    }
  }, [lastUserId])
  const onScroll = () => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  const virtual = settings?.virtualization !== false && !showAll && messages.length > 60
  const shown = virtual ? messages.slice(-60) : messages
  const busy = session.status !== 'idle' && session.status !== 'awaiting_approval'

  return (
    <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {!compact && (
        <header className="drag" style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: `0 10px 0 ${sidebarHidden ? 190 : 20}px` }}>
          {project ? (
            <>
              <span className="bi" style={{ background: 'var(--acb)', color: 'var(--ac)', width: 26, height: 26 }} aria-hidden="true"><I n="folder" s={15} /></span>
              <span style={{ fontWeight: 650, fontSize: 15, whiteSpace: 'nowrap' }}>{project.name}</span>
              <span className="pill" style={{ height: 22 }}>Project</span>
              <span style={{ color: 'var(--tx3)', fontSize: 12, whiteSpace: 'nowrap' }} className="mono" title={project.path}>{middleTruncate(project.path.replace(/^\/Users\/[^/]+/, '~'), 44)}</span>
              {plans.some((p) => p.status === 'running') && <span className="pill" style={{ height: 22 }}><span className="dot pulse" style={{ background: 'var(--ac)' }} />{plans.filter((p) => p.status === 'running').length} running</span>}
            </>
          ) : (
            <>
              {busy && <span className="dot pulse" style={{ background: 'var(--ac)' }} aria-label="Working" role="img" />}
              <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{session.title}</span>
            </>
          )}
          <div style={{ flexGrow: 1 }} />
          <button type="button" className={`ib nodrag ${pane ? 'on' : ''}`} title="Workspace panel ⌘\\" aria-label="Toggle workspace panel" onClick={() => set({ pane: pane ? null : 'panel' })}><I n="pane" s={16} /></button>
        </header>
      )}
      <div ref={scroller} onScroll={onScroll} className="scroll" style={{ position: 'relative', flexGrow: 1, minHeight: 0, padding: compact ? '8px 14px 14px' : '8px 24px 24px', display: 'flex', justifyContent: 'center' }}>
        <SelectionPopover session={session} container={scroller} />
        <div style={{ width: '100%', maxWidth: 'var(--tw)', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {messages.length === 0 && !compact && (
            <div style={{ marginTop: '18vh', textAlign: 'center', color: 'var(--tx3)' }}>
              <I n="logo" s={34} color="var(--ac)" />
              <div style={{ fontSize: 20, color: 'var(--tx)', fontWeight: 600, marginTop: 10 }}>{project ? `What should we do in ${project.name}?` : 'What should we work on?'}</div>
              <div style={{ fontSize: 13, marginTop: 4 }}>{project ? 'Tasks start as threads that run in parallel, each its own Claude Code or Codex session. Questions are answered here.' : 'A single conversation. Auto plans multi-step work and answers short asks directly. Paste a GitHub PR link to review it.'}</div>
            </div>
          )}
          {messages.length === 0 && compact && <div className="empty">Ask about the quoted text without adding to the main chat.</div>}
          {virtual && <button type="button" className="btn gh" style={{ alignSelf: 'center' }} onClick={() => setShowAll(true)}>Show {messages.length - 60} earlier messages</button>}
          {shown.map((m, i) => <div key={m.id} id={`msg-${m.id}`}><MessageView m={m} session={session} plans={plans} until={shown[i + 1]?.createdAt} /></div>)}
          {approvals.filter((a) => !a.subtaskId).map((a) => <ApprovalCard key={a.id} a={a} />)}
          {approvals.some((a) => a.subtaskId) && (
            <button type="button" className="btn" style={{ alignSelf: 'flex-start', color: 'var(--wn)' }} onClick={() => set({ pane: 'panel' })}><I n="shield" />A step needs your approval</button>
          )}
          <div ref={end} />
        </div>
      </div>
      <Composer session={session} compact={compact} />
    </div>
  )
}

export function Home() {
  const project = useStore((s) => s.projects.find((p) => p.id === s.currentProjectId))
  const sessions = useStore((s) => s.sessions).filter((s) => !s.parentId && s.projectId === (project?.id ?? null))
  const plansBySession = useStore((s) => s.plans)
  const recent = useMemo(() => sessions.slice(0, 12), [sessions])
  const [external, setExternal] = useState<Awaited<ReturnType<typeof api.call<'externalSessions'>>>>([])
  useEffect(() => {
    void api.call('externalSessions', project?.id ?? null).then(setExternal).catch(() => setExternal([]))
  }, [project?.id])
  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
      <header className="drag" style={{ height: 48, flexShrink: 0 }} />
      <div className="scroll" style={{ flexGrow: 1, display: 'flex', justifyContent: 'center', padding: 24 }}>
        <div style={{ width: '100%', maxWidth: 'var(--tw)', marginTop: '10vh' }}>
          <div style={{ fontSize: 22, fontWeight: 650 }}>{project ? project.name : 'Relay'}</div>
          <div style={{ color: 'var(--tx3)', fontSize: 13, marginBottom: 18 }} className="mono">{project ? project.path.replace(/^\/Users\/[^/]+/, '~') : 'Chats without a project run in your home folder.'}</div>
          <button type="button" className="btn pr" onClick={() => void newChat(project?.id ?? null)}><I n="plus" />New chat</button>
          <div style={{ marginTop: 26 }}>
            {recent.map((s) => (
              <button key={s.id} type="button" className="row" style={{ width: '100%', border: 0, borderBottom: '1px solid var(--ln)', background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => void openSession(s.id)}>
                <span className="dot" style={{ background: engineColor(s.engine) }} />
                <span style={{ flexGrow: 1 }}>{s.title}</span>
                <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{(plansBySession[s.id] ?? []).length ? 'plan · ' : ''}{new Date(s.updatedAt).toLocaleDateString()}</span>
              </button>
            ))}
          </div>
          {external.length > 0 && (
            <div style={{ marginTop: 28 }}>
              <div className="lbl" style={{ marginBottom: 4 }}>Earlier in Claude Code and Codex</div>
              {external.slice(0, 15).map((e) => (
                <button key={e.nativeId} type="button" className="row" title="Continue this session in Relay" style={{ width: '100%', border: 0, borderBottom: '1px solid var(--ln)', background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={async () => { const s = await safe(api.call('importSession', { engine: e.engine, nativeId: e.nativeId, title: e.title }, project?.id ?? null)); if (s) await openSession(s.id) }}>
                  <span className="dot" style={{ background: engineColor(e.engine) }} />
                  <span style={{ flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</span>
                  <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{e.engine === 'claude' ? 'Claude Code' : 'Codex'} · {new Date(e.updatedAt).toLocaleDateString()}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
