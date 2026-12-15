import { LogsPanel } from './Logs'
import { ContextTab } from './ContextTab'
import { ThreadView, threadColor } from './Thread'
import { Resizer, usePanelWidth } from './resize'
import { useEffect, useRef, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { Markdown } from './md'
import { ActivityLine, ApprovalCard, StepsRow, estLine, fmtPct } from './Chat'
import { engineColor, EffortPicker } from './Composer'
import { api, laneKey, openSession, safe, set, useStore } from './store'
import { ChatView } from './Chat'
import { PathLabel, openFile } from './files'
import { Dropdown } from './Dropdown'
import { modelOptions } from './Settings'
import { stepKey } from '../../shared/types'
import type { Effort, Plan, PlanRow, Session } from '../../shared/types'

function StepIcon({ r }: { r: PlanRow }) {
  if (r.status === 'running') return <Pulse />
  if (r.status === 'done') return <I n="check" s={14} style={{ color: 'var(--ok)' }} />
  if (r.status === 'failed' || r.status === 'blocked') return <I n="x" s={14} style={{ color: 'var(--bd)' }} />
  if (r.status === 'skipped') return <span style={{ width: 14, textAlign: 'center', color: 'var(--tx3)' }}>–</span>
  return <span style={{ width: 10, height: 10, borderRadius: 9, border: '1.5px solid var(--tx3)', display: 'inline-block', margin: 2 }} />
}

function StepRow({ plan, r, session }: { plan: Plan; r: PlanRow; session: Session }) {
  const catalog = useStore((s) => s.catalog)
  const lane = useStore((s) => s.lanes[laneKey(session.id, stepKey(plan, r))])
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id && a.subtaskId === stepKey(plan, r))
  const [open, setOpen] = useState(false)
  const editable = plan.status === 'draft'
  const est = r.estimate[r.assignment.engine]
  const model = catalog.find((m) => m.id === r.assignment.model)
  useEffect(() => {
    if (approvals.length || r.status === 'running') setOpen(true)
  }, [approvals.length, r.status])
  const tip = `${r.goal}\nWhy this model: ${r.assignment.reason}${r.acceptance ? `\nDone when: ${r.acceptance}` : ''}\nEstimate: ${fmtPct(est.low)}–${fmtPct(est.high)}% (${est.confidence} confidence)`
  return (
    <div style={{ borderTop: '1px solid var(--ln)' }}>
      <div className="step" title={tip} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}><StepIcon r={r} /></span>
          <button type="button" style={{ all: 'unset', flexGrow: 1, minWidth: 0, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 13.5, color: r.status === 'skipped' ? 'var(--tx3)' : 'var(--tx)', textDecoration: r.status === 'skipped' ? 'line-through' : 'none' }} onClick={() => setOpen(!open)} aria-expanded={open}>
            {r.title}
          </button>
          <span className="mono" style={{ color: 'var(--tx3)', fontSize: 11.5, textAlign: 'right', whiteSpace: 'nowrap' }} title="Estimated share of this plan's 5-hour window">
            {fmtPct(est.low)}–{fmtPct(est.high)}%
          </span>
          {editable && (
            <button type="button" className="ib" style={{ width: 24, height: 24, minWidth: 24, padding: 0 }} title={r.status === 'skipped' ? 'Include step' : 'Skip step'} aria-label={r.status === 'skipped' ? 'Include step' : 'Skip step'} onClick={() => void safe(api.call('editPlanRow', plan.id, r.id, { skip: r.status !== 'skipped' }))}>
              <I n={r.status === 'skipped' ? 'plus' : 'x'} s={12} />
            </button>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 22 }}>
          <Dropdown label={`Model for ${r.title}`} compact disabled={!editable} value={r.assignment.model} onChange={(model) => void safe(api.call('editPlanRow', plan.id, r.id, { model }))} options={modelOptions(catalog)} />
          {editable ? (
            <EffortPicker compact value={r.assignment.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort: Effort) => void safe(api.call('editPlanRow', plan.id, r.id, { effort }))} />
          ) : (
            <span style={{ fontSize: 12, color: 'var(--tx3)' }}>{r.assignment.effort}</span>
          )}
          <span style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>· {r.assignment.reason}</span>
        </div>
      </div>
      {approvals.map((a) => <div key={a.id} style={{ margin: '4px 12px 8px' }}><ApprovalCard a={a} /></div>)}
      {open && (
        <div className="lane">
          <div style={{ color: 'var(--tx3)', marginBottom: 4 }}>{r.goal}</div>
          <div style={{ color: 'var(--tx3)', fontSize: 11.5, marginBottom: 6 }}>
            {r.assignment.reason}
            {r.attempts > 1 ? ` · attempt ${r.attempts}` : ''}
          </div>
          {lane && <StepsRow events={lane.events} live={r.status === 'running'} title={r.title} />}
          {lane && r.status === 'running' && <ActivityLine events={lane.events} engine={r.assignment.engine} />}
          {lane?.text ? <Markdown text={lane.text.slice(-6000)} /> : r.resultSummary ? <Markdown text={r.resultSummary} /> : null}
        </div>
      )}
    </div>
  )
}

function FitWarning({ plan }: { plan: Plan }) {
  const engines = useStore((s) => s.engines)
  const msgs: string[] = []
  for (const e of engines) {
    const high = plan.rows.filter((r) => r.status !== 'skipped').reduce((a, r) => a + r.estimate[e.engine].high, 0)
    if (high <= 0) continue
    const used = Math.max(0, ...e.windows.map((w) => w.usedPercent))
    if (e.state === 'exhausted') msgs.push(`${e.engine === 'claude' ? 'Claude' : 'Codex'} is at its limit`)
    else if (used + high > 100) msgs.push(`${e.engine === 'claude' ? 'Claude' : 'Codex'} may run out: about ${Math.round(100 - used)}% left`)
  }
  if (!msgs.length) return null
  return <span className="pill" title={msgs.join('. ')} style={{ color: 'var(--bd)', height: 22 }}><I n="shield" s={14} />{msgs[0]}</span>
}

function PlanCard({ plan, session }: { plan: Plan; session: Session }) {
  const settings = useStore((s) => s.settings)
  const autoAt = useStore((s) => s.autoApprove[plan.id])
  const [now, setNow] = useState(Date.now())
  const [used, setUsed] = useState<{ engine: string; heavyEq: number; percent: number }[] | null>(null)
  useEffect(() => {
    if (plan.status !== 'draft' || !autoAt) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [plan.status, autoAt])
  useEffect(() => {
    if (plan.status === 'done' || plan.status === 'failed') void api.call('sessionUsage', session.id).then(setUsed)
  }, [plan.status, session.id])
  const counting = plan.status === 'draft' && plan.autoApprove && plan.withinBudget && !!autoAt && autoAt > now
  const running = plan.status === 'running'
  const done = plan.rows.filter((r) => r.status === 'done').length
  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px' }}>
        <span style={{ fontWeight: 600, flexGrow: 1 }}>{plan.title}</span>
        {plan.status === 'draft' && <FitWarning plan={plan} />}
        <span style={{ fontSize: 12, whiteSpace: 'nowrap', color: plan.withinBudget ? 'var(--tx3)' : 'var(--wn)' }} title={`Estimated share of each plan's 5-hour window. Budget per plan: ${settings?.budgetPercentPerPlan ?? 25}%`}>
          {estLine(plan)}
        </span>
      </div>
      {plan.rows.map((r) => <StepRow key={r.id} plan={plan} r={r} session={session} />)}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid var(--ln)' }}>
        {plan.status === 'draft' && (
          <>
            <label className="sw" title="Start plans within budget without asking. Writes still ask.">
              <input type="checkbox" aria-label="Auto-approve this plan" disabled={!plan.withinBudget} checked={!!counting} onChange={(e) => void safe(api.call('setAutoApprove', plan.id, e.target.checked))} />
              <span className="tr"><span className="kn" /></span><span style={{ whiteSpace: 'nowrap' }}>Start automatically</span>
            </label>
            {counting && <span style={{ fontSize: 12.5, color: 'var(--ac)', whiteSpace: 'nowrap' }}>in {Math.ceil((autoAt - now) / 1000)}s</span>}
            {!plan.withinBudget && <span style={{ fontSize: 12.5, color: 'var(--wn)' }}>Over budget, waiting for you</span>}
            <div style={{ flexGrow: 1 }} />
            {counting ? (
              <button type="button" className="btn gh" onClick={() => void safe(api.call('cancelAutoApprove', plan.id))}>Cancel</button>
            ) : (
              <button type="button" className="btn gh" title="Save your model changes as routing rules" onClick={() => void safe(api.call('rememberPlan', plan.id)).then((r) => r && set({ toast: r.length ? `Saved ${r.length} rule${r.length > 1 ? 's' : ''}` : 'No changes to remember' }))}>Remember</button>
            )}
            <button type="button" className="btn pr" title="⌘↵" onClick={() => void safe(api.call('approvePlan', plan.id))}>Run</button>
          </>
        )}
        {running && (
          <>
            <span style={{ fontSize: 12.5, color: 'var(--tx2)' }}>{done} of {plan.rows.length} done</span>
            <div style={{ flexGrow: 1 }} />
            <button type="button" className="btn gh" onClick={() => void safe(api.call('stop', session.id, plan.id))}>Stop</button>
          </>
        )}
        {!running && plan.status !== 'draft' && (
          <>
            <span style={{ fontSize: 12.5, color: plan.status === 'done' ? 'var(--ok)' : 'var(--bd)' }}>{plan.status === 'done' ? 'Done' : plan.status === 'cancelled' ? 'Cancelled' : 'Finished with problems'}</span>
            <div style={{ flexGrow: 1 }} />
            {used && used.length > 0 && (
              <span className="pill" title="Estimated share of the 5-hour window this chat has used so far">
                Used {used.map((u) => `${u.engine === 'claude' ? 'Claude' : 'Codex'} ≈${fmtPct(u.percent)}%`).join(' · ')}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Sec({ title, count, children, defaultOpen = true, action }: { title: string; count?: number; children: React.ReactNode; defaultOpen?: boolean; action?: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="sec">
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <button type="button" className="sech" aria-expanded={open} onClick={() => setOpen(!open)}>
          <I n="chev" s={11} w={2.4} style={{ transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform .15s' }} />
          {title}
          {count !== undefined && count > 0 && <span style={{ color: 'var(--tx3)', fontWeight: 500 }}>· {count}</span>}
        </button>
        {action}
      </div>
      {open && <div style={{ padding: '2px 4px 8px' }}>{children}</div>}
    </div>
  )
}

export function Pulse({ color = 'var(--ac)' }: { color?: string }) {
  return <span className="dot pulse" style={{ background: color }} aria-label="In progress" role="img" />
}

function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}

function TaskRow({ p }: { p: Plan }) {
  const done = p.rows.filter((r) => r.status === 'done').length
  const sub = p.status === 'draft' ? `Waiting for you · ${estLine(p)}` : p.status === 'running' ? (p.rows.length > 1 ? `${done} of ${p.rows.length} steps` : 'Working…') : p.resolvedAt ? 'Resolved' : p.status === 'done' ? 'Done' : p.status === 'cancelled' ? 'Stopped' : 'Problems'
  return (
    <button type="button" className="trow" onClick={() => set({ openPlanId: p.id })}>
      <span className={`dot${p.status === 'running' ? ' pulse' : ''}`} style={{ background: threadColor(p) }} />
      <span className="trow-main">
        <span className="trow-title">{p.pinned && <I n="pin" s={11} style={{ marginRight: 3, color: 'var(--tx3)' }} />}{p.title}</span>
        <span className="trow-sub">{sub}{p.remindAt ? ' · reminder set' : ''}</span>
      </span>
      <span className="trow-time">{ago(p.createdAt)}</span>
    </button>
  )
}

function Environment({ session }: { session: Session }) {
  const contextVersion = useStore((s) => s.contextVersion)
  const [ctx, setCtx] = useState<Awaited<ReturnType<typeof api.call<'projectContext'>>> | null>(null)
  const [items, setItems] = useState<{ id: string; kind: string; path: string }[]>([])
  const [over, setOver] = useState(false)
  useEffect(() => {
    void api.call('projectContext', session.projectId).then(setCtx)
    void api.call('contextItems', session.projectId).then(setItems)
  }, [session.projectId, contextVersion])
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setOver(false)
    const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
    if (paths.length) void safe(api.call('addContextPaths', session.projectId, paths)).then((r) => r && setItems(r))
  }
  const path = ctx?.project.path ?? ''
  return (
    <div className="sec" style={{ paddingTop: 8, outline: over ? '2px dashed var(--ac)' : 'none', borderRadius: 8 }} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <div className="sech" style={{ cursor: 'default' }}>Environment</div>
      <div className="erow" title="Runs on this Mac with your signed-in Claude Code and Codex"><I n="laptop" s={17} /><span className="tx">Local</span><span className="erow-r">This Mac</span></div>
      <div className="erow" title={path}><I n="folder" s={17} /><span className="tx">{path.split('/').pop()}</span>{ctx?.branch && <span className="erow-r mono">{ctx.branch}</span>}</div>
      <button type="button" className="erow" title="Add files and folders (pick several, or drop them here)" onClick={() => void safe(api.call('addContext', session.projectId)).then((r) => r && setItems(r))}>
        <I n="plus" s={17} /><span className="tx">Files and folders{items.length ? <span style={{ color: 'var(--tx3)' }}> · {items.length}</span> : null}</span><span className="erow-r">Add</span>
      </button>
      {items.map((i) => (
        <div key={i.id} style={{ paddingLeft: 26 }}>
          <PathLabel path={i.path} root={path} isDir={i.kind === 'folder'} right={<button type="button" className="ib pcopy" style={{ opacity: 1 }} aria-label={`Remove ${i.path}`} title="Remove" onClick={(e) => { e.stopPropagation(); void safe(api.call('unpin', i.id)).then(() => setItems(items.filter((x) => x.id !== i.id))) }}><I n="x" s={14} /></button>} />
        </div>
      ))}
      <OutputRow session={session} />
      <Instructions key={session.projectId} session={session} />
      {ctx?.memory.length ? (
        ctx.memory.map((m) => (
          <button key={m.name} type="button" className="erow" onClick={() => openFile(`${path}/${m.name}`)}>
            <I n="brain" s={17} /><span className="tx">{m.name}</span><span className="erow-r">{m.name === 'CLAUDE.md' ? 'Claude Code' : 'Codex'}</span>
          </button>
        ))
      ) : (
        <div className="erow"><I n="brain" s={17} /><span className="tx">Memory</span><span className="erow-r">No CLAUDE.md or AGENTS.md</span></div>
      )}
    </div>
  )
}

function ContextSec({ session }: { session: Session; tick: number }) {
  return <ConnectorsRow session={session} />
}

function UsageSec({ session }: { session: Session }) {
  const tick = useStore((s) => s.messages[session.id])
  const plans = useStore((s) => s.plans[session.id])
  const [stats, setStats] = useState<Awaited<ReturnType<typeof api.call<'sessionStats'>>> | null>(null)
  const engines = useStore((s) => s.engines)
  useEffect(() => {
    let current = true
    void safe(api.call('sessionStats', session.id)).then((r) => { if (current) setStats(r) })
    return () => { current = false }
  }, [session.id, tick, plans, session.status])
  return (
    <Sec title="Usage">
      {(stats?.usage ?? []).length === 0 && <div style={{ fontSize: 12, color: 'var(--tx3)' }}>Nothing used in this chat yet.</div>}
      {stats?.usage.map((u) => (
        <div key={u.engine} className="it" title={`${Math.round(u.tokens / 1000)}k tokens`}>
          <span className="dot" style={{ background: engineColor(u.engine) }} />
          <span style={{ flexGrow: 1 }}>This chat on {u.engine === 'claude' ? 'Claude' : 'Codex'}</span>
          <span style={{ fontSize: 12, color: 'var(--tx2)' }}>{u.percent > 0 && u.percent < 0.1 ? '' : '≈'}{fmtPct(u.percent)}% of 5-hour</span>
        </div>
      ))}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
        {engines.filter((e) => e.signedIn).map((e) => {
          const w = [...e.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0]
          const left = w ? Math.max(0, 100 - w.usedPercent) : 100
          return (
            <div key={e.engine}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--tx3)' }}>
                <span>{e.engine === 'claude' ? 'Claude' : 'Codex'} {w?.label ?? 'plan'}{w && !w.exact ? ' ≈' : ''}</span>
                <span>{e.state === 'exhausted' ? 'At limit' : w ? `${Math.round(left)}% left` : 'No reading yet'}{w?.resetsAt ? ` · resets ${new Date(w.resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</span>
              </div>
              {w && <div className="bar"><i style={{ width: `${left}%`, background: engineColor(e.engine) }} /></div>}
              {e.windows.filter((other) => other !== w).map((w2) => (
                <div key={w2.label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--tx3)', marginTop: 3 }}>
                  <span>{w2.label}{w2.exact ? '' : ' ≈'}</span>
                  <span>{Math.max(0, Math.round(100 - w2.usedPercent))}% left</span>
                </div>
              ))}
              {e.credits && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--tx3)', marginTop: 3 }}><span>{e.credits.label}</span><span>{e.credits.detail}</span></div>}
            </div>
          )
        })}
      </div>
    </Sec>
  )
}

function ProjectThreads({ session }: { session: Session }) {
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id)
  const [draft, setDraft] = useState('')
  const newRef = useRef<HTMLInputElement>(null)
  const newThread = useStore((s) => s.newThreadTick)
  useEffect(() => { if (newThread) newRef.current?.focus() }, [newThread])
  const needs = plans.filter((p) => !p.resolvedAt && (p.status === 'draft' || (p.status === 'running' && approvals.some((a) => a.subtaskId?.startsWith(`${p.id}/`))))).reverse()
  const pinned = plans.filter((p) => p.pinned && !p.resolvedAt && !needs.includes(p)).reverse()
  const active = plans.filter((p) => !p.pinned && !p.resolvedAt && !needs.includes(p)).reverse()
  const resolved = plans.filter((p) => p.resolvedAt).reverse()
  const start = () => {
    const t = draft.trim()
    if (!t) return
    void safe(api.call('send', session.id, t, [], undefined, null, [], { newThread: true }))
    setDraft('')
  }
  return (
    <div className="threads">
      <div className="thread-new card">
        <I n="plus" s={14} />
        <input ref={newRef} aria-label="Start a new thread" placeholder="Start a new thread…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) start() }} />
      </div>
      {!plans.length && <div className="empty" style={{ padding: '16px 8px' }}>Tasks you start here, or ask for in the project chat, run as threads.</div>}
      {needs.length > 0 && <Sec title="Needs you" count={needs.length}>{needs.map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {pinned.length > 0 && <Sec title="Pinned" count={pinned.length}>{pinned.map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {active.length > 0 && <Sec title="Threads" count={active.length}>{active.slice(0, 50).map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {resolved.length > 0 && <Sec title="Resolved" count={resolved.length} defaultOpen={false}>{resolved.slice(0, 50).map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      <EarlierSessions projectId={session.projectId} />
    </div>
  )
}

function EarlierSessions({ projectId }: { projectId: string | null }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof api.call<'externalSessions'>>>>([])
  useEffect(() => void api.call('externalSessions', projectId).then(setList).catch(() => setList([])), [projectId])
  if (!list.length) return null
  return (
    <Sec title="Earlier in Claude Code and Codex" count={list.length} defaultOpen={false}>
      {list.slice(0, 20).map((e) => (
        <button key={e.nativeId} type="button" className="si" title="Continue in Relay" onClick={async () => { const s = await safe(api.call('importSession', { engine: e.engine, nativeId: e.nativeId, title: e.title }, projectId)); if (s) await openSession(s.id) }}>
          <span className="dot" style={{ background: engineColor(e.engine) }} />
          <span className="tx">{e.title}</span>
          <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{new Date(e.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
        </button>
      ))}
    </Sec>
  )
}

function ThreadDetail({ session }: { session: Session }) {
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const openPlanId = useStore((s) => s.openPlanId)
  const open = plans.find((p) => p.id === openPlanId)
  if (!open) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button type="button" className="ib" title="Back" aria-label="Back" onClick={() => set({ openPlanId: null })}><I n="back" s={16} /></button>
        <span style={{ fontWeight: 600, flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{open.title}</span>
        <span className="pill">v{open.version}</span>
      </div>
      <PlanCard plan={open} session={session} />
      <Steer key={open.id} plan={open} />
    </div>
  )
}

function Steer({ plan }: { plan: Plan }) {
  const [t, setT] = useState('')
  const busy = !['done', 'failed'].includes(plan.status)
  const send = () => {
    if (!t.trim() || busy) return
    void safe(api.call('steerThread', plan.id, t.trim()))
    setT('')
  }
  return (
    <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 6px 6px 12px', borderRadius: 12 }}>
      <input aria-label="Steer this thread" placeholder={busy ? 'Wait for the thread to finish to follow up' : 'Follow up in this thread…'} disabled={busy} value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} style={{ flexGrow: 1, border: 0, outline: 'none', background: 'none', fontSize: 13.5 }} />
      <button type="button" className="ib" style={{ background: t.trim() && !busy ? 'var(--sendb)' : 'var(--hv2)', color: t.trim() && !busy ? 'var(--sendf)' : 'var(--tx3)', width: 30, height: 30 }} aria-label="Send to thread" disabled={!t.trim() || busy} onClick={send}><I n="send" s={15} /></button>
    </div>
  )
}

function ProjectFiles({ session }: { session: Session }) {
  const [ctx, setCtx] = useState<Awaited<ReturnType<typeof api.call<'projectContext'>>> | null>(null)
  useEffect(() => void api.call('projectContext', session.projectId).then(setCtx), [session.projectId])
  if (!ctx) return null
  return (
    <Sec title="Project files" count={ctx.files.length} defaultOpen={false}>
      {ctx.files.slice(0, 60).map((f) => <PathLabel key={f.name} path={`${ctx.project.path}/${f.name}`} root={ctx.project.path} isDir={f.isDir} />)}
    </Sec>
  )
}

function RemoteRow({ session }: { session: Session }) {
  const st = useStore((s) => s.remote[session.id])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void api.call('remoteState', session.id).then((r) => set((s) => ({ remote: { ...s.remote, [session.id]: r } })))
  }, [session.id])
  const on = !!st?.running
  return (
    <>
      <div className="erow" title="Control this folder from claude.ai/code or the Claude app, through Claude Code's Remote Control">
        <I n="monitor" s={17} />
        <span className="tx">Remote Control</span>
        <label className="sw" aria-label="Remote Control">
          <input type="checkbox" checked={on} disabled={busy} onChange={async (e) => { setBusy(true); try { const r = await api.call('setRemote', session.id, e.target.checked); set((s) => ({ remote: { ...s.remote, [session.id]: r } })) } catch (err) { set((s) => ({ remote: { ...s.remote, [session.id]: { key: session.id, running: false, url: null, output: '', error: (err as Error).message, question: null } } })) } setBusy(false) }} />
          <span className="tr"><span className="kn" /></span>
        </label>
      </div>
      {on && st?.question && (
        <div style={{ fontSize: 12.5, color: 'var(--tx2)', padding: '0 4px 8px 33px', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          <span>Claude Code asks: {st.question} Your other devices can then control sessions in this folder.</span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('answerRemote', session.id, false))}>No</button>
            <button type="button" className="btn pr" style={{ height: 26 }} onClick={() => void safe(api.call('answerRemote', session.id, true))}>Enable</button>
          </span>
        </div>
      )}
      {on && !st?.question && (
        <div style={{ fontSize: 12, color: 'var(--tx3)', padding: '0 4px 6px 33px', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="dot" style={{ background: st?.connected ? 'var(--ok)' : 'var(--wn)' }} />
          {st?.connected ? 'Connected.' : 'Connecting…'}
          {st?.url && <a href={st.url} onClick={(e) => { e.preventDefault(); void api.call('openExternal', st.url!) }}>Open in claude.ai</a>}
        </div>
      )}
      {!on && st?.error && (
        <div style={{ fontSize: 12, color: 'var(--bd)', padding: '0 4px 6px 33px', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          {/not trusted/i.test(st.error) ? 'Claude Code needs you to trust this folder once. In Terminal, run claude here and accept, then turn this on again.' : st.error}
          {/not trusted/i.test(st.error) && <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('openTerminalHere', session.id))}>Open Terminal here</button>}
          {/home folder/i.test(st.error) && <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('pickChatFolder', session.id)).then((p) => p && set((s) => ({ remote: { ...s.remote, [session.id]: { ...s.remote[session.id], error: null } } })))}>Change folder</button>}
        </div>
      )}
    </>
  )
}

function ChatContextItems({ session }: { session: Session }) {
  const key = `chat:${session.id}`
  const [items, setItems] = useState<{ id: string; kind: string; path: string }[]>([])
  const [over, setOver] = useState(false)
  const contextVersion = useStore((s) => s.contextVersion)
  useEffect(() => void api.call('contextItems', key).then(setItems), [key, contextVersion])
  return (
    <div
      style={{ outline: over ? '2px dashed var(--ac)' : 'none', borderRadius: 8 }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
        if (paths.length) void safe(api.call('addContextPaths', key, paths)).then((r) => r && setItems(r))
      }}
    >
      <button type="button" className="erow" title="Add files and folders (you can pick several, or drop them here)" onClick={() => void safe(api.call('addContext', key)).then((r) => r && setItems(r))}>
        <I n="plus" s={17} /><span className="tx">Files and folders{items.length ? <span style={{ color: 'var(--tx3)' }}> · {items.length}</span> : null}</span><span className="erow-r">Add</span>
      </button>
      {items.map((i) => (
        <div key={i.id} style={{ paddingLeft: 26 }}>
          <PathLabel path={i.path} isDir={i.kind === 'folder'} right={<button type="button" className="ib pcopy" style={{ opacity: 1 }} aria-label={`Remove ${i.path}`} title="Remove" onClick={(e) => { e.stopPropagation(); void safe(api.call('unpin', i.id)).then(() => setItems(items.filter((x) => x.id !== i.id))) }}><I n="x" s={14} /></button>} />
        </div>
      ))}
    </div>
  )
}

function Instructions({ session }: { session: Session }) {
  const project = session.projectId
  const name = useStore((s) => s.projects.find((p) => p.id === project)?.name)
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    void safe(project ? api.call('instructions', project) : api.call('chatInstructions', session.id)).then(setSaved)
  }, [project, session.id])
  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      if (project) await api.call('setInstructions', project, draft)
      else await api.call('setChatInstructions', session.id, draft)
      setSaved(draft)
      dialog.current?.close()
    } catch (e) { setError((e as Error).message) }
    finally { setSaving(false) }
  }
  return <>
    <button type="button" className="erow" disabled={saved === null} aria-haspopup="dialog" onClick={() => {
      setDraft(saved ?? '')
      setError('')
      dialog.current?.showModal()
      dialog.current?.querySelector('textarea')?.focus()
    }}>
      <I n="note" s={17} /><span className="tx">Instructions{saved && <span style={{ color: 'var(--tx3)' }}> · {saved.slice(0, 40)}</span>}</span><span className="erow-r">{saved ? 'Edit' : 'Add'}</span>
    </button>
    <dialog ref={dialog} className="instructions-dialog" aria-label="Instructions" onKeyDown={(e) => {
      e.stopPropagation()
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void save()
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 17 }}>{project ? 'Project instructions' : 'Chat instructions'}</strong>
        <button className="ib" aria-label="Close instructions" onClick={() => dialog.current?.close()}><I n="x" /></button>
      </div>
      <p style={{ color: 'var(--tx2)', margin: '4px 0 14px' }}>{project ? `Applies to every chat and thread in ${name}.` : 'Applies to this chat and its side chats.'}</p>
      <textarea aria-label="Instructions" className="inp" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="How should Relay work on your requests?" />
      {error && <div role="alert">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <button className="btn gh" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="btn pr" disabled={saving} onClick={() => void save()}>Save</button>
      </div>
    </dialog>
  </>
}

function ChatEnvironment({ session }: { session: Session }) {
  const memories = useStore((st) => st.memories)
  const [folder, setFolder] = useState<string>('')
  const version = useStore((s) => s.contextVersion)
  useEffect(() => {
    let current = true
    void safe(api.call('chatFolder', session.id)).then((path) => { if (current && path) setFolder(path) })
    return () => { current = false }
  }, [session.id, version])
  useEffect(() => {
    void api.call('memories').then((m) => set({ memories: m }))
  }, [session.id])
  const home = (p: string) => p.replace(/^\/Users\/[^/]+/, '~')
  const name = folder.split('/').filter(Boolean).pop() ?? '~'
  return (
    <div className="sec" style={{ paddingTop: 8 }}>
      <div className="sech" style={{ cursor: 'default' }}>Environment</div>
      <div className="erow" title="Runs on this Mac with your signed-in Claude Code and Codex"><I n="laptop" s={17} /><span className="tx">Local</span><span className="erow-r">This Mac</span></div>
      <button type="button" className="erow" title="Change the folder this chat works in" onClick={() => void safe(api.call('pickChatFolder', session.id)).then((p) => p && setFolder(p))}>
        <I n="folder" s={17} /><span className="tx" title={home(folder)}>{name}</span><span className="erow-r">Change</span>
      </button>
      <OutputRow session={session} />
      <ChatContextItems session={session} />
      <Instructions key={session.id} session={session} />
      <button type="button" className="erow" onClick={() => set({ settingsOpen: true, settingsTab: 'personal' })}>
        <I n="brain" s={17} /><span className="tx">Memory</span><span className="erow-r">{memories.length ? `${memories.length} saved` : ''}</span>
      </button>
      <RemoteRow session={session} />
    </div>
  )
}

function ConnectorsRow({ session }: { session: Session }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.call<'connectorStatus'>>> | null>(null)
  useEffect(() => void api.call('connectorStatus', session.projectId, false).then(setRows).catch(() => {}), [session.projectId])
  const on = (rows ?? []).filter((r) => r.claude.state === 'connected' || r.codex.state === 'connected')
  return (
    <div className="sec">
      <button type="button" className="erow" style={{ fontWeight: 600, color: 'var(--tx)' }} title={on.map((r) => r.label).join(', ')} onClick={() => set({ page: 'extensions' })}>
        <span className="tx">Connectors <I n="chevr" s={14} style={{ verticalAlign: -2 }} /></span>
        <span className="erow-r" style={{ fontWeight: 400, display: 'inline-flex', gap: 3, alignItems: 'center' }}>{rows ? (on.length ? <>{on.slice(0, 5).map((r) => <ConnectorIcon key={r.id} name={r.id} size={16} />)}{on.length > 5 ? ` +${on.length - 5}` : ''}</> : 'None') : '…'}</span>
      </button>
    </div>
  )
}

function Outputs({ session, tick }: { session: Session; tick: number }) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof api.call<'chatOutputs'>>>>([])
  const [more, setMore] = useState(false)
  useEffect(() => void api.call('chatOutputs', session.id).then(setItems), [session.id, tick])
  const shown = more ? items : items.slice(0, 4)
  return (
    <div className="sec">
      <div className="sech" style={{ cursor: 'default' }}>Outputs</div>
      {items.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--tx3)', padding: '0 4px 6px' }}>Files and pull requests from this chat show up here.</div>}
      {shown.map((o) => (
        o.kind === 'file' ? (
          <PathLabel key={o.target} path={o.target} right={<span className="erow-r">File</span>} />
        ) : (
          <button key={o.target} type="button" className="erow" title={o.target} onClick={() => void api.call('openExternal', o.target)}>
            <I n="pr" s={17} /><span className="tx">{o.label}</span><span className="erow-r">Pull request</span>
          </button>
        )
      ))}
      {items.length > 4 && <button type="button" className="erow" style={{ color: 'var(--tx3)' }} onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}
    </div>
  )
}

function Panel({ session }: { session: Session }) {
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const msgCount = useStore((s) => (s.messages[session.id] ?? []).length)
  const tick = msgCount + plans.filter((p) => p.status === 'done').length + (session.status === 'idle' ? 1 : 0)
  const background = plans.filter((p) => p.status === 'running' || p.status === 'draft').reverse()
  const finished = plans.filter((p) => !(p.status === 'running' || p.status === 'draft')).reverse()
  return (
    <div>
      <ChatEnvironment session={session} />
      <ConnectorsRow session={session} />
      <Outputs session={session} tick={tick} />
      {background.length > 0 && <Sec title="Background tasks" count={background.length}>{background.map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {finished.length > 0 && <Sec title="Finished tasks" count={finished.length} defaultOpen={false}>{finished.slice(0, 20).map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
    </div>
  )
}

export function Pane({ session }: { session: Session }) {
  const [pnw, setPnw] = usePanelWidth('pane', 380)
  const pane = useStore((s) => s.pane)
  const sideId = useStore((s) => s.sideChat[session.id] ?? null)
  const side = useStore((s) => s.sessions.find((x) => x.id === sideId))
  const openPlanId = useStore((s) => s.openPlanId)
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const needCount = useStore((s) => s.approvals.filter((a) => a.sessionId === session.id && a.subtaskId).length) + plans.filter((p) => p.status === 'draft').length
  const isProject = !!session.projectId
  const sideQuotes = useStore((s) => sideId ? s.quote[sideId] : undefined)
  const [tab, setTab] = useState<'threads' | 'context' | 'overview' | 'logs' | 'side'>(isProject ? 'threads' : 'overview')
  useEffect(() => {
    if (sideId) setTab('side')
  }, [sideId, sideQuotes])
  useEffect(() => {
    if (openPlanId) setTab(isProject ? 'threads' : 'overview')
  }, [openPlanId])
  useEffect(() => {
    setTab(isProject ? 'threads' : 'overview')
  }, [session.id])
  const [wide, setWide] = useState(false)
  if (!pane) return null
  const cur = tab === 'side' && !side ? (isProject ? 'threads' : 'overview') : tab
  const activeCount = plans.filter((p) => !p.resolvedAt && (p.status === 'running' || p.status === 'draft')).length
  const showDetail = !!openPlanId && plans.some((p) => p.id === openPlanId) && cur !== 'side'
  const openPlan = plans.find((p) => p.id === openPlanId)
  const tabs: { id: typeof tab; label: string; icon: string; badge?: number; count?: number }[] = isProject
    ? [{ id: 'threads', label: 'Threads', icon: 'threads', badge: needCount, count: activeCount }, { id: 'context', label: 'Context', icon: 'ctx' }, { id: 'logs', label: 'Logs', icon: 'logs' }]
    : [{ id: 'overview', label: 'Overview', icon: 'ctx', badge: needCount }, { id: 'logs', label: 'Logs', icon: 'logs' }]
  return (
    <aside className="rise pane" style={{ width: wide ? Math.min(window.innerWidth * 0.62, 1100) : pnw, maxWidth: '92vw', flexShrink: 0, borderLeft: '1px solid var(--ln)', display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
      <div className="drag" style={{ height: 48, display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px', flexShrink: 0 }} role="tablist" aria-label="Pane">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={cur === t.id} className={`tabi nodrag ${cur === t.id ? 'on' : ''}`} onClick={() => { setTab(t.id); set({ openPlanId: null }) }}>
            <I n={t.icon} s={16} />{t.label}{t.count ? <span className="tab-count" style={t.badge ? { background: 'var(--wn)' } : undefined}>{t.count}</span> : t.badge ? <span className="dot" style={{ background: 'var(--wn)' }} /> : null}
          </button>
        ))}
        {side && (
          <span style={{ display: 'inline-flex', alignItems: 'center' }} className="nodrag">
            <button type="button" role="tab" aria-selected={cur === 'side'} className={`tabi ${cur === 'side' ? 'on' : ''}`} onClick={() => setTab('side')}><I n="quote" s={16} />Side chat{side.status !== 'idle' && <span className="dot pulse" style={{ background: 'var(--ac)' }} />}</button>
            <button type="button" className="ib" style={{ minWidth: 28, height: 28 }} title="Close side chat" aria-label="Close side chat" onClick={() => { set((s) => ({ sideChat: { ...s.sideChat, [session.id]: null } })); setTab(isProject ? 'threads' : 'overview') }}><I n="x" s={14} /></button>
          </span>
        )}
        {isProject && <button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title="New thread" aria-label="New thread" onClick={() => { setTab('threads'); set((st) => ({ openPlanId: null, newThreadTick: (st.newThreadTick ?? 0) + 1 })) }}><I n="plus" s={16} /></button>}
        <div style={{ flexGrow: 1 }} />
        <button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title={wide ? 'Collapse' : 'Expand'} aria-label={wide ? 'Collapse pane' : 'Expand pane'} aria-pressed={wide} onClick={() => setWide(!wide)}><I n={wide ? 'shrink' : 'expand'} s={15} /></button>
        <button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title="Close pane" aria-label="Close pane" onClick={() => set({ pane: null })}><I n="close" s={16} /></button>
      </div>
      {cur === 'side' && side ? (
        <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <ChatView key={side.id} session={side} compact />
        </div>
      ) : isProject && showDetail && cur === 'threads' && openPlan ? (
        <ThreadView key={openPlan.id} session={session} plan={openPlan} />
      ) : (
        <div className="scroll" style={{ flexGrow: 1, minHeight: 0, padding: '0 12px 16px' }}>
          {showDetail ? <ThreadDetail session={session} /> : cur === 'threads' ? <ProjectThreads session={session} /> : cur === 'logs' ? <LogsPanel session={session} /> : cur === 'context' ? <><ContextTab session={session} /><Sec title="Environment" defaultOpen={false}><Environment session={session} /><ContextSec session={session} tick={0} /></Sec></> : <Panel session={session} />}
        </div>
      )}
      {!(isProject && showDetail && cur === 'threads') && <footer className="usage-dock scroll"><UsageSec session={cur === 'side' && side ? side : session} /></footer>}
      <Resizer side="left" label="Resize right panel" width={pnw} setWidth={setPnw} min={300} max={() => Math.min(760, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 600 : 0))} def={380} />
    </aside>
  )
}

function OutputRow({ session }: { session: Session }) {
  const [out, setOut] = useState<{ path: string; isDefault: boolean } | null>(null)
  useEffect(() => { void api.call('outputFolder', session.id).then(setOut).catch(() => {}) }, [session.id, session.projectId])
  if (!out) return null
  const short = out.path.replace(/^\/Users\/[^/]+/, '~')
  return (
    <div className="erow out-row" title={`Generated files are saved here${out.isDefault ? ' (default)' : ''}: ${short}`}>
      <I n="archive" s={17} />
      <button type="button" className="tx out-name" onClick={() => void safe(api.call('setOutputFolder', session.id, 'pick')).then((r) => r && setOut(r))}>
        Output <span style={{ color: 'var(--tx3)' }}>· {short.split('/').slice(-2).join('/')}</span>
      </button>
      <span className="out-acts">
        <button type="button" className="ib sm" title="Show in Finder" aria-label="Show output folder in Finder" onClick={() => void safe(api.call('reveal', out.path))}><I n="folder" s={13} /></button>
        {!out.isDefault && <button type="button" className="ib sm" title="Reset to default" aria-label="Reset output folder" onClick={() => void safe(api.call('setOutputFolder', session.id, 'reset')).then((r) => r && setOut(r))}><I n="refresh" s={13} /></button>}
        <button type="button" className="erow-r out-change" onClick={() => void safe(api.call('setOutputFolder', session.id, 'pick')).then((r) => r && setOut(r))}>Change</button>
      </span>
    </div>
  )
}
