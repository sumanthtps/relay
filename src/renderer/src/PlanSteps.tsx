import { useState } from 'react'
import { dollars, spendOf, spendTip } from '../../shared/prices'
import { inWords } from '../../shared/stepsLine'
import { totalTokens, waves } from '../../shared/waves'
import { StepStatus, planEstimate, fmtPct } from './Chat'
import { EFFORT_LABEL } from './Composer'
import { I, ProviderLogo } from './icons'
import { modelInfo, set } from './store'
import type { Plan, PlanRow } from '../../shared/types'

const cap = (t: string) => t[0]!.toUpperCase() + t.slice(1)

function note(plan: Plan, groups: PlanRow[][]): string {
  const sizes = groups.map((g) => g.length)
  const order = sizes.every((n) => n === 1) ? 'One after another.'
    : sizes.length === 1 ? 'All run together.'
      : sizes.length < 4 ? `${cap(sizes.map((n, i) => `${inWords(n)}${i === 0 && n > 1 ? ' run together' : i > 0 && n > 1 ? ' together' : ''}`).join(', then '))}.`
        : `In ${inWords(sizes.length)} rounds.`
  if (plan.status !== 'running') return order
  const e = planEstimate(plan)
  const high = Math.max(e.claude[1], e.codex[1])
  return high > 0 ? `${order} About ${fmtPct(high)}% of your 5 hours.` : order
}

// A plan as a list. The strand beside it splits into one line for each step that runs together.
export function PlanSteps({ plan }: { plan: Plan }) {
  const [all, setAll] = useState(false)
  let groups: PlanRow[][]
  try { groups = waves(plan.rows) } catch { groups = [plan.rows] }
  const rows = groups.flatMap((g, w) => g.map((r, i) => ({ r, w, lane: g.length > 1 && g.length < 4 ? i : null, inset: g.length > 1 })))
  const shown = all ? rows : rows.slice(0, 8)
  const open = () => set({ openPlanId: plan.id, pane: 'panel', browsing: false, filing: false, terming: false })
  return <div className="plan-steps">
    <h3><button type="button" title="Open plan details" onClick={open}>{cap(inWords(plan.rows.length))} steps</button> <small>{plan.status === 'paused' ? 'Paused. Review what came back.' : note(plan, groups)}</small></h3>
    <ul>{shown.map(({ r, w, lane, inset }) => {
      const status = r.waitReason ? 'pending' : r.status
      const s = status === 'running' ? 'work' : status === 'done' ? 'done' : ['failed', 'blocked'].includes(status) ? 'need' : status === 'skipped' ? 'skip' : 'wait'
      const model = modelInfo(r.assignment.model)
      const spend = totalTokens(r) ? spendOf(r.assignment.model, r.usage!) : null
      return <li key={r.id} className={`ps ${s}${inset ? ' in' : ''}`} data-s={s} data-lane={lane ?? undefined} data-wave={lane === null ? undefined : w} title={[r.title, r.assignment.reason, spend && `${dollars(spend)}\n${spendTip(spend)}`].filter(Boolean).join('\n')}>
        <span className="ps-name">{r.title}</span>
        <span className="ps-model"><ProviderLogo engine={model?.engine === 'codex' || r.assignment.engine === 'codex' ? 'codex' : 'claude'} size={14} />{model?.label ?? r.assignment.model} · {EFFORT_LABEL[r.assignment.effort] ?? r.assignment.effort}</span>
        <span className="ps-state">{s === 'work' ? <span className="dots" role="img" aria-label="Working"><i /><i /><i /></span> : s === 'done' ? <I n="check" s={15} color="var(--ok)" /> : s === 'need' ? <StepStatus status={status} /> : null}{s !== 'work' && s !== 'need' && <span className="sr-only">{s === 'done' ? 'Done' : s === 'skip' ? 'Skipped' : 'Waiting'}</span>}</span>
      </li>
    })}</ul>
    {rows.length > 8 && <button type="button" className="ps-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show ${rows.length - 8} more`}</button>}
  </div>
}
