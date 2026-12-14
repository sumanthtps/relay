import { useEffect, useState } from 'react'
import { I } from './icons'
import { Markdown } from './md'
import { ApprovalCard, ToolEvents, estLine, fmtPct } from './Chat'
import { engineColor, EffortPicker } from './Composer'
import { api, laneKey, safe, set, useStore } from './store'
import type { Effort, Plan, PlanRow, Session } from '../../shared/types'

function StepIcon({ r }: { r: PlanRow }) {
  if (r.status === 'running') return <I n="refresh" s={14} style={{ color: 'var(--ac)' }} />
  if (r.status === 'done') return <I n="check" s={14} style={{ color: 'var(--ok)' }} />
  if (r.status === 'failed' || r.status === 'blocked') return <I n="x" s={14} style={{ color: 'var(--bd)' }} />
  if (r.status === 'skipped') return <span style={{ width: 14, textAlign: 'center', color: 'var(--tx3)' }}>–</span>
  return <span style={{ width: 10, height: 10, borderRadius: 9, border: '1.5px solid var(--tx3)', display: 'inline-block', margin: 2 }} />
}

function StepRow({ plan, r, session }: { plan: Plan; r: PlanRow; session: Session }) {
  const catalog = useStore((s) => s.catalog)
  const lane = useStore((s) => s.lanes[laneKey(session.id, r.id)])
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id && a.subtaskId === r.id)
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
          <span className="mono" style={{ color: 'var(--tx3)', fontSize: 11.5, textAlign: 'right' }} title="Estimated share of this plan's 5-hour window">
            {fmtPct(est.low)}–{fmtPct(est.high)}%
          </span>
          {editable && (
            <button type="button" className="ib" style={{ width: 24, height: 24, minWidth: 24, padding: 0 }} title={r.status === 'skipped' ? 'Include step' : 'Skip step'} aria-label={r.status === 'skipped' ? 'Include step' : 'Skip step'} onClick={() => void safe(api.call('editPlanRow', plan.id, r.id, { skip: r.status !== 'skipped' }))}>
              <I n={r.status === 'skipped' ? 'plus' : 'x'} s={12} />
            </button>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 22 }}>
          <span className="dot" style={{ background: engineColor(r.assignment.engine) }} />
          <select className="ms" aria-label={`Model for ${r.title}`} value={r.assignment.model} disabled={!editable} onChange={(e) => void safe(api.call('editPlanRow', plan.id, r.id, { model: e.target.value }))}>
            {catalog.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          {editable ? (
            <EffortPicker compact value={r.assignment.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort: Effort) => void safe(api.call('editPlanRow', plan.id, r.id, { effort }))} />
          ) : (
            <span style={{ fontSize: 12, color: 'var(--tx3)' }}>{r.assignment.effort}</span>
          )}
          <span style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>· {r.assignment.reason}</span>
        </div>
      </div>
      {open && (
        <div className="lane">
          <div style={{ color: 'var(--tx3)', marginBottom: 4 }}>{r.goal}</div>
          <div style={{ color: 'var(--tx3)', fontSize: 11.5, marginBottom: 6 }}>
            {r.assignment.reason}
            {r.attempts > 1 ? ` · attempt ${r.attempts}` : ''}
          </div>
          {lane && <ToolEvents events={lane.events} limit={12} />}
          {approvals.map((a) => <div key={a.id} style={{ margin: '6px 0' }}><ApprovalCard a={a} /></div>)}
          {lane?.text ? <Markdown text={lane.text.slice(-6000)} /> : r.resultSummary ? <Markdown text={r.resultSummary} /> : r.status === 'running' ? <span className="pulse">Working…</span> : null}
        </div>
      )}
    </div>
  )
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
        <span style={{ fontSize: 12, color: plan.withinBudget ? 'var(--tx3)' : 'var(--wn)' }} title={`Estimated share of each plan's 5-hour window. Budget per plan: ${settings?.budgetPercentPerPlan ?? 25}%`}>
          {estLine(plan)}
        </span>
      </div>
      {plan.rows.map((r) => <StepRow key={r.id} plan={plan} r={r} session={session} />)}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid var(--ln)' }}>
        {plan.status === 'draft' && (
          <>
            <label className="sw" title="Start plans within budget without asking. Writes still ask.">
              <input type="checkbox" checked={plan.autoApprove} onChange={(e) => { if (!e.target.checked) void safe(api.call('cancelAutoApprove', plan.id)); else void safe(api.call('saveSettings', { autoApprove: true })) }} />
              <span className="tr"><span className="kn" /></span>Auto-approve
            </label>
            {counting && <span style={{ fontSize: 12.5, color: 'var(--ac)' }}>Starting in {Math.ceil((autoAt - now) / 1000)}s</span>}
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
            <button type="button" className="btn gh" onClick={() => void safe(api.call('stop', session.id))}>Stop</button>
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

function Threads({ session }: { session: Session }) {
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const openPlanId = useStore((s) => s.openPlanId)
  const open = plans.find((p) => p.id === openPlanId)
  if (open)
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="ib" title="All threads" aria-label="All threads" onClick={() => set({ openPlanId: null })}><I n="back" /></button>
          <span style={{ fontWeight: 600, flexGrow: 1 }}>Thread</span>
          <span className="pill">v{open.version}</span>
        </div>
        <PlanCard plan={open} session={session} />
      </div>
    )
  if (!plans.length) return <div className="empty">Plans appear here as threads. Switch the composer to Plan, or ask for something with connectors or several steps.</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {[...plans].reverse().map((p) => (
        <button key={p.id} type="button" className="si" style={{ alignItems: 'flex-start', padding: '8px 10px' }} onClick={() => set({ openPlanId: p.id })}>
          <span className="dot" style={{ marginTop: 7, background: p.status === 'done' ? 'var(--ok)' : p.status === 'running' ? 'var(--ac)' : p.status === 'draft' ? 'var(--wn)' : 'var(--bd)' }} />
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flexGrow: 1 }}>
            <span className="tx" style={{ color: 'var(--tx)' }}>{p.title}</span>
            <span style={{ fontSize: 12, color: 'var(--tx3)' }}>{p.rows.length} steps · {p.status} · {new Date(p.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

function Context({ session }: { session: Session }) {
  const [ctx, setCtx] = useState<Awaited<ReturnType<typeof api.call<'projectContext'>>> | null>(null)
  const [conn, setConn] = useState<Awaited<ReturnType<typeof api.call<'connectors'>>> | null>(null)
  useEffect(() => {
    void api.call('projectContext', session.projectId).then(setCtx)
    void api.call('connectors', session.projectId).then(setConn)
  }, [session.projectId])
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {!ctx && <div className="empty">This chat has no project folder. Start a chat from a project to give it files and memory.</div>}
      {ctx && (
        <>
          <div className="card" style={{ padding: '10px 12px', display: 'flex', gap: 8, alignItems: 'center' }}>
            <I n="folder" />
            <span style={{ fontWeight: 600 }}>This computer</span>
            <span className="mono" style={{ color: 'var(--tx3)', flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ctx.project.path.replace(/^\/Users\/[^/]+/, '~')}</span>
            {ctx.branch && <span className="pill mono">{ctx.branch}</span>}
          </div>
          <div>
            <div className="lbl" style={{ marginBottom: 6 }}>Instructions</div>
            {ctx.memory.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>No CLAUDE.md or AGENTS.md in this folder.</div>}
            {ctx.memory.map((m) => (
              <details key={m.name} className="card" style={{ padding: '8px 12px', marginBottom: 6 }}>
                <summary style={{ cursor: 'pointer', fontSize: 13 }}>{m.name}</summary>
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 11.5, color: 'var(--tx2)', maxHeight: 220, overflow: 'auto' }}>{m.text}</pre>
              </details>
            ))}
          </div>
          <div>
            <div className="lbl" style={{ marginBottom: 6 }}>Files</div>
            {ctx.files.slice(0, 40).map((f) => (
              <div key={f.name} className="row" style={{ padding: '5px 2px' }}>
                <I n={f.isDir ? 'folder' : 'file'} s={13} style={{ color: 'var(--tx3)' }} />
                <span style={{ flexGrow: 1, fontSize: 13 }}>{f.name}</span>
                <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{new Date(f.mtime).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {conn && (
        <div>
          <div className="lbl" style={{ marginBottom: 6 }}>Connectors</div>
          {conn.installed.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>None yet. Add them in Plugins.</div>}
          {conn.installed.map((c) => (
            <div key={c.name} className="row" style={{ padding: '5px 2px' }}>
              <I n="plug" s={13} style={{ color: 'var(--tx3)' }} />
              <span style={{ flexGrow: 1, fontSize: 13 }}>{c.name}</span>
              <span className="pill" style={{ height: 20, fontSize: 11 }}>{[c.inClaude && 'CC', c.inCodex && 'CX'].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function Pane({ session }: { session: Session }) {
  const pane = useStore((s) => s.pane)
  const pendingSteps = useStore((s) => s.approvals.filter((a) => a.sessionId === session.id && a.subtaskId).length)
  if (!pane) return null
  return (
    <aside className="rise" style={{ width: 440, flexShrink: 0, borderLeft: '1px solid var(--ln)', display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
      <div className="drag" style={{ height: 48, display: 'flex', alignItems: 'center', gap: 4, padding: '0 10px', flexShrink: 0 }} role="tablist" aria-label="Pane">
        <button type="button" role="tab" aria-selected={pane === 'threads'} className={`tabi nodrag ${pane === 'threads' ? 'on' : ''}`} onClick={() => set({ pane: 'threads' })}>
          <I n="threads" s={13} />Threads{pendingSteps ? <span className="dot" style={{ background: 'var(--wn)' }} /> : null}
        </button>
        <button type="button" role="tab" aria-selected={pane === 'context'} className={`tabi nodrag ${pane === 'context' ? 'on' : ''}`} onClick={() => set({ pane: 'context' })}><I n="ctx" s={13} />Context</button>
        <div style={{ flexGrow: 1 }} />
        <button type="button" className="ib nodrag" title="Close pane" aria-label="Close pane" onClick={() => set({ pane: null })}><I n="close" s={14} /></button>
      </div>
      <div className="scroll" style={{ flexGrow: 1, minHeight: 0, padding: '4px 14px 16px' }}>
        {pane === 'threads' ? <Threads session={session} /> : <Context session={session} />}
      </div>
    </aside>
  )
}
