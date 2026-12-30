import { newsAt } from '../../shared/threadState'
import { markRead } from './river/read'
import { GoalButton, GoalCard, WaitCards } from './Keep'
import type { GoalDraft } from '../../shared/types'
import { PlanCard } from './PlanCard'
import { canSteer } from '../../shared/waves'
import { useEffect, useMemo, useRef, useState } from 'react'
import { I } from './icons'
import { Markdown } from './md'
import { usePopover } from './popover'
import { ThreadAsk } from './ThreadNeeds'
import { MergeBar, ThreadChanges } from './ThreadChanges'
import { hideBrief } from '../../shared/brief'
import { openBrowser } from './Browser'
import { ShowWorks } from './ShowWorks'
import { ActivityLine, ApprovalCard, ReplyModel, StepsRow, SwapLine } from './Chat'
import { answeredTip, type Answered } from '../../shared/answered'
import { EffortPicker, ModelPicker, PermPicker, engineColor } from './Composer'
import { api, laneKey, modelInfo, orderedThreads, safe, set, toast, useStore, useKept } from './store'
import { usePromptHistory } from './usePromptHistory'
import { stepKey } from '../../shared/types'
import { canRunLocalStep, localModelName } from '../../shared/localModels'
import type { ChatMessage, Plan, Session, Usage } from '../../shared/types'

export function threadColor(p: Plan): string {
  if (p.resolvedAt) return 'var(--tx3)'
  return p.status === 'done' ? 'var(--ok)' : p.status === 'running' ? 'var(--ac)' : ['draft', 'paused'].includes(p.status) ? 'var(--wn)' : p.status === 'cancelled' ? 'var(--tx3)' : 'var(--bd)'
}

type Item = { kind: 'user'; id: string; text: string; forwarded: boolean; at: number } | { kind: 'reply'; m: ChatMessage } | { kind: 'note'; id: string; text: string; moved: boolean }

function buildItems(plan: Plan, messages: ChatMessage[]): Item[] {
  const items: Item[] = []
  if (plan.request) items.push({ kind: 'user', id: `req-${plan.id}`, text: plan.request, forwarded: true, at: plan.createdAt })
  messages.forEach((m, i) => {
    const meta = (m.meta ?? {}) as Record<string, any>
    if (m.role === 'system' && meta.kind === 'routed' && meta.planId === plan.id) {
      const prev = [...messages.slice(0, i)].reverse().find((x) => x.role === 'user')
      if (prev) items.push({ kind: 'user', id: `fw-${prev.id}`, text: prev.content, forwarded: true, at: prev.createdAt })
    } else if (m.role === 'system' && meta.kind === 'checks' && meta.planId === plan.id) items.push({ kind: 'note', id: m.id, text: m.content, moved: !!meta.moved })
    else if (m.role === 'user' && meta.planId === plan.id) items.push({ kind: 'user', id: m.id, text: m.content, forwarded: false, at: m.createdAt })
    else if (m.role === 'assistant' && meta.planId === plan.id && meta.kind === 'final') items.push({ kind: 'reply', m })
  })
  return items
}

const REMIND = [
  { label: 'In 1 hour', ms: 3600e3 },
  { label: 'In 3 hours', ms: 3 * 3600e3 },
  { label: 'Tomorrow at 9 AM', at: () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime() } },
  { label: 'Next Monday at 9 AM', at: () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.getTime() } }
]

export function ThreadMenu({ plan, plans, onRename, inWindow }: { plan: Plan; plans: Plan[]; onRename: () => void; inWindow?: boolean }) {
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState<'share' | 'remind' | null>(null)
  const ref = usePopover(open, setOpen)
  const list = orderedThreads(plans)
  const idx = list.findIndex((p) => p.id === plan.id)
  const go = (d: number) => { const p = list[idx + d]; if (p) set({ openPlanId: p.id }) }
  const close = () => { setOpen(false); setSub(null) }
  const del = async () => {
    close()
    if (!confirm(`Delete “${plan.title}”? Its messages and logs are removed. This can't be undone.`)) return
    if (await safe(api.call('deleteThread', plan.id)) === null) return
    if (inWindow) window.close()
    else set({ openPlanId: null })
  }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" title="More" aria-label="Thread menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="dots" s={16} /></button>
      {open && (
        <div className="pop rise thread-menu" role="menu" style={{ top: 32, right: 0 }}>
          {!inWindow && <>
            <button type="button" role="menuitem" disabled={idx <= 0} onClick={() => { close(); go(-1) }}><I n="back" s={14} style={{ transform: 'rotate(90deg)' }} />Previous thread<kbd>⌥⌘↑</kbd></button>
            <button type="button" role="menuitem" disabled={idx < 0 || idx >= list.length - 1} onClick={() => { close(); go(1) }}><I n="back" s={14} style={{ transform: 'rotate(-90deg)' }} />Next thread<kbd>⌥⌘↓</kbd></button>
            <div className="pop-sep" />
            <button type="button" role="menuitem" onClick={() => { close(); void safe(api.call('openThreadWindow', plan.id)) }}><I n="pane" s={14} />Open in new window</button>
          </>}
          <button type="button" role="menuitem" aria-expanded={sub === 'share'} onClick={() => setSub(sub === 'share' ? null : 'share')}><I n="link" s={14} />Share<I n={sub === 'share' ? 'chev' : 'chevr'} s={13} style={{ marginLeft: 'auto' }} /></button>
          {sub === 'share' && <div className="pop-sub">
            <button type="button" role="menuitem" onClick={async () => { close(); const f = await safe(api.call('exportThread', plan.id)); if (f) toast('Thread exported as Markdown') }}><I n="doc" s={14} />Export as Markdown…</button>
            <button type="button" role="menuitem" onClick={async () => { close(); const l = await api.call('threadLink', plan.id); await api.call('copyText', l); toast('Link copied') }}><I n="copy" s={14} />Copy link<kbd>⌘L</kbd></button>
          </div>}
          {!inWindow && <button type="button" role="menuitem" onClick={() => { close(); openBrowser() }}><I n="browser" s={14} />Browser</button>}
          <div className="pop-sep" />
          <button type="button" role="menuitem" onClick={() => { close(); onRename() }}><I n="edit" s={14} />Rename</button>
          <button type="button" role="menuitem" onClick={() => { close(); void safe(api.call('updateThread', plan.id, { pinned: !plan.pinned })) }}><I n="pin" s={14} />{plan.pinned ? 'Unpin' : 'Pin'}</button>
          <button type="button" role="menuitem" aria-expanded={sub === 'remind'} onClick={() => setSub(sub === 'remind' ? null : 'remind')}><I n="bell" s={14} />{plan.remindAt ? `Reminder · ${new Date(plan.remindAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Add a reminder'}<I n={sub === 'remind' ? 'chev' : 'chevr'} s={13} style={{ marginLeft: 'auto' }} /></button>
          {sub === 'remind' && <div className="pop-sub">
            {REMIND.map((r) => <button key={r.label} type="button" role="menuitem" onClick={() => { close(); const at = 'ms' in r ? Date.now() + r.ms! : r.at!(); void safe(api.call('updateThread', plan.id, { remindAt: at })).then(() => toast(`Reminder set for ${new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`)) }}>{r.label}</button>)}
            {plan.remindAt && <button type="button" role="menuitem" onClick={() => { close(); void safe(api.call('updateThread', plan.id, { remindAt: null })) }}>Remove reminder</button>}
          </div>}
          <button type="button" role="menuitem" onClick={() => { close(); void safe(api.call('updateThread', plan.id, { resolved: !plan.resolvedAt })) }}><I n="check" s={14} />{plan.resolvedAt ? 'Reopen' : 'Resolve'}<kbd>⌥⌘↩</kbd></button>
          <div className="pop-sep" />
          <button type="button" role="menuitem" className="danger" onClick={() => void del()}><I n="trash" s={14} />Delete</button>
        </div>
      )}
    </span>
  )
}

export function ThreadView({ session, plan, inWindow, river }: { session: Session; plan: Plan; inWindow?: boolean; river?: boolean }) {
  const [changes, setChanges] = useState(false)
  const messages = useStore((s) => s.messages[session.id]) ?? []
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id && a.subtaskId?.startsWith(`${plan.id}/`))
  const news = newsAt(plan, approvals)
  useEffect(() => markRead(plan.id), [plan.id, news])
  const row = plan.rows[plan.rows.length - 1]
  const lane = useStore((s) => (row ? s.lanes[laneKey(session.id, stepKey(plan, row))] : undefined))
  const items = useMemo(() => buildItems(plan, messages), [plan, messages])
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(plan.title)
  const [draft, setDraft] = useKept(`thread:${plan.id}`, '')
  const { text, recalling, finishRecall, setText, navigateHistory } = usePromptHistory(
    draft,
    setDraft,
    () => items.flatMap((item) => item.kind === 'user' && item.text.trim() ? [item.text] : [])
  )
  const end = useRef<HTMLDivElement>(null)
  const running = plan.status === 'running'
  const busyReply = running && plan.rows.length === 1
  const canReply = canSteer(plan) || busyReply
  const showPlan = plan.rows.length > 1 || ['draft', 'failed', 'paused'].includes(plan.status)
  useEffect(() => { setTitle(plan.title) }, [plan.title])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [items.length, lane?.events.length, plan.id])
  const [goal, setGoal] = useState<GoalDraft | null>(null)
  const send = () => {
    const t = text.trim()
    if (!t && !goal || !canReply) return
    void safe(api.call('steerThread', plan.id, t || `Work on this until it is true: ${goal!.text}`, goal))
    setGoal(null)
    if (recalling) finishRecall()
    else setText('')
  }
  const model = row ? modelInfo(row.assignment.model) : undefined
  return (
    <div className="thread">
      <div className={`thread-head${inWindow ? ' drag' : ''}`}>
        {!inWindow && <button type="button" className="ib" title={river ? 'Back' : 'All threads'} aria-label={river ? 'Back to overview' : 'Back to threads'} onClick={() => set({ openPlanId: null })}><I n="back" s={16} /></button>}
        <span className={`dot${running ? ' pulse' : ''}`} style={{ background: threadColor(plan) }} title={plan.resolvedAt ? 'Resolved' : plan.status} />
        {renaming ? (
          <input className="thread-title-in nodrag" autoFocus value={title} aria-label="Thread name" onChange={(e) => setTitle(e.target.value)} onBlur={() => { setRenaming(false); if (title.trim() && title !== plan.title) void safe(api.call('updateThread', plan.id, { title })) }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setTitle(plan.title); setRenaming(false) } }} />
        ) : (
          <span className="thread-title" title={plan.title} onDoubleClick={() => setRenaming(true)}>{plan.pinned && <I n="pin" s={12} style={{ marginRight: 4, color: 'var(--tx3)' }} />}{plan.title}</span>
        )}
        <span className="nodrag"><ThreadMenu plan={plan} plans={plans} inWindow={inWindow} onRename={() => setRenaming(true)} /></span>
      </div>
      {changes ? <ThreadChanges plan={plan} close={() => setChanges(false)} /> : <div className="thread-body scroll" tabIndex={0} role="region" aria-label="Conversation">
        {items.map((it) => {
          if (it.kind === 'note') return <div key={it.id} className="thread-note"><I n={it.moved ? 'refresh' : 'undo'} s={12} />{it.text}</div>
          if (it.kind === 'user') return (
            <div key={it.id} className="thread-user">
              <div className="thread-bubble">{it.text}</div>
              {it.forwarded && <div className="thread-fw">Forwarded from project chat <I n="back" s={11} style={{ transform: 'rotate(180deg) scaleY(-1)' }} /></div>}
            </div>
          )
          const meta = it.m.meta
          const engine = String(meta?.engine ?? 'claude')
          return (
            <div key={it.m.id} className="thread-reply">
              <div className="thread-meta">
                <span className="dot" style={{ background: engineColor(engine), width: 6, height: 6 }} />
                {typeof meta?.model === 'string' && <ReplyModel model={meta.model} usage={meta.streaming ? undefined : meta.usage as Usage | undefined} tip={meta.streaming ? undefined : answeredTip(meta.answered as Answered | undefined, engine)} />}
                <span>{new Date(it.m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
              </div>
              {meta && !meta.streaming && <SwapLine meta={meta} />}
              {meta?.streaming ? <><StepsRow live answered={!!lane?.text} title="Working" events={(lane?.events ?? []).filter((e) => e.at >= it.m.createdAt)} /><ActivityLine events={lane?.events ?? []} engine={engine} /></> : <Markdown text={it.m.content} reply />}
            </div>
          )
        })}
        {showPlan && <PlanCard plan={plan} session={session} />}
        {!showPlan && running && plan.checks?.state !== 'running' && plan.cross?.state !== 'running' && !items.some((x) => x.kind === 'reply' && (x.m.meta as any)?.streaming) && (
          <div className="thread-reply">
            <div className="thread-meta"><span className="dot pulse" style={{ background: 'var(--ac)', width: 6, height: 6 }} />{model?.label ?? row?.assignment.model}<span>working</span></div>
            {lane && <StepsRow live answered={!!lane.text} title="Working" events={lane.events} />}
            {lane?.text && <Markdown text={hideBrief(lane.text)} reply />}
            <ActivityLine events={lane?.events ?? []} engine={row?.assignment.engine} />
          </div>
        )}
        {!showPlan && approvals.map((a) => <ApprovalCard key={a.id} a={a} />)}
        {!!plan.queued?.length && <div className="thread-fw"><I n="clock" s={12} />Sends when it finishes</div>}
        <div ref={end} />
      </div>}
      {!!plan.asks?.length && !running && <ThreadAsk plan={plan} />}
      <WaitCards session={session} planId={plan.id} />
      <GoalCard id={plan.id} />
      {!!plan.diff?.files.length && plan.status !== 'running' && <div className="thread-show"><ShowWorks session={session} id={plan.id} fresh version={plan.diff} /></div>}
      <MergeBar plan={plan} open={changes} toggle={() => setChanges(!changes)} />
      {(!showPlan || canReply) && !(river && changes) && <div className="thread-compose">
        <div className="card thread-box">
          {!river && <textarea rows={1} aria-label="Reply in thread" placeholder={busyReply ? 'Reply, sent when it finishes' : canReply ? 'Reply in thread' : running ? 'Working… reply when it finishes' : 'Approve the plan to start this thread'} disabled={!canReply} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
            if (navigateHistory(e)) return
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
          }} />}
          <div className="thread-ctl">
            {row && <span className="thread-model">
              <ModelPicker session={{ model: row.assignment.model, engine: row.assignment.engine }} includeLocal={!row.assignment.pinned && !row.assignment.modelPinned && !plan.imagePaths?.length && canRunLocalStep(row)} label="Thread model" onPick={(m) => void safe(api.call('setThreadModel', plan.id, { model: m.id }))} />
              {!localModelName(row.assignment.model) && <EffortPicker compact value={row.assignment.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort) => void safe(api.call('setThreadModel', plan.id, { effort }))} />}
              <PermPicker session={session} />
            </span>}
            {!river && row && plan.rows.length === 1 && !localModelName(row.assignment.model) && session.permMode !== 'plan' && <GoalButton value={goal} onSet={setGoal} right />}
            {river && !running ? null : running && !text.trim() && !goal ? (
              <button type="button" className="ib send" title="Stop" aria-label="Stop thread" onClick={() => void safe(api.call('stop', session.id, plan.id))}><I n="stop" s={13} /></button>
            ) : (
              <button type="button" className="ib send" aria-label="Send reply" disabled={!text.trim() && !goal || !canReply} onClick={send}><I n="send" s={15} /></button>
            )}
          </div>
        </div>
      </div>}
    </div>
  )
}
