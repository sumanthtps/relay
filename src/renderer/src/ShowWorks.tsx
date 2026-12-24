import { useEffect, useState } from 'react'
import type { Session, Shown, ShowOffer } from '../../shared/types'
import { openFile } from './files'
import { I } from './icons'
import { api, getState, safe, set, useStore } from './store'
import './show-works.css'

const ABOUT = 'Thunder starts the app in a private copy, tries the change, and takes pictures from before and after. It uses a little of your plan.'
const VERDICT = { yes: ['check', 'It works'], no: ['warn', 'It does not work yet'], unclear: ['ask', 'Could not tell'] } as const

// Under a reply, or in a thread, that changed an app which opens in a browser.
export function ShowWorks({ session, id, fresh, version }: { session: Session; id: string; fresh: boolean; version?: unknown }) {
  const show = useStore((s) => s.shown[session.id]?.[id])
  const [offer, setOffer] = useState<ShowOffer | null>(null)
  const [asking, setAsking] = useState(false)
  const state = show?.state
  const over = !state || state === 'done' || state === 'failed'
  useEffect(() => {
    if (!fresh || !over) return
    let live = true
    void api.call('showOffer', session.id, id).then((o) => { if (live) setOffer(o) }).catch(() => undefined)
    return () => { live = false }
  }, [session.id, id, fresh, over, version])
  const go = (how?: { command: string; every: boolean }) => { setAsking(false); void safe(api.call('showWorks', session.id, id, how)) }
  if (asking && offer) return <Ask offer={offer} go={go} close={() => setAsking(false)} />
  if (!show) return offer ? <button type="button" className="show-offer" title={ABOUT} onClick={() => offer.known ? go() : setAsking(true)}><I n="eye" s={14} />Show me it works</button> : null
  if (!over) return <div className="show-card busy" role="status">
    <span className="dot pulse" style={{ background: 'var(--ac)' }} /><span>{state === 'waiting' ? 'Waiting for another app to finish' : show.note}</span>
    <button type="button" className="btn gh sm" onClick={() => void safe(api.call('stopShow', id))}>Stop</button>
  </div>
  return <Result session={session} id={id} show={show} offer={offer} again={() => offer?.known ? go() : setAsking(true)} change={() => setAsking(true)} />
}

function Ask({ offer, go, close }: { offer: ShowOffer; go: (how: { command: string; every: boolean }) => void; close: () => void }) {
  const [command, setCommand] = useState(offer.command)
  const [every, setEvery] = useState(offer.every)
  return <form className="show-card ask rise" aria-label="Show me it works" onSubmit={(e) => { e.preventDefault(); if (command.trim()) go({ command, every }) }}>
    <p>{ABOUT}</p>
    <label>Starts with<input className="inp mono" aria-label="Command that starts the app" value={command} autoFocus onChange={(e) => setCommand(e.target.value)} /></label>
    <label className="show-every"><input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} />Do this after every change in this folder</label>
    <div><button type="button" className="btn gh" onClick={close}>Cancel</button><button className="btn pr" disabled={!command.trim()}>Show me</button></div>
  </form>
}

function Result({ session, id, show, offer, again, change }: { session: Session; id: string; show: Shown; offer: ShowOffer | null; again: () => void; change: () => void }) {
  const [at, setAt] = useState(0)
  const [every, setEvery] = useState<boolean>()
  const shot = show.shots[Math.min(at, show.shots.length - 1)]
  const failed = show.state === 'failed'
  const [icon, title] = failed ? ['warn', 'Could not show it'] : VERDICT[show.works ?? 'unclear']
  const on = every ?? !!offer?.every
  const fix = () => {
    set((s) => ({ drafts: { ...s.drafts, [session.id]: `I tried it and it does not work yet. ${show.summary ?? ''}`.trim() }, ...(shot ? { attach: { sessionId: session.id, paths: [shot.after] } } : {}) }))
    requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }
  return <section className="show-card" aria-label="Before and after">
    <header className={failed ? 'no' : show.works ?? 'unclear'}><I n={icon} s={15} /><strong>{title}</strong>
      {show.shots.length > 1 && <span className="seg sm" role="group" aria-label="Pictures">{show.shots.map((s, i) => <button type="button" key={s.after} className={i === at ? 'on' : ''} aria-pressed={i === at} title={s.caption} onClick={() => setAt(i)}>{i + 1}</button>)}</span>}
    </header>
    <p>{failed ? show.note : show.summary}</p>
    {shot && <Wipe key={shot.after} shot={shot} note={show.note} />}
    <footer>
      {show.percent !== undefined && <small title={`Tried by ${show.model ?? 'a small model'}`}>{show.percent < 0.1 ? 'Under 0.1' : `About ${show.percent.toFixed(1)}`}% of your 5-hour limit</small>}
      <span />
      {offer && <label className="show-every" title="Uses a little of your plan each time"><input type="checkbox" checked={on} onChange={(e) => { setEvery(e.target.checked); void safe(api.call('setShowEvery', session.id, id, e.target.checked)) }} />After every change</label>}
      {offer && failed && <button type="button" className="btn gh sm" onClick={change}>Change command</button>}
      {offer && <button type="button" className="btn gh sm" onClick={again}>Try again</button>}
      {!failed && show.works === 'no' && !getState().plans[session.id]?.some((p) => p.id === id) && <button type="button" className="btn sm" onClick={fix}>Ask for a fix</button>}
    </footer>
  </section>
}

// Side by side, or one on top of the other with a line to drag between them.
function Wipe({ shot, note }: { shot: Shown['shots'][number]; note: string }) {
  const [after, setAfter] = useState<string>()
  const [before, setBefore] = useState<string>()
  const [x, setX] = useState(50)
  const [over, setOver] = useState(false)
  useEffect(() => {
    void api.call('thumbUrl', shot.after).then(setAfter).catch(() => undefined)
    if (shot.before) void api.call('thumbUrl', shot.before).then(setBefore).catch(() => undefined)
  }, [shot])
  const old = shot.before && <img className="was" src={before} alt={`Before: ${shot.caption}`} />
  return <figure className={shot.phone ? 'phone' : ''}>
    {shot.before && !over
      ? <div className="pair"><div>{old}<span className="tag">Before</span></div><div><img src={after} alt={`After: ${shot.caption}`} /><span className="tag">After</span></div></div>
      : <div className="wipe" style={{ '--x': `${x}%` } as React.CSSProperties}>
        <img src={after} alt={`After: ${shot.caption}`} />
        {old && <>{old}<i />
          <input type="range" min={0} max={100} value={x} aria-label="Show more of before or after" onChange={(e) => setX(Number(e.target.value))} />
          <span className="tag" style={{ opacity: x > 14 ? 1 : 0 }}>Before</span></>}
        <span className="tag right" style={{ opacity: x < 86 || !old ? 1 : 0 }}>After</span>
      </div>}
    <figcaption><span>{shot.caption}{shot.missing ? `${shot.caption ? '. ' : ''}Before: ${shot.missing}` : !shot.before && note ? `${shot.caption ? '. ' : ''}${note}` : ''}</span>
      {shot.before && <button type="button" className={`ib sm${over ? ' on' : ''}`} aria-pressed={over} title="Slide between them" aria-label="Slide between them" onClick={() => setOver(!over)}><I n="columns" s={13} /></button>}
      <button type="button" className="ib sm" title="Open the picture" aria-label="Open the picture" onClick={() => openFile(over && x > 50 && shot.before ? shot.before : shot.after)}><I n="external" s={13} /></button></figcaption>
  </figure>
}
