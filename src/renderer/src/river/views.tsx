import { useEffect, useState, type ReactNode } from 'react'
import { ApprovalCard } from '../Chat'
import { ContextTab } from '../ContextTab'
import { fileIcon, openFile } from '../files'
import { I, ProviderLogo } from '../icons'
import { Markdown } from '../md'
import { MergeBar, mergePlan, ThreadChanges } from '../ThreadChanges'
import { threadColor } from '../Thread'
import { api, approveDraft, modelInfo, safe, set, toast, useStore } from '../store'
import { hideBrief, relativeTo, type BriefEntry } from '../../../shared/brief'
import { canMerge, lastTouched, threadApprovals, threadState } from '../../../shared/threadState'
import type { ApprovalRequest, Plan, Session } from '../../../shared/types'
import { activeRow, words } from './model'

export type Hot = (ids: string[]) => void
export const openPlan = (id: string | null) => set({ openPlanId: id })

export function Head({ title, back, children }: { title: string; back: () => void; children?: ReactNode }) {
  return <header className="rv2-head"><button type="button" className="ib" title="Back" aria-label="Back to overview" onClick={back}><I n="back" s={16} /></button><h2>{title}</h2>{children}</header>
}

const Name = ({ p, hot }: { p: Plan; hot: Hot }) => (
  <button type="button" onClick={() => openPlan(p.id)} onPointerEnter={() => hot([p.id])} onPointerLeave={() => hot([])} onFocus={() => hot([p.id])} onBlur={() => hot([])}>{p.title}</button>
)
const names = (list: Plan[], hot: Hot) => list.slice(0, 3).map((p, i) => <span key={p.id}>{i ? i === Math.min(list.length, 3) - 1 && list.length <= 3 ? ' and ' : ', ' : ''}<Name p={p} hot={hot} /></span>).concat(list.length > 3 ? [<span key="more"> and {list.length - 3} more</span>] : [])

export const summaryOf = (p: Plan) => hideBrief(p.rows.at(-1)?.resultSummary ?? '').trim()

export function NeedCard({ plan, approvals, hot }: { plan: Plan; approvals: ApprovalRequest[]; hot: Hot }) {
  const asks = threadApprovals(plan, approvals)
  return (
    <section className="rv2-need" aria-label={plan.title} onPointerEnter={() => hot([plan.id])} onPointerLeave={() => hot([])}>
      <button type="button" className="rv2-need-name" onClick={() => openPlan(plan.id)}>{plan.title}<I n="chevr" s={14} /></button>
      {asks.map((a) => <ApprovalCard key={a.id} a={a} />)}
      {!asks.length && canMerge(plan) && <>
        {summaryOf(plan) && <div className="rv2-clip"><Markdown text={summaryOf(plan)} reply /></div>}
        <MergeBar plan={plan} toggle={() => openPlan(plan.id)} />
      </>}
      {!asks.length && plan.status === 'draft' && <div className="rv2-row">
        <button type="button" className="btn pr" onClick={() => plan.race ? openPlan(plan.id) : approveDraft(plan.id)}>{plan.race ? 'Race' : 'Start'}</button>
        {!plan.race && <button type="button" className="btn gh" onClick={() => openPlan(plan.id)}>{plan.rows.length > 1 ? `${plan.rows.length} steps` : 'Review'}</button>}
      </div>}
      {!asks.length && plan.status === 'paused' && <div className="rv2-row"><button type="button" className="btn pr" onClick={() => openPlan(plan.id)}>Check and go on</button></div>}
      {!asks.length && plan.status === 'failed' && !canMerge(plan) && <div className="rv2-row"><button type="button" className="btn" onClick={() => openPlan(plan.id)}>See what went wrong</button></div>}
    </section>
  )
}

export function HomeView({ plans, approvals, now, hot, onQuiet }: { plans: Plan[]; approvals: ApprovalRequest[]; now: number; hot: Hot; onQuiet: () => void }) {
  const open = plans.filter((p) => !p.resolvedAt)
  const by = (s: string) => open.filter((p) => threadState(p, approvals, now) === s).sort((a, b) => lastTouched(b) - lastTouched(a))
  // Two tries of one race read as one thread.
  const [work, need, ready, lined, quiet] = ['work', 'need', 'ready', 'lined', 'quiet'].map(by).map((list) => list.filter((p, i) => !p.race || list.findIndex((x) => x.race === p.race) === i))
  const made = plans.flatMap((p) => (p.diff?.files ?? []).filter((f) => f.status !== 'deleted' && /\.(md|pdf|docx|pptx|xlsx|csv|png|jpe?g|svg|gif|html)$/i.test(f.path)).map((f) => ({ p, path: f.path }))).slice(-5).reverse()
  const calm = !work.length && !need.length && !ready.length && !lined.length
  return (
    <div className="rv2-view scroll" tabIndex={0} role="region" aria-label="Overview">
      <p className="rv2-say" role="status">
        {work.length > 0 && <>{names(work, hot)} {work.length > 1 ? 'are' : 'is'} working. </>}
        {need.length > 0 && <>{names(need, hot)} {need.length > 1 ? 'need' : 'needs'} you. </>}
        {lined.length > 0 && <>{names(lined, hot)} {lined.length > 1 ? 'are' : 'is'} lined up. </>}
        {ready.length > 0 && <>{names(ready, hot)} {ready.length > 1 ? 'are' : 'is'} ready to look at. </>}
        {calm && (plans.length ? 'All quiet. Nothing needs you.' : 'Nothing started yet.')}
      </p>
      {need.filter((p, i) => !p.race || need.findIndex((x) => x.race === p.race) === i).slice(0, 3).map((p) => <NeedCard key={p.id} plan={p} approvals={approvals} hot={hot} />)}
      {quiet.length > 0 && <button type="button" className="rv2-li" onClick={onQuiet}><span className="river-dot quiet" /><span>{words(quiet.length)} quiet thread{quiet.length === 1 ? '' : 's'}</span><I n="chevr" s={14} /></button>}
      {made.length > 0 && <><h3>Made here</h3>{made.map(({ p, path }) => <button key={p.id + path} type="button" className="rv2-li" title={path} onPointerEnter={() => hot([p.id])} onPointerLeave={() => hot([])} onClick={() => p.mergedAt || !p.tree ? openFile(`${p.workspace}/${path}`) : openPlan(p.id)}>{fileIcon(path, false, 16)}<span>{path.split('/').pop()}</span><small>{p.title}</small></button>)}</>}
    </div>
  )
}

export function QuietView({ plans, back }: { plans: Plan[]; back: () => void }) {
  const resolve = async (list: Plan[]) => {
    for (const p of list) if (await safe(api.call('updateThread', p.id, { resolved: true })) === null) return
    toast(`${list.length} resolved`)
    back()
  }
  return (
    <div className="rv2-view scroll" tabIndex={0} role="region" aria-label="Quiet threads">
      <Head title="Quiet threads" back={back}>{plans.length > 1 && <button type="button" className="btn gh" title="They stay in the project and can be reopened" onClick={() => void resolve(plans)}>Resolve all</button>}</Head>
      {plans.map((p) => <div key={p.id} className="rv2-li"><span className="river-dot quiet" /><button type="button" onClick={() => openPlan(p.id)}>{p.title}</button><small>{new Date(lastTouched(p)).toLocaleDateString([], { day: 'numeric', month: 'short' })}</small>
        <button type="button" className="ib" title="Resolve" aria-label={`Resolve ${p.title}`} onClick={() => void safe(api.call('updateThread', p.id, { resolved: true }))}><I n="check" s={15} /></button></div>)}
      {!plans.length && <div className="empty">No quiet threads.</div>}
    </div>
  )
}

export function planLeft(engines: ReturnType<typeof useEngines>, engine: string): number | null {
  const windows = engines.find((e) => e.engine === engine && e.signedIn)?.windows ?? []
  return windows.length ? Math.max(0, Math.round(100 - Math.max(...windows.map((w) => w.usedPercent)))) : null
}
export const useEngines = () => useStore((s) => s.engines)

export function PlanView({ back }: { back: () => void }) {
  const engines = useEngines()
  const settings = useStore((s) => s.settings)
  return (
    <div className="rv2-view scroll" tabIndex={0} role="region" aria-label="Plan left">
      <Head title="Plan left" back={back} />
      {engines.filter((e) => e.signedIn && e.engine !== ('ollama' as string)).map((e) => (
        <section key={e.engine} className="rv2-plan">
          <h3><ProviderLogo engine={e.engine} size={15} />{e.engine === 'claude' ? 'Claude' : 'Codex'}</h3>
          {e.windows.length ? e.windows.map((w) => {
            const left = Math.max(0, Math.round(100 - w.usedPercent))
            return <div key={w.label}><span>{w.label}</span><b>{w.exact ? '' : '≈'}{left}%</b><span className="rv2-meter"><i style={{ width: `${left}%` }} /></span>{w.resetsAt && <small>Resets {new Date(w.resetsAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</small>}</div>
          }) : <small>Not reported yet</small>}
        </section>
      ))}
      <label className="sw" title="New threads start on the provider with at least 10% more left">
        <input type="checkbox" checked={settings?.balancePlans !== false} onChange={(e) => void safe(api.call('saveSettings', { balancePlans: e.target.checked }))} />
        <span className="tr"><span className="kn" /></span>Start new work on the fuller plan
      </label>
    </div>
  )
}

function BriefItem({ entry, title, projectId, hot }: { entry: BriefEntry; title: string; projectId: string; hot: Hot }) {
  const [text, setText] = useState<string | null>(null)
  const save = () => {
    if (text === null) return
    const rows = text.split('\n').map((x) => x.trim()).filter(Boolean)
    const open = rows.filter((x) => /^open:/i.test(x)).map((x) => x.replace(/^open:\s*/i, ''))
    void safe(api.call('editBrief', projectId, entry.planId, { decided: rows.filter((x) => !/^open:/i.test(x)), open })).then(() => setText(null))
  }
  return (
    <div className="rv2-brief" onPointerEnter={() => hot([entry.planId])} onPointerLeave={() => hot([])}>
      <header><button type="button" onClick={() => openPlan(entry.planId)}>{title}</button>
        <button type="button" className="ib" title="Edit" aria-label={`Edit brief of ${title}`} onClick={() => setText([...entry.decided, ...entry.open.map((x) => `Open: ${x}`)].join('\n'))}><I n="edit" s={14} /></button>
        <button type="button" className="ib" title="Remove from the brief" aria-label={`Remove ${title} from the brief`} onClick={() => void safe(api.call('editBrief', projectId, entry.planId, null))}><I n="x" s={14} /></button></header>
      {text !== null
        ? <textarea className="inp" autoFocus rows={3} aria-label={`Brief of ${title}`} value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setText(null) } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.stopPropagation(); save() } }} />
        : <>{entry.decided.map((x) => <p key={x}>{x}</p>)}{entry.open.map((x) => <p key={x} className="open">{x}</p>)}{!entry.decided.length && !entry.open.length && <p>{entry.files.length ? `Changed ${entry.files.slice(0, 3).map((f) => f.split('/').pop()).join(', ')}` : 'Finished'}</p>}</>}
    </div>
  )
}

export function SourceView({ session, plans, back, hot }: { session: Session; plans: Plan[]; back: () => void; hot: Hot }) {
  const projectId = session.projectId!
  const brief = useStore((s) => s.briefs[projectId])
  const reads = new Map<string, Set<string>>()
  for (const p of plans) for (const f of p.rows.flatMap((r) => r.evidence?.reads ?? [])) {
    const path = relativeTo(f, p.tree?.path) ?? relativeTo(f, p.workspace)
    if (path) reads.set(path, (reads.get(path) ?? new Set()).add(p.id))
  }
  const most = [...reads].sort((a, b) => b[1].size - a[1].size).slice(0, 6)
  return (
    <div className="rv2-view scroll" tabIndex={0} role="region" aria-label="What every thread knows">
      <Head title="What every thread knows" back={back} />
      {!!brief?.length && <><h3 title="Each thread leaves its decisions here. Claude and Codex both read them.">Brief</h3>{brief.map((e) => <BriefItem key={e.planId} entry={e} title={plans.find((p) => p.id === e.planId)?.title ?? e.title} projectId={projectId} hot={hot} />)}</>}
      {most.length > 0 && <><h3>Read by threads</h3>{most.map(([path, ids]) => <div key={path} className="rv2-li" tabIndex={0} title={path} onPointerEnter={() => hot([...ids])} onPointerLeave={() => hot([])} onFocus={() => hot([...ids])} onBlur={() => hot([])}>{fileIcon(path, false, 16)}<span>{path.split('/').pop()}</span><small>{ids.size}</small></div>)}</>}
      <ContextTab session={session} />
    </div>
  )
}

export function CrossView({ pair, back, hot, leave }: { pair: { a: Plan; b: Plan; files: string[] }; back: () => void; hot: Hot; leave: () => void }) {
  const order = async (first: Plan, second: Plan) => { if (await safe(api.call('mergeOrder', second.id, first.id))) { toast(`${first.title} merges first`); back() } }
  return (
    <div className="rv2-view scroll" tabIndex={0} role="region" aria-label="Two threads, one file">
      <Head title={pair.files.length > 1 ? `Two threads, ${pair.files.length} files` : 'Two threads, one file'} back={back} />
      <p className="rv2-say"><Name p={pair.a} hot={hot} /> and <Name p={pair.b} hot={hot} /> both changed {pair.files.length > 2 ? `${pair.files.length} files` : pair.files.map((f) => f.split('/').pop()).join(' and ')}.</p>
      <div className="rv2-row">
        {[[pair.a, pair.b], [pair.b, pair.a]].map(([x, y]) => <button key={x.id} type="button" className="btn" title={`${y.title} can be merged after ${x.title}`} onClick={() => void order(x, y)}>{x.title} first</button>)}
        <button type="button" className="btn gh" onClick={leave}>Leave them</button>
      </div>
    </div>
  )
}

export function RaceView({ tries, back, hot, solo }: { tries: Plan[]; back: () => void; hot: Hot; solo: (id: string) => void }) {
  const [changes, setChanges] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = tries.find((p) => p.id === changes)
  useEffect(() => { if (changes && !shown) setChanges(null) }, [changes, shown])
  const keep = async (win: Plan) => {
    setBusy(true)
    const conflicts = canMerge(win) ? await mergePlan(win) : []
    if (!conflicts.length) {
      for (const p of tries) if (p !== win) {
        if (p.status === 'running') await safe(api.call('stop', p.sessionId, p.id))
        await safe(api.call('updateThread', p.id, { resolved: true }))
      }
    } else toast(`The project changed too: ${conflicts.join(', ')}`)
    setBusy(false)
    solo(win.id)
  }
  if (shown) return <div className="rv2-fill"><Head title={modelInfo(activeRow(shown)?.assignment.model)?.label ?? 'Changes'} back={() => setChanges(null)} /><ThreadChanges plan={shown} close={() => setChanges(null)} /></div>
  return (
    <div className="rv2-view scroll" tabIndex={0} role="region" aria-label="Race">
      <Head title={tries[0].title} back={back}>{tries.some((p) => p.status === 'draft') && <button type="button" className="btn pr" onClick={() => { for (const p of tries) if (p.status === 'draft') approveDraft(p.id) }}>Start both</button>}</Head>
      <div className="rv2-duo">{tries.map((p) => {
        const row = activeRow(p)
        const done = p.status !== 'running' && p.status !== 'approved' && p.status !== 'draft'
        const secs = p.finishedAt && p.startedAt ? Math.max(1, Math.round((p.finishedAt - p.startedAt) / 1000)) : null
        return (
          <section key={p.id} aria-label={row?.assignment.engine === 'codex' ? 'Codex' : 'Claude'} onPointerEnter={() => hot([p.id])} onPointerLeave={() => hot([])}>
            <h3>{row && <ProviderLogo engine={row.assignment.engine} size={16} />}{modelInfo(row?.assignment.model)?.label ?? row?.assignment.model}<span className={`dot${done ? '' : ' pulse'}`} style={{ background: threadColor(p), marginLeft: 'auto' }} /></h3>
            <dl>
              {secs !== null && done && <div><dt>Time</dt><dd>{secs < 90 ? `${secs} s` : `${Math.round(secs / 60)} min`}</dd></div>}
              {p.diff && <div><dt>Files</dt><dd>{p.diff.files.length}</dd></div>}
              {p.diff && <div><dt>Lines</dt><dd>+{p.diff.added} -{p.diff.removed}</dd></div>}
            </dl>
            {done && p.status !== 'failed' ? <div className="rv2-clip"><Markdown text={summaryOf(p)} reply /></div> : <small>{done ? 'Did not finish' : p.status === 'draft' ? 'Not started' : 'Working'}</small>}
            <div className="rv2-row">
              <button type="button" className="btn pr" disabled={busy || !done || p.status === 'failed'} title={canMerge(p) ? 'Merges this one and resolves the other' : 'Resolves the other'} onClick={() => void keep(p)}>Keep this</button>
              {!!p.diff?.files.length && <button type="button" className="btn gh" onClick={() => setChanges(p.id)}>Changes</button>}
              <button type="button" className="btn gh" onClick={() => solo(p.id)}>Open</button>
            </div>
          </section>
        )
      })}</div>
    </div>
  )
}
