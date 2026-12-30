import { useEffect, useRef, useState } from 'react'
import { shareText, weekDates, type Week, type WeekThread, type WeekUse } from '../../../shared/week'
import { I, ProviderLogo } from '../icons'
import { api, openRiverThread, openSession } from '../store'

const NAME = { claude: 'Claude', codex: 'Codex' } as const
const FEW = 3
const go = (t: { projectId: string | null; sessionId: string; planId?: string | null }) => void (t.projectId && t.planId ? openRiverThread(t.projectId, t.sessionId, t.planId) : openSession(t.sessionId, { planId: t.planId }))
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function Threads({ name, list, tone }: { name: string; list: WeekThread[]; tone: string }) {
  const [all, setAll] = useState(false)
  if (!list.length) return null
  return <section className={tone} aria-label={name}>
    <h4>{name}<span>{list.length}</span></h4>
    {(all ? list : list.slice(0, FEW)).map((t) => <button key={t.id} type="button" className="week-row" onClick={() => go({ ...t, planId: t.id })}>
      <span><b title={t.title}>{t.title}</b>{t.why && <small title={t.why}>{t.why}</small>}</span><small>{t.from}</small>
    </button>)}
    {!all && list.length > FEW && <button type="button" className="btn gh week-more" onClick={() => setAll(true)}>{list.length - FEW} more</button>}
  </section>
}

function Use({ u, most }: { u: WeekUse; most: number }) {
  const inside = <><span><b title={u.title}>{u.title}</b><i aria-hidden="true"><i style={{ width: `${Math.max(2, u.share / most * 100)}%` }} /></i></span><small>{shareText(u.share)}</small></>
  return u.gone ? <div className="week-row">{inside}</div> : <button type="button" className="week-row" onClick={() => go(u)}>{inside}</button>
}

// Read from this Mac's own records. No model is asked, so opening it uses no limit.
export function LookBack({ weeks, setWeeks, close }: { weeks: number; setWeeks: (n: number) => void; close: () => void }) {
  const [week, setWeek] = useState<Week | null>(null)
  const [error, setError] = useState('')
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLElement>(null)
  useEffect(() => { box.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    let live = true
    setError('')
    void api.call('weekBack', weeks).then((w) => { if (live) setWeek(w) }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [weeks, tries])
  // An arrow with nowhere further to go turns off, and would take the keyboard with it.
  useEffect(() => {
    const at = document.activeElement
    if (at === document.body || at?.matches(':disabled')) box.current?.focus({ preventScroll: true })
  }, [weeks, week])
  const empty = week && !week.done.length && !week.failed.length && !week.plans.some((p) => p.top.length) && !week.chats
  return <section ref={box} tabIndex={-1} className="home-ask week" aria-label="Look back">
    <header>
      <div><h3>{weeks === 0 ? 'This week' : weeks === -1 ? 'Last week' : 'Look back'}</h3><small>{week ? weekDates(week.start) : ' '}</small></div>
      <button type="button" className="ib" title="The week before" aria-label="The week before" disabled={!week?.earlier} onClick={() => setWeeks(weeks - 1)}><I n="back" s={17} /></button>
      <button type="button" className="ib" title="The week after" aria-label="The week after" disabled={weeks >= 0} onClick={() => setWeeks(weeks + 1)}><I n="chevr" s={17} /></button>
      <button type="button" className="ib" title="Close" aria-label="Close" onClick={close}><I n="x" s={16} /></button>
    </header>
    <div className="week-in scroll" tabIndex={0} role="region" aria-label="The week" aria-busy={!week}>
      {error && <p role="alert">{error} <button type="button" className="btn" onClick={() => setTries(tries + 1)}>Try again</button></p>}
      {empty && <p>Nothing was done with Thunder this week.</p>}
      {week && !error && <div key={week.start} className="week-parts">
        <Threads name="Finished" list={week.done} tone="ok" />
        <Threads name="Did not finish" list={week.failed} tone="bad" />
        {week.chats > 0 && <p>{plural(week.chats, 'chat')} answered.</p>}
        {week.plans.map((p) => <section key={p.engine} aria-label={`${NAME[p.engine]} limit`}>
          <h4><ProviderLogo engine={p.engine} size={14} />{NAME[p.engine]}{p.peak !== null && <span>{p.exact ? '' : 'about '}{Math.round(p.peak)}% of the weekly limit at its highest</span>}</h4>
          {p.top.map((u) => <Use key={u.id} u={u} most={p.top[0]!.share} />)}
          {p.more > 0 && <p>and {p.more} smaller</p>}
        </section>)}
        {week.plans.some((p) => p.top.length) && <p className="week-note">Shares of what Thunder used, estimated from public prices.</p>}
      </div>}
    </div>
  </section>
}
