import { useEffect, useState, type ReactNode } from 'react'
import { count, dollars, spendTip, allTokens, type SpendReport, type SpendRow } from '../../shared/prices'
import type { EngineStatus, LimitWindow } from '../../shared/types'
import { I, ProviderLogo } from './icons'
import { usePopover } from './popover'
import { api, getState, openRiver, openSession, set, useStore } from './store'

export const OPEN_PROJECT_USAGE = 'relay:project-usage'
const NAME = { claude: 'Claude', codex: 'Codex' } as const
const when = (ms: number) => new Date(ms).toLocaleString([], ms - Date.now() > 20 * 3600_000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' })
const old = (w: LimitWindow) => !!w.resetsAt && w.resetsAt <= Date.now()
const reset = (w: LimitWindow) => old(w) ? 'Reset since, no new reading' : w.resetGuessed || !w.resetsAt ? 'Reset time not known' : `Resets ${w.resetsAt - Date.now() > 20 * 3600_000 ? '' : 'at '}${when(w.resetsAt)}`
const pct = (w: LimitWindow) => `${w.exact ? '' : '≈'}${Math.round(w.usedPercent)}%`
export const share = (part: number, all: number) => all > 0 ? `${part > 0 && part / all < 0.01 ? '<1' : Math.round((part / all) * 100)}%` : ''

export function useSpend(projectId: string | null, sessionId: string): SpendReport | null {
  const [report, setReport] = useState<SpendReport | null>(null)
  useEffect(() => {
    let live = true
    const read = () => void api.call('spend', { projectId, sessionId }).then((r) => { if (live) setReport(r) }).catch(() => undefined)
    read()
    const timer = setInterval(read, 5000)
    return () => { live = false; clearInterval(timer) }
  }, [projectId, sessionId])
  return report
}

function Plan({ e }: { e: EngineStatus }) {
  return (
    <section className="up-plan" aria-label={`${NAME[e.engine]} limits`}>
      <h3><ProviderLogo engine={e.engine} size={14} />{NAME[e.engine]}{e.plan && <span>{e.plan}</span>}</h3>
      {!e.windows.length && <small>No reading yet</small>}
      {e.windows.map((w) => (
        <div key={w.label} title={w.exact ? `Reported by ${NAME[e.engine]}` : `Thunder’s estimate. ${NAME[e.engine]} has not reported this one.`}>
          <span>{w.label}</span>{old(w) ? <b>–</b> : <b>{pct(w)}</b>}
          <span className="up-bar"><i className={w.usedPercent >= 90 ? 'bad' : w.usedPercent >= 75 ? 'warn' : ''} style={{ width: old(w) ? 0 : `${Math.min(100, w.usedPercent)}%` }} /></span>
          <small>{reset(w)}{w.exact ? '' : ' · estimated'}</small>
        </div>
      ))}
    </section>
  )
}

export function Limits() {
  const engines = useStore((s) => s.engines).filter((e) => e.signedIn && e.engine in NAME)
  const close = engines.flatMap((e) => e.windows.filter((w) => w.usedPercent >= 75 && !old(w)).map((w) => ({ e, w }))).sort((a, b) => b.w.usedPercent - a.w.usedPercent)[0]
  return (
    <>
      {close && <p className="up-warn" role="status">{NAME[close.e.engine]} {close.w.label.toLowerCase()} limit {close.w.usedPercent >= 100 ? 'reached' : `almost reached: ${pct(close.w)} used`}. {reset(close.w)}</p>}
      <div className="up-plans">{engines.map((e) => <Plan key={e.engine} e={e} />)}</div>
    </>
  )
}

async function open(row: SpendRow) {
  const { river, currentSessionId } = getState()
  if (currentSessionId === row.sessionId) set({ openPlanId: row.planId })
  else if (river) { localStorage.setItem(`relay.last.${river}`, row.sessionId); await openRiver(river, row.planId) }
  else await openSession(row.sessionId, { planId: row.planId })
}

export function SpendList({ report, title, max = Infinity, after }: { report: SpendReport | null; title: string; max?: number; after?: () => void }) {
  if (!report) return null
  if (!allTokens(report.total.tokens)) return <p className="up-none">Nothing used in the last 7 days</p>
  return (
    <section className="up-list" aria-label={title}>
      <header><h3>{title}</h3><span title={spendTip(report.total)}>{dollars(report.total)} in 7 days</span></header>
      {report.rows.slice(0, max).map((r) => (
        <button type="button" key={r.id} title={spendTip(r)} disabled={r.id === 'deleted'} onClick={() => { void open(r); after?.() }}>
          <i className={r.running ? 'on' : ''} role="img" aria-label={r.running ? 'Running' : 'Not running'} />
          <span>{r.title}</span>
          <b>{dollars(r)}{report.total.usd > 0 && r.usd > 0 ? ` · ${share(r.usd, report.total.usd)}` : ''}</b>
        </button>
      ))}
      <small>At public API prices, not a bill</small>
    </section>
  )
}

// Wraps any small meter in a button that opens the usage of both plans and of this chat or project.
export function UsageMenu({ projectId, sessionId, label, className, children }: { projectId: string | null; sessionId: string; label: string; className?: string; children: ReactNode }) {
  const [shown, setShown] = useState(false)
  const ref = usePopover(shown, setShown)
  return (
    <span ref={ref} className="up-root nodrag">
      <button type="button" className={className ?? 'up-trigger'} title={shown ? undefined : label} aria-label={`Usage. ${label}`} aria-haspopup="dialog" aria-expanded={shown} onClick={() => setShown(!shown)}>{children}</button>
      {shown && <Body projectId={projectId} sessionId={sessionId} close={() => setShown(false)} />}
    </span>
  )
}

function Body({ projectId, sessionId, close }: { projectId: string | null; sessionId: string; close: () => void }) {
  const report = useSpend(projectId, sessionId)
  const inRiver = useStore((s) => !!projectId && s.river === projectId)
  return (
    <div className="pop up" data-tall style={{ bottom: 0, right: 0 }} role="dialog" aria-label="Usage">
      <Limits />
      <SpendList report={report} title={projectId ? 'Threads using the most' : 'This chat'} max={6} after={close} />
      <button type="button" className="up-all" onClick={() => { close(); if (inRiver) window.dispatchEvent(new Event(OPEN_PROJECT_USAGE)); else set({ page: 'usage' }) }}>
        <span>{inRiver ? 'See full project usage' : 'See all usage'}</span><I n="chevr" s={14} />
      </button>
    </div>
  )
}
