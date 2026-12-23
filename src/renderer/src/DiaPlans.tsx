import { useEffect, useId, useRef, useState } from 'react'
import { CalendarDays, Check, ChevronRight, Copy, Flag, History, Layers, ListChecks, Pencil, Plus, Sparkles, Sun, Trash2 } from 'lucide-react'
import { jobs, levels, period, planGoals, type DiaPlan, type DiaState, type Level } from '../../shared/dia'
import { capture, copyDaily, Empty, matches, SearchInput } from './DiaDailyTools'
import { api, safe, toast } from './store'
import './dia-plans.css'

const horizons = {
  day: { name: 'Today', icon: Sun, prompt: 'What matters most today?', detail: 'Accept this plan to use its goals as priorities on the Today tab.', example: 'Review the release checklist' },
  week: { name: 'This week', icon: CalendarDays, prompt: 'What needs to move forward this week?', detail: 'Choose the outcomes you want to finish by the end of the week.', example: 'Publish the release notes' },
  month: { name: 'This month', icon: Layers, prompt: 'What milestones should you reach this month?', detail: 'Break larger outcomes into milestones you can work toward this month.', example: 'Launch the onboarding pilot' },
  quarter: { name: 'This quarter', icon: Flag, prompt: 'What do you want to accomplish this quarter?', detail: 'Set measurable outcomes that can guide your monthly plans.', example: 'Reduce onboarding time to ten minutes' }
}
const horizonOrder = [...levels].reverse()

function periodLabel(level: Level, key: string, compact = false) {
  if (level === 'quarter') {
    const match = /^(\d{4}) Q([1-4])$/.exec(key)
    if (!match) return key
    const year = Number(match[1])
    const month = (Number(match[2]) - 1) * 3
    return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' })
      .formatRange(new Date(year, month, 1), new Date(year, month + 2, 1))
  }
  const start = new Date(`${level === 'month' ? `${key}-01` : key}T12:00:00`)
  if (Number.isNaN(+start)) return key
  if (level === 'month') return start.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  if (level === 'day') return start.toLocaleDateString(undefined, compact
    ? { month: 'short', day: 'numeric' }
    : { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).formatRange(start, end)
}

function PlanStatus({ plan }: { plan?: DiaPlan }) {
  return <span className={'dd-plan-status' + (plan?.accepted ? ' is-accepted' : plan ? ' is-draft' : '')}>
    {plan?.accepted ? <Check size={13} aria-hidden="true" /> : <span aria-hidden="true" />}
    {plan?.accepted ? 'Accepted' : plan ? 'Draft' : 'Unplanned'}
  </span>
}

function PlanEditor({ level, periodKey, plan, parent, unfinished = [], historical, hidden, targeted, startEditing, running, onReport }: {
  level: Level
  periodKey: string
  plan?: DiaPlan
  parent?: DiaPlan
  unfinished?: string[]
  historical?: boolean
  hidden?: boolean
  targeted: boolean
  startEditing?: boolean
  running: boolean
  onReport: (id: string) => void
}) {
  const [edit, setEdit] = useState(() => startEditing ? (plan?.goals ?? '') : undefined)
  const [cascade, setCascade] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const anchor = useRef<HTMLElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const editHelp = useId()
  const title = jobs[level]
  const horizon = horizons[level]
  const Icon = horizon.icon
  const Heading = historical ? 'h3' : 'h2'
  const saved = plan?.goals ?? ''
  const goals = edit ?? saved
  const editing = edit !== undefined
  const changed = goals.trim() !== saved.trim()
  const checklist = planGoals(saved)
  const completed = checklist.filter((goal) => plan?.completedGoals?.includes(goal)).length
  const lower = levels.slice(levels.indexOf(level) + 1)
  const remaining = unfinished.filter((goal) => !planGoals(goals).includes(goal))

  useEffect(() => {
    if (targeted) anchor.current?.focus()
  }, [targeted])
  useEffect(() => {
    if (editing) textarea.current?.focus()
  }, [editing])

  async function savePlan(accepted: boolean) {
    setSaving(true)
    try {
      if (await safe(api.call('diaPlan', level, goals, accepted, plan?.id))) {
        anchor.current?.focus({ preventScroll: true })
        setEdit(undefined)
        if (lower.length && changed && !historical) setCascade(true)
      }
    } finally {
      setSaving(false)
    }
  }

  async function draftPlan() {
    setDrafting(true)
    try {
      const run = await safe(api.call('diaRun', level))
      if (run?.status === 'failed') toast(run.text)
      else if (run?.status === 'done') {
        if (plan?.accepted) onReport(run.id)
        else toast(title + ' draft ready')
      }
    } finally {
      setDrafting(false)
    }
  }

  function carryForward() {
    setEdit([...planGoals(goals), ...remaining].join('\n'))
    textarea.current?.focus()
  }

  const draftAction = !historical && <button className="btn dd-plan-draft" disabled={running || drafting || saving} onClick={draftPlan}>
    <Sparkles size={15} aria-hidden="true" />{drafting ? 'Drafting…' : plan?.accepted ? 'Suggest updates' : plan ? 'Refresh draft' : 'Draft with Dia'}
  </button>
  const carryAction = !!remaining.length && <button className="dia-link" disabled={saving} onClick={carryForward}>
    Carry forward unfinished goals
  </button>

  return (
    <section ref={anchor} tabIndex={-1} aria-label={title} hidden={hidden}
      className={'dd-plan' + (targeted ? ' dd-highlight' : '')}>
      <div className="dd-plan-heading">
        <span className="dd-plan-icon"><Icon size={21} aria-hidden="true" /></span>
        <div><Heading>{title}</Heading><p>{periodLabel(level, periodKey)}</p></div>
        <PlanStatus plan={plan} />
      </div>

      {parent && <details className="dd-plan-parent">
        <summary>Supports your {jobs[parent.level].toLowerCase()} · {periodLabel(parent.level, parent.period)}</summary>
        <ul>{planGoals(parent.goals).map((goal) => <li key={goal}>{goal}</li>)}</ul>
      </details>}

      {editing ? (
        <div className="dd-plan-edit">
          <label>{historical ? <span>Edit goals</span> : <span>{horizon.prompt}</span>}
            <textarea ref={textarea} aria-label={title} aria-describedby={editHelp} placeholder={horizon.example} rows={4} maxLength={20000}
              value={edit} disabled={saving} onChange={(event) => setEdit(event.target.value)} />
          </label>
          <div className="dd-plan-edit-help"><small id={editHelp}>One goal per line</small>{carryAction}</div>
          <div className="dd-actions dd-plan-actions">
            <button className="btn pr" disabled={saving || !goals.trim() || (plan?.accepted && !changed)} onClick={() => savePlan(true)}>
              <Check size={15} aria-hidden="true" />{plan?.accepted ? 'Save changes' : 'Accept plan'}
            </button>
            <button className="btn" disabled={saving || !goals.trim() || (!!plan && !plan.accepted && !changed)} onClick={() => savePlan(false)}>
              {plan?.accepted ? 'Save as draft' : 'Save draft'}
            </button>
            <button className="btn gh" disabled={saving} onClick={() => {
              anchor.current?.focus({ preventScroll: true })
              setEdit(undefined)
            }}>{changed ? 'Discard edits' : 'Cancel'}</button>
          </div>
        </div>
      ) : plan ? (
        <>
          {checklist.length ? <>
            <div className="dd-plan-progress">
              <strong><ListChecks size={15} aria-hidden="true" /> Goals</strong>
              <small>{completed} of {checklist.length} complete</small>
              <progress value={completed} max={checklist.length} aria-label="Plan goal progress" />
            </div>
            <ul className="dd-goals">
              {checklist.map((goal) => (
                <li key={goal} className="dd-goal-row">
                  <label>
                    <input type="checkbox" checked={!!plan.completedGoals?.includes(goal)}
                      onChange={(event) => safe(api.call('diaCompleteGoal', plan.id, goal, event.target.checked))} />
                    <span>{goal}</span>
                  </label>
                  <button className="ib" aria-label={'Add goal to work: ' + goal} title="Add goal to work"
                    onClick={() => capture(goal, 'plan:' + plan.id + ':' + goal, title + ' · ' + periodKey)}><Plus size={15} /></button>
                </li>
              ))}
            </ul>
          </> : <p>No goals saved yet.</p>}
          <div className="dd-actions dd-plan-actions">
            {!plan.accepted && !!checklist.length && <button className="btn pr" disabled={saving} onClick={() => savePlan(true)}>
              <Check size={15} aria-hidden="true" />Accept plan
            </button>}
            <button className="btn" disabled={saving} onClick={() => setEdit(saved)}><Pencil size={14} aria-hidden="true" />Edit goals</button>
            {draftAction}
            <div className="dd-plan-tools">
              <button className="ib" aria-label="Copy plan" title="Copy plan" onClick={() => copyDaily('# ' + title + ' · ' + periodKey + '\n\n' +
                checklist.map((goal) => '- [' + (plan.completedGoals?.includes(goal) ? 'x' : ' ') + '] ' + goal).join('\n'), 'Plan')}><Copy size={15} /></button>
              <button className="ib" aria-label="Delete plan" title="Delete plan" aria-expanded={confirm}
                onClick={() => setConfirm(!confirm)}><Trash2 size={15} /></button>
            </div>
          </div>
          {carryAction}
        </>
      ) : (
        <div className="dd-plan-start">
          <h3>{horizon.prompt}</h3>
          <p>{horizon.detail}</p>
          <div className="dd-actions dd-plan-actions">
            <button className="btn pr" onClick={() => setEdit('')}><Plus size={16} aria-hidden="true" />Add goals</button>
            {draftAction}
          </div>
          {carryAction}
        </div>
      )}

      {confirm && plan && <div className="dd-feedback dd-actions"><span>Delete this saved plan?</span>
        <button className="btn dn" onClick={async () => {
          if (await safe(api.call('diaDeletePlan', plan.id)) !== null) setConfirm(false)
        }}>Delete saved plan</button>
        <button className="btn gh" onClick={() => setConfirm(false)}>Cancel</button>
      </div>}
      {cascade && <div className="dd-feedback dd-actions">
        <span>Draft updates for your shorter-term plans?</span>
        <button className="btn" disabled={running} onClick={async () => {
          setCascade(false)
          for (const next of lower) await safe(api.call('diaRun', next))
        }}>Draft updates</button>
        <button className="btn gh" onClick={() => setCascade(false)}>Keep as is</button>
      </div>}
    </section>
  )
}

export function Plans({ state, now, target, editToday, running, onReport }: {
  state: DiaState
  now: number
  target?: string
  editToday: boolean
  running: boolean
  onReport: (id: string) => void
}) {
  const date = new Date(now)
  const current = state.plans.filter((plan) => plan.period === period(plan.level, date))
  const [active, select] = useState<Level>(() => current.find((plan) => plan.id === target)?.level ?? 'day')
  const [filter, setFilter] = useState<Level | ''>('')
  const [query, search] = useState('')
  const [status, setStatus] = useState('')
  const history = state.plans.filter((plan) => !current.includes(plan))
  const past = history.filter((plan) => (!filter || plan.level === filter) && (!status || plan.accepted === (status === 'accepted')) &&
    (!query.trim() || matches(query, plan.goals, plan.period, periodLabel(plan.level, plan.period), jobs[plan.level])))

  return (
    <div className="dd-plans">
      <div className="dd-plan-layout">
        <div className="dd-plan-horizons" role="group" aria-label="Planning periods">
          <div className="dd-plan-nav-title">Planning periods</div>
          {horizonOrder.map((level) => {
            const plan = current.find((candidate) => candidate.level === level)
            const Icon = horizons[level].icon
            return <button key={level} aria-pressed={active === level} onClick={() => select(level)}>
              <span className="dd-plan-icon"><Icon size={17} aria-hidden="true" /></span>
              <span><strong>{horizons[level].name}</strong><small>{periodLabel(level, period(level, date), true)}</small></span>
              {plan && <span className={'dd-plan-dot' + (plan.accepted ? ' is-accepted' : '')} role="img"
                aria-label={plan.accepted ? 'Accepted' : 'Draft'} title={plan.accepted ? 'Accepted' : 'Draft'} />}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          })}
        </div>
        {horizonOrder.map((level) => {
          const key = period(level, date)
          const plan = current.find((candidate) => candidate.level === level)
          const previous = history.filter((candidate) => candidate.level === level && candidate.period < key)
            .sort((a, b) => b.period.localeCompare(a.period))[0]
          const unfinished = previous ? planGoals(previous.goals).filter((goal) => !previous.completedGoals?.includes(goal)) : []
          return <PlanEditor key={level + key} level={level} periodKey={key} plan={plan} unfinished={unfinished}
            parent={state.plans.find((candidate) => candidate.id === plan?.parent)} hidden={active !== level}
            targeted={active === level && !!plan && target === plan.id} startEditing={editToday && level === 'day'}
            running={running} onReport={onReport} />
        })}
      </div>

      <section className="dd-past-plans" aria-labelledby="dd-past-plans-title">
        <div className="dd-past-heading"><History size={18} aria-hidden="true" />
          <h2 id="dd-past-plans-title">Past plans</h2>
          {!!history.length && <small>{past.length} {past.length === 1 ? 'plan' : 'plans'}</small>}
        </div>
        {history.length ? <>
          <div className="dd-toolbar">
            <SearchInput label="Search past plans" value={query} change={search} />
            <select aria-label="Past plan level" value={filter} onChange={(event) => setFilter(event.target.value as Level | '')}>
              <option value="">All periods</option>{horizonOrder.map((level) => <option value={level} key={level}>{jobs[level]}</option>)}
            </select>
            <select aria-label="Past plan status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">All statuses</option><option value="accepted">Accepted plans</option><option value="draft">Draft plans</option>
            </select>
          </div>
          {!past.length && <Empty title="No matching past plans" />}
          {past.map((plan) => <details key={plan.id} className="dd-past-plan" open={target === plan.id || undefined}>
            <summary><ChevronRight size={15} aria-hidden="true" /><strong>{jobs[plan.level]}</strong>
              <span className="dd-past-date">{periodLabel(plan.level, plan.period)}</span><PlanStatus plan={plan} /></summary>
            <PlanEditor historical plan={plan} periodKey={plan.period} level={plan.level}
              parent={state.plans.find((candidate) => candidate.id === plan.parent)} targeted={target === plan.id}
              running={running} onReport={onReport} />
          </details>)}
        </> : <p>Plans from earlier periods will appear here.</p>}
      </section>
    </div>
  )
}
