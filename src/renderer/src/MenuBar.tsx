import { useEffect, useRef, useState } from 'react'
import { ApprovalCard } from './Chat'
import { I, ProviderLogo } from './icons'
import { focusLine, holdsSession } from '../../shared/focus'
import { endFocus } from './home/Focus'
import { useHeld, useNeeds, useNow } from './needs'
import { WorkDots } from './StepCard'
import { api, handleEvent, loadState, refreshReviewAsks, useStore } from './store'
import { clock } from '../../shared/dia-day'
import { leftOf, type BarDia, type BarPlace } from '../../shared/menuBar'
import type { WindowPace } from '../../shared/pace'
import { rows } from '../../shared/sidebar'
import { threadSteps } from '../../shared/steps'
import type { EngineStatus } from '../../shared/types'
import './menubar.css'

const NAME = { claude: 'Claude', codex: 'Codex' } as const
const DAY = 20 * 3600_000
const at = (t: number) => t - Date.now() > DAY ? new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : clock(t)
const go = (place: BarPlace) => void api.call('menuBarOpen', place)
// The rest is for the window with the chats in it.
const HEARD = new Set(['session', 'plan', 'approval', 'approval-resolved', 'status', 'settings', 'plan-deleted', 'project-meta', 'code-review', 'focus'])

function PlanLeft({ st, pace, now }: { st: EngineStatus; pace: WindowPace[]; now: number }) {
  const left = leftOf(st, now)
  return (
    <section className={`mb-plan ${st.engine}`} aria-label={`${NAME[st.engine]} limits`}>
      <h3><ProviderLogo engine={st.engine} size={14} />{NAME[st.engine]}</h3>
      {left === null ? <p>No reading yet</p> : st.windows.map((w) => {
        const over = !!w.resetsAt && w.resetsAt <= now, n = over ? 100 : Math.max(0, Math.round(100 - w.usedPercent))
        const out = pace.find((p) => p.engine === st.engine && p.label === w.label)?.out
        return <div key={w.label} className={n <= 10 ? 'low' : ''}>
          <span>{w.label}</span><b>{over ? 'Reset' : `${w.exact ? '' : '≈'}${n}% left`}</b>
          <i className="mb-level" aria-hidden="true"><i style={{ transform: `scaleX(${n / 100})` }} /></i>
          {!over && <small>{n > 0 && out ? `Runs out about ${at(out)}` : w.resetsAt && !w.resetGuessed ? `Back to full ${at(w.resetsAt)}` : 'Reset time not known'}</small>}
        </div>
      })}
    </section>
  )
}

export function MenuBarPanel() {
  const ready = useStore((s) => s.ready), engines = useStore((s) => s.engines), sessions = useStore((s) => s.sessions)
  const plans = useStore((s) => s.plans), waitingAsks = useStore((s) => s.approvals), focus = useStore((s) => s.focus), held = useHeld(), projects = useStore((s) => s.projects), zoom = useStore((s) => s.settings?.zoom ?? 100)
  const now = useNow(), others = useNeeds().filter((n) => !n.approvals.length)
  const approvals = focus ? waitingAsks.filter((a) => !holdsSession(focus, sessions.find((s) => s.id === a.sessionId))) : waitingAsks
  const [dia, setDia] = useState<BarDia | null>(null), [pace, setPace] = useState<WindowPace[]>([])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const load = () => { void loadState(undefined, false); refreshReviewAsks(); void api.call('menuBarState').then((s) => setDia(s.dia)) }
    const off = window.relay.on((event) => {
      if (event.type === 'menu-bar') setDia((event.data as { dia: BarDia | null }).dia)
      else if (event.type === 'ready') load()
      else if (HEARD.has(event.type)) handleEvent(event)
    })
    load()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') void api.call('menuBarHide') }
    addEventListener('keydown', key)
    return () => { off(); removeEventListener('keydown', key) }
  }, [])
  useEffect(() => { void api.call('limitPace').then(setPace, () => undefined) }, [engines, now])
  useEffect(() => {
    if (!ready) return
    // What it needs, not what it has: the window follows the contents. 48 is the space around them.
    const tell = () => { const z = zoom / 100; void api.call('menuBarSize', 372 * z, box.current!.getBoundingClientRect().height + 48 * z) }
    const seen = new ResizeObserver(tell)
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [ready, zoom])
  if (!ready) return null
  const working = rows({ projects, sessions, plans, approvals, now }).filter((r) => r.state === 'work')
  const signedIn = engines.filter((e) => e.signedIn && e.engine in NAME)
  const from = (id: string) => {
    const s = sessions.find((x) => x.id === id)
    return projects.find((p) => p.id === s?.projectId)?.name ?? s?.title ?? 'Thunder'
  }
  const planOf = (id: string, step: string | null) => plans[id]?.find((p) => step?.startsWith(`${p.id}/`) || p.rows.some((r) => r.id === step) && p.status === 'running')?.id
  return (
    <main className="mb" style={{ zoom: zoom / 100, '--z': zoom / 100 } as React.CSSProperties} aria-label="Thunder in the menu bar">
      <div className="mb-in"><div ref={box} className="mb-all">
        {dia && <div className="mb-dia" role="status"><i aria-hidden="true" /><span>{dia.text}</span><button type="button" className="btn" onClick={() => void api.call('menuBarStopDia')}>Stop</button></div>}
        {focus && <div className="mb-focus" role="status"><I n="focus" s={15} /><span>{focusLine(focus, held)}</span><button type="button" className="btn" onClick={() => void endFocus().then((o) => { if (o?.waiting) go({ to: 'app' }) })}>End</button></div>}
        {approvals.length > 0 && <section aria-label="Questions">
          <h2>{approvals.length === 1 ? 'A question for you' : `${approvals.length} questions for you`}</h2>
          {approvals.map((a) => <div key={a.id} className="mb-ask">
            <button type="button" className="mb-from" onClick={() => go({ to: 'chat', sessionId: a.sessionId, planId: planOf(a.sessionId, a.subtaskId) })}><span>{from(a.sessionId)}</span><I n="chevr" s={14} /></button>
            <ApprovalCard a={a} />
          </div>)}
        </section>}
        {working.length > 0 && <section aria-label="Running">
          <h2>Running</h2>
          {working.slice(0, 6).map((r) => {
            const steps = r.plan ? threadSteps(r.plan) : [], done = steps.filter((s) => s.status === 'done').length
            return <button type="button" key={r.key} className="mb-row" onClick={() => go({ to: 'chat', sessionId: r.session.id, planId: r.plan?.id })}>
              <WorkDots /><span>{r.title}<small>{[r.projectId && from(r.session.id), steps.find((s) => s.status === 'running')?.text].filter(Boolean).join(' · ')}</small></span>
              {steps.length > 1 && <b aria-label={`${done} of ${steps.length} steps done`}>{done}/{steps.length}</b>}
            </button>
          })}
          {working.length > 6 && <p>and {working.length - 6} more</p>}
        </section>}
        {others.length > 0 && <section aria-label="Ready for you">
          <h2>Ready for you</h2>
          {others.slice(0, 4).map((n) => <button type="button" key={n.key} className="mb-row" onClick={() => go(n.review ? { to: 'review', id: n.review.id } : { to: 'chat', sessionId: n.sessionId!, planId: n.plans[0]?.id })}>
            <I n="hand" s={15} /><span>{n.ask}<small>{n.from}</small></span>
          </button>)}
          {others.length > 4 && <p>and {others.length - 4} more</p>}
        </section>}
        {!focus && !approvals.length && !working.length && !others.length && <p className="mb-quiet">Nothing is running, and nothing needs you.</p>}
        {signedIn.length > 0 ? <div className="mb-plans">{signedIn.map((st) => <PlanLeft key={st.engine} st={st} pace={pace} now={now} />)}</div> : <p className="mb-quiet">Sign in to Claude or Codex to see your limits. <button type="button" className="btn sm" onClick={() => go({ to: 'settings' })}>Sign in</button></p>}
        <footer>
          <button type="button" className="btn" onClick={() => go({ to: 'new-chat' })}><I n="plus" s={14} />New chat</button>
          <button type="button" className="btn" onClick={() => { void api.call('menuBarHide').then(() => api.call('diaLightOpen')) }}><I n="brain" s={14} />Dia</button>
          <button type="button" className="btn" onClick={() => go({ to: 'app' })}>Open Thunder</button>
        </footer>
      </div></div>
    </main>
  )
}
