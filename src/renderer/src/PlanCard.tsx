import { useEffect, useState } from 'react'
import { I } from './icons'
import { Markdown } from './md'
import { ActivityLine, ApprovalCard, StepsRow, estLine, fmtPct } from './Chat'
import { EffortPicker, EffortIcon } from './Composer'
import { api, approveDraft, getState, laneKey, safe, set, specLocked, specOpen, useStore, useKept } from './store'
import { hideBrief } from '../../shared/brief'
import { Dropdown } from './Dropdown'
import { modelOptions } from './Settings'
import { stepKey } from '../../shared/types'
import type { Effort, Plan, PlanRow, Session } from '../../shared/types'
import { dollars, spendOf, spendTip } from '../../shared/prices'
import { implementationKinds, previewWaves, roleLabel } from '../../shared/waves'
import { canRunLocalStep, localModelInfo, localModelName } from '../../shared/localModels'

function StepIcon({ r }: { r: PlanRow }) {
  if (r.status === 'running') return <span className="dot pulse" style={{ background: 'var(--ac)' }} />
  if (r.status === 'done') return <I n="check" s={14} style={{ color: 'var(--ok)' }} />
  if (r.status === 'failed' || r.status === 'blocked') return <I n="x" s={14} style={{ color: 'var(--bd)' }} />
  if (r.status === 'skipped') return <span style={{ width: 14, textAlign: 'center', color: 'var(--tx3)' }}>–</span>
  return <span style={{ width: 10, height: 10, borderRadius: 9, border: '1.5px solid var(--tx3)', display: 'inline-block', margin: 2 }} />
}

function StepRow({ plan, r, session }: { plan: Plan; r: PlanRow; session: Session }) {
  const catalog = useStore((s) => s.catalog)
  const localModels = useStore((s) => s.localModels)
  const lane = useStore((s) => s.lanes[laneKey(session.id, stepKey(plan, r))])
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id && a.subtaskId === stepKey(plan, r))
  // A step with an unsaved edit comes back open.
  const [open, setOpen] = useState(() => `spec:${plan.id}:${r.id}` in getState().kept)
  const editable = plan.status === 'draft' && ['pending', 'skipped'].includes(r.status)
  // A step that has not finished can still change its model. It carries on with the new one.
  const movable = editable || ['running', 'paused'].includes(plan.status) && ['pending', 'running'].includes(r.status) && !r.role && !(r.status === 'running' && r.kind === 'connector_write')
  const setModel = (patch: { model?: string; effort?: Effort }) => void safe(editable ? api.call('editPlanRow', plan.id, r.id, patch) : api.call('setThreadModel', plan.id, patch, r.id))
  const excluded = r.status === 'skipped' && r.skipRequested === false
  const deps = plan.rows.filter((step) => r.dependsOn.includes(step.id))
  const est = r.estimate[r.assignment.engine]
  const local = localModelName(r.assignment.model)
  const spend = r.usage ? spendOf(r.assignment.model, r.usage) : null
  const model = local ? localModelInfo(local) : catalog.find((m) => m.id === r.assignment.model)
  const options = r.assignment.pinned ? catalog.filter((m) => m.engine === r.assignment.engine) : catalog
  const availableLocal = !r.assignment.pinned && !r.assignment.modelPinned && !plan.imagePaths?.length && canRunLocalStep(r)
    ? localModels.map((m) => localModelInfo(m.name)) : []
  if (local && model && !availableLocal.some((m) => m.id === model.id)) availableLocal.push(model)
  useEffect(() => {
    if (approvals.length || r.status === 'running' || r.status === 'failed') setOpen(true)
  }, [approvals.length, r.status])
  const tip = `${r.goal}\nWhy this model: ${r.assignment.reason}${r.acceptance ? `\nDone when: ${r.acceptance}` : ''}\nEstimate: ${fmtPct(est.low)}–${fmtPct(est.high)}% (${est.confidence} confidence)`
  return (
    <div style={{ borderTop: '1px solid var(--ln)' }}>
      <div className="step" title={tip} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 2 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}><StepIcon r={r} /></span>
          <button type="button" style={{ all: 'unset', flexGrow: 1, minWidth: 0, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 13.5, color: r.status === 'skipped' ? 'var(--tx3)' : 'var(--tx)', textDecoration: r.status === 'skipped' ? 'line-through' : 'none' }} onClick={() => setOpen(!open)} aria-expanded={open}>
            {r.role && <span className="build-role">{roleLabel(r)} · </span>}{r.title}
          </button>
          <span className="mono" style={{ color: 'var(--tx3)', fontSize: 11.5, textAlign: 'right', whiteSpace: 'nowrap' }} title={spend && !local && !r.waitReason ? spendTip(spend) : "Estimated share of this plan's 5-hour window"}>
            {r.waitReason ? `Waiting for ${r.waitReason}` : local ? 'On this Mac' : spend ? dollars(spend) : `${fmtPct(est.low)}–${fmtPct(est.high)}%`}
          </span>
          {editable && (
            <button type="button" className="ib" style={{ width: 24, height: 24, minWidth: 24, padding: 0 }} disabled={excluded} title={excluded ? 'Include the prerequisites first' : r.status === 'skipped' ? 'Include step' : 'Skip step and dependents'} aria-label={r.status === 'skipped' ? 'Include step' : 'Skip step'} onClick={() => void safe(api.call('editPlanRow', plan.id, r.id, { skip: r.status !== 'skipped' }))}>
              <I n={r.status === 'skipped' ? 'plus' : 'x'} s={12} />
            </button>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 22 }}>
          <Dropdown label={`Model for ${r.title}`} compact disabled={!movable} value={r.assignment.model} onChange={(model) => setModel({ model })} options={modelOptions([...options, ...availableLocal])} />
          {!local && (movable ? (
            <EffortPicker compact value={r.assignment.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort: Effort) => setModel({ effort })} />
          ) : (
            <EffortIcon effort={r.assignment.effort} size={13} />
          ))}
          <span style={{ fontSize: 11.5, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>· {r.assignment.reason}</span>
        </div>
      </div>
      {approvals.map((a) => <div key={a.id} style={{ margin: '4px 12px 8px' }}><ApprovalCard a={a} /></div>)}
      {open && (
        <div className="lane">
          <div className="build-detail">
            {editable && !r.revision && !r.attempts && (r.role === 'oracle' || r.role === 'evaluator') &&
              <button className="btn gh" onClick={() => void safe(api.call('configureBuild', plan.id, 'remove', r.id))}>{r.role === 'oracle' ? 'Remove test-first step' : 'Remove evaluator'}</button>}
            {deps.length > 0 && <span>Requires {deps.map((d) => d.title).join(', ')}</span>}
            {r.previousFailure && <span className="build-warning">Previous failure · {r.previousFailure}</span>}
            {r.guidance && <span>Reviewer note · {r.guidance}</span>}
            {r.dispute && <strong className="build-warning">Specification needs review</strong>}
            <Spec key={JSON.stringify([r.goal, r.acceptance])} plan={plan} row={r} editable={editable && r.status === 'pending'} />
            {r.startedAt && r.finishedAt && <span>Ran for {seconds(r.finishedAt - r.startedAt)} · waited {seconds(r.startedAt - (r.queuedAt ?? r.startedAt))}</span>}
            {r.evidence?.checks.map((c, i) => <code key={i}><span style={{ color: c.passed ? 'var(--ok)' : 'var(--wn)' }}>{c.passed ? 'Passed' : r.role === 'oracle' && r.status === 'done' ? 'Expected failure' : 'Failed'}</span> {c.command}</code>)}
            {!!r.evidence?.files.length && <span>Updated {r.evidence.files.join(', ')}</span>}
          </div>
          <div style={{ color: 'var(--tx3)', fontSize: 11.5, marginBottom: 6 }}>
            {r.assignment.reason}
            {r.attempts > 1 ? ` · attempt ${r.attempts}` : ''}
          </div>
          {lane && <StepsRow events={lane.events} live={r.status === 'running'} title={r.title} />}
          {lane && r.status === 'running' && <ActivityLine events={lane.events} engine={r.assignment.engine} />}
          {r.status === 'running' && lane?.text ? <Markdown text={hideBrief(lane.text).slice(-6000)} /> : r.resultSummary ? <Markdown text={r.resultSummary} /> : null}
        </div>
      )}
    </div>
  )
}

function FitWarning({ plan }: { plan: Plan }) {
  const engines = useStore((s) => s.engines)
  const msgs: string[] = []
  for (const e of engines) {
    const high = plan.rows.filter((r) => r.status === 'pending').reduce((a, r) => a + r.estimate[e.engine].high, 0)
    if (high <= 0) continue
    const used = Math.max(0, ...e.windows.map((w) => w.usedPercent))
    if (e.state === 'exhausted') msgs.push(`${e.engine === 'claude' ? 'Claude' : 'Codex'} is at its limit`)
    else if (used + high > 100) msgs.push(`${e.engine === 'claude' ? 'Claude' : 'Codex'} may run out: about ${Math.round(100 - used)}% left`)
  }
  if (!msgs.length) return null
  return <span className="pill" title={msgs.join('. ')} style={{ color: 'var(--bd)', height: 22 }}><I n="shield" s={14} />{msgs[0]}</span>
}

export function PlanCard({ plan, session }: { plan: Plan; session: Session }) {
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
  const { groups, wave, error } = previewWaves(plan.rows)
  if (error) return <div className="thread-err">Cannot run this plan · {error} <button type="button" className="btn sm" onClick={() => { set((s) => ({ drafts: { ...s.drafts, [session.id]: `Make a new plan for “${plan.title}”. The last one could not run: ${error}` } })); document.getElementById('composer')?.focus() }}>Ask for a new one</button></div>
  const pending = plan.rows.some((r) => r.status === 'pending')
  const auto = !plan.reviewWaves && !plan.revision && pending
  const done = plan.rows.filter((r) => r.status === 'done').length
  return (
    <div className="card build-card" style={{ overflow: 'hidden', flexShrink: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px' }}>
        <span style={{ fontWeight: 600, flexGrow: 1 }}>{plan.title}</span>
        {plan.status === 'draft' && <FitWarning plan={plan} />}
        <span style={{ fontSize: 12, whiteSpace: 'nowrap', color: plan.withinBudget ? 'var(--tx3)' : 'var(--wn)' }} title={`Estimated share of each plan's 5-hour window. Budget per plan: ${settings?.budgetPercentPerPlan ?? 25}%`}>
          {estLine(plan)}
        </span>
      </div>
      {plan.status === 'draft' && <div className="build-options">
        {groups.length > 1 && <label className="sw">
          <input type="checkbox" checked={!!plan.reviewWaves} onChange={(e) => void safe(api.call('configureBuild', plan.id, e.target.checked ? 'review' : 'continuous'))} />
          <span className="tr"><span className="kn" /></span>Review between waves
        </label>}
        {pending && plan.rows.length < 12 && !plan.rows.some((r) => r.role === 'evaluator') &&
          <button type="button" className="btn gh" title="Add a separate read-only review of the evidence. Uses an extra model call." onClick={() => void safe(api.call('configureBuild', plan.id, 'evaluate'))}>Add evaluator</button>}
        {plan.rows.some((r) => r.role && r.status === 'pending') && <span>Extra workers count toward the estimate.</span>}
        {!!plan.revision && <span className="build-warning">Retry {plan.revision} · Check for partial changes before repeating any action.</span>}
      </div>}
      {groups.map((group, i) => <div key={i}>
        {groups.length > 1 && <div className="build-wave">
          <strong>Wave {i + 1}</strong>
          <span>{group.filter((r) => r.status === 'done').length} of {group.filter((r) => r.status !== 'skipped').length} done</span>
        </div>}
        {group.map((r) => <StepRow key={stepKey(plan, r)} plan={plan} r={r} session={session} />)}
      </div>)}
      {plan.status === 'paused' && <Checkpoint key={wave} plan={plan} wave={wave} />}
      {plan.status === 'failed' && <Retry plan={plan} />}
      {plan.status !== 'paused' && <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid var(--ln)' }}>
        {plan.status === 'draft' && (
          <>
            {auto && <label className="sw" title="Start plans within budget without asking. Writes still ask.">
              <input type="checkbox" aria-label="Auto-approve this plan" disabled={!plan.withinBudget} title={plan.withinBudget ? undefined : 'Over the budget you set, so it waits for you to press Run'} checked={!!counting} onChange={(e) => void safe(api.call('setAutoApprove', plan.id, e.target.checked))} />
              <span className="tr"><span className="kn" /></span><span style={{ whiteSpace: 'nowrap' }}>Start automatically</span>
            </label>}
            {counting && <span style={{ fontSize: 12.5, color: 'var(--ac)', whiteSpace: 'nowrap' }}>in {Math.ceil((autoAt - now) / 1000)}s</span>}
            {pending && !plan.withinBudget && <span style={{ fontSize: 12.5, color: 'var(--wn)' }}>Over budget, waiting for you</span>}
            <div style={{ flexGrow: 1 }} />
            {counting ? (
              <button type="button" className="btn gh" onClick={() => void safe(api.call('cancelAutoApprove', plan.id))}>Cancel</button>
            ) : (
              <button type="button" className="btn gh" title="Save your model changes as routing rules" onClick={() => void safe(api.call('rememberPlan', plan.id)).then((r) => r && set({ toast: r.length ? `Saved ${r.length} rule${r.length > 1 ? 's' : ''}` : 'No changes to remember' }))}>Remember</button>
            )}
            <button type="button" className="btn pr" title={pending ? '⌘↵' : 'Every step is skipped. Include one to run it.'} disabled={!pending} onClick={() => approveDraft(plan.id)}>{pending && plan.reviewWaves ? `Run wave ${wave}` : 'Run'}</button>
          </>
        )}
        {running && (
          <>
            <span style={{ fontSize: 12.5, color: 'var(--tx2)' }}>{done} of {plan.rows.filter((r) => r.status !== 'skipped').length} done</span>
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
      </div>}
    </div>
  )
}

function seconds(ms: number) {
  return ms < 1000 ? Math.max(0, ms) + 'ms' : (ms / 1000).toFixed(1) + 's'
}

function Spec({ plan, row, editable }: { plan: Plan; row: PlanRow; editable: boolean }) {
  const [draft, setDraft] = useKept<{ goal: string; acceptance: string } | undefined>(`spec:${plan.id}:${row.id}`, undefined)
  const { goal, acceptance } = draft ?? row
  const locked = specLocked(plan, row)
  const canEdit = editable && specOpen(plan, row)
  if (draft && canEdit) return <>
    <label>Goal<textarea aria-label="Goal" data-spec-plan={plan.id} className="inp" maxLength={12000} value={goal} onChange={(e) => setDraft({ goal: e.target.value, acceptance })} /></label>
    <label>Acceptance criteria<textarea aria-label="Acceptance criteria" className="inp" maxLength={4000} value={acceptance} onChange={(e) => setDraft({ goal, acceptance: e.target.value })} /></label>
    <div>
      <button className="btn pr" disabled={!goal.trim()} onClick={() => void safe(api.call('editPlanRow', plan.id, row.id, { goal, acceptance })).then((p) => p && setDraft(undefined))}>Save spec</button>
      <button className="btn gh" onClick={() => setDraft(undefined)}>Discard</button>
    </div>
  </>
  return <>
    <span>{row.goal}</span>
    {row.acceptance && <span>Done when {row.acceptance}</span>}
    {editable && locked && <span>Using the specification tested by the completed Oracle.</span>}
    {canEdit && <div>
      <button className="btn gh" onClick={() => { setDraft({ goal, acceptance }); if (plan.autoApprove) void safe(api.call('cancelAutoApprove', plan.id)) }}>Edit spec</button>
      {!row.role && implementationKinds.has(row.kind) && plan.rows.length < 12 &&
        <button className="btn gh" title="Add an Oracle worker to write and run a failing test. Uses an extra model call." onClick={() => void safe(api.call('configureBuild', plan.id, 'oracle', row.id))}>Test first</button>}
    </div>}
  </>
}

function Checkpoint({ plan, wave }: { plan: Plan; wave: number }) {
  const [note, setNote] = useKept(`wave:${plan.id}:${wave}`, '')
  return <div className="build-options">
    <strong>Review completed work before wave {wave}</strong>
    <textarea className="inp" maxLength={2000} aria-label="Reviewer note" placeholder="Optional guidance for the next wave" value={note} onChange={(e) => setNote(e.target.value)} />
    <button className="btn gh" onClick={() => void safe(api.call('stop', plan.sessionId, plan.id))}>Stop</button>
    <button className="btn pr" onClick={() => void safe(api.call('approvePlan', plan.id, note, wave))}>Run wave {wave}</button>
  </div>
}

function Retry({ plan }: { plan: Plan }) {
  const [revise, setRevise] = useState('')
  const completed = plan.rows.filter((r) => r.status === 'done' && r.kind !== 'connector_write')
  return <div className="build-options">
    {completed.length > 0 && <Dropdown className="fill" label="Steps to retry" value={revise} onChange={setRevise} options={[{ value: '', label: 'Retry unfinished work only' }, ...completed.map((r) => ({ value: r.id, label: `Also redo ${r.title} and its dependents` }))]} />}
    <button className="btn gh" onClick={() => void safe(api.call('prepareRetry', plan.id, revise || undefined))}>Review retry</button>
  </div>
}
