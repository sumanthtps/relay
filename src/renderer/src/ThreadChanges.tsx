import { useEffect, useState } from 'react'
import { FileDiffCard, useDiffOptions } from './DiffView'
import { I } from './icons'
import { api, safe, toast, useStore } from './store'
import { canMerge } from '../../shared/threadState'
import type { Plan, ThreadDiff } from '../../shared/types'
import './thread-changes.css'

export const mergePlan = async (plan: Plan): Promise<string[]> => {
  const result = await safe(api.call('mergeThread', plan.id))
  if (result && !result.conflicts.length) toast(`${plan.title} is merged`)
  return result?.conflicts ?? []
}

// Merge, look at the changes, or take the merge back. The same row is used wherever a thread is shown.
export function MergeBar({ plan, open, toggle }: { plan: Plan; open?: boolean; toggle: () => void }) {
  const first = useStore((s) => plan.mergeAfter ? Object.values(s.plans).flat().find((p) => p.id === plan.mergeAfter) : undefined)
  const [busy, setBusy] = useState(false)
  const [conflicts, setConflicts] = useState<string[]>([])
  useEffect(() => setConflicts([]), [plan.status, plan.diff])
  if (!plan.diff?.files.length || !canMerge(plan) && !plan.mergedAt) return null
  const run = async (task: () => Promise<unknown>) => { setBusy(true); await task(); setBusy(false) }
  const waits = first && !first.mergedAt && !first.resolvedAt
  const names = plan.diff.files.map((f) => f.path).join('\n')
  return (
    <div className="merge-bar" role="group" aria-label="Changes in this thread">
      {conflicts.length > 0 && <p role="alert"><I n="warn" s={14} />The project changed too: {conflicts.join(', ')}</p>}
      {plan.mergedAt
        ? <button type="button" className="btn" disabled={busy} onClick={() => void run(() => safe(api.call('undoMergeThread', plan.id)).then((r) => { if (r) toast('Merge undone') }))}><I n="undo" />Undo merge</button>
        : conflicts.length
          ? <button type="button" className="btn pr" disabled={busy} title="Brings the project's changes into this thread, which then settles them" onClick={() => void run(() => safe(api.call('catchUpThread', plan.id)).then((r) => { if (r) { setConflicts([]); toast(r.conflicts.length ? 'Settling the differences' : 'Up to date. Merge again.') } }))}>Settle it</button>
          : <button type="button" className="btn pr" disabled={busy || !!waits} title={waits ? `Goes after ${first.title}` : 'Puts these changes in your project folder. Nothing is committed.'} onClick={() => void run(async () => setConflicts(await mergePlan(plan)))}><I n="merge" />{busy ? 'Merging…' : 'Merge'}</button>}
      <button type="button" className="btn gh" aria-expanded={!!open} title={names} onClick={toggle}>{open ? 'Hide changes' : 'See changes'}<span className="merge-count"><i>+{plan.diff.added}</i><b>-{plan.diff.removed}</b></span></button>
      {waits && <span className="merge-note">After {first.title}</span>}
    </div>
  )
}

export function ThreadChanges({ plan, close }: { plan: Plan; close: () => void }) {
  const [diff, setDiff] = useState<ThreadDiff | null | 'gone'>(null)
  const [shut, setShut] = useState<Set<string>>(new Set())
  const [opts] = useDiffOptions()
  useEffect(() => {
    let current = true
    void safe(api.call('threadChanges', plan.id)).then((d) => { if (current) setDiff(d ?? 'gone') })
    return () => { current = false }
  }, [plan.id, plan.diff])
  return (
    <div className="thread-body scroll thread-changes" tabIndex={0} role="region" aria-label="Changes" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      {diff === 'gone' ? <div className="empty">These changes are no longer kept.</div> : diff?.files.map((f) =>
        <FileDiffCard key={f.path} path={f.path} diff={f.diff} review={null} comments={[]} opts={{ ...opts, mode: 'unified', wrap: true }} open={!shut.has(f.path)} added={f.added} removed={f.removed} status={f.status}
          toggle={() => setShut((s) => { const n = new Set(s); if (!n.delete(f.path)) n.add(f.path); return n })} />)}
    </div>
  )
}
