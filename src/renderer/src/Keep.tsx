import { useEffect, useRef, useState } from 'react'
import { getState, safe, set, toast, useStore, api } from './store'
import { I } from './icons'
import { usePopover } from './popover'
import { Modal } from './Modal'
import { localModelName } from '../../shared/localModels'
import type { ChatFill, ChatMessage, GoalDraft, RewindPreview, Session, Wait } from '../../shared/types'

export const until = (at: number) => new Date(at).toLocaleString([], new Date(at).toDateString() === new Date().toDateString() ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })

function Waiting({ id, w, many, session }: { id: string; w: Wait; many: boolean; session: Session }) {
  const engines = useStore((s) => s.engines)
  // Another model was picked meanwhile.
  const free = !w.planId && (!!localModelName(session.model) || !w.engines.includes(session.engine) && engines.some((e) => e.engine === session.engine && (e.state === 'available' || e.state === 'near_limit')))
  return <div className="keep" role="status" aria-label="Held until the limit resets">
    <I n="clock" s={15} />
    <span title={w.ask ? 'The provider gave no reset time. If the plan is still used up, sending could use credits.' : undefined}>{w.ask ? 'The limit may have reset' : <>Carries on {w.about ? 'at about' : 'at'} <b>{until(w.until)}</b></>}{many && w.text ? <small> · {w.text}</small> : null}</span>
    {(free || w.ask) && <button type="button" className="btn sm" onClick={() => void safe(api.call('goNow', id))}>Go now</button>}
    <button type="button" className="btn gh sm" onClick={() => void safe(api.call('cancelWait', id))}>Cancel</button>
  </div>
}

// Work held until a plan's limit resets. A thread shows its own; a chat shows the rest.
export function WaitCards({ session, planId }: { session: Session; planId?: string }) {
  const all = useStore((s) => s.waits)
  const list = Object.entries(all).filter(([, w]) => w.sessionId === session.id && (planId ? w.planId === planId : !w.planId))
  return <>{list.map(([id, w]) => <Waiting key={id} id={id} w={w} session={session} many={list.length > 1 || !!session.projectId && !planId} />)}</>
}

const CAPS = [10, 25, 50, 100]
const pct = (n: number) => n > 0 && n < 1 ? '<1' : String(Math.round(n))

export function GoalCard({ id }: { id: string }) {
  const g = useStore((s) => s.goals[id])
  const waiting = useStore((s) => !!s.waits[id])
  const running = useStore((s) => s.sessions.some((x) => x.id === id && x.status !== 'idle') || Object.values(s.plans).some((l) => l.some((p) => p.id === id && p.status === 'running')))
  if (!g) return null
  const change = (to: 'pause' | 'resume' | 'clear', more?: number) => void safe(api.call('changeGoal', id, to, more))
  const live = g.state === 'working' || g.state === 'checking'
  const state = waiting ? 'Waiting for the limit' : g.state === 'checking' ? 'Checking' : g.state === 'working' ? `Round ${g.rounds + 1}` : g.state === 'done' ? `Done in ${g.rounds} round${g.rounds === 1 ? '' : 's'}` : running ? 'Pauses after this reply' : 'Paused'
  return <section className={`keep goal ${g.state}`} aria-label="Finish line">
    <I n={g.state === 'done' ? 'check' : 'goal'} s={15} />
    <span className="goal-text"><b title={g.check ? `${g.text}\nCheck: ${g.check}` : g.text}>{g.text}</b><small role="status">{state}{g.state === 'paused' && g.why ? `. ${g.why}` : ''}</small></span>
    <span className="goal-cap" title={`About ${pct(g.used)}% of a 5-hour window used, of ${g.cap}%`}><i style={{ width: `${Math.min(100, g.used / g.cap * 100)}%` }} /></span>
    <small className="goal-num">{pct(g.used)} of {g.cap}%</small>
    {live && <button type="button" className="ib sm" title="Pause after this reply" aria-label="Pause" onClick={() => change('pause')}><I n="pause" s={14} /></button>}
    {g.state === 'paused' && (g.capped || g.used >= g.cap
      ? <button type="button" className="btn sm" onClick={() => change('resume', 25)}>Allow 25% more</button>
      : <button type="button" className="btn sm" onClick={() => change('resume')}>Continue</button>)}
    <button type="button" className="ib sm" title={g.state === 'done' ? 'Close' : 'Remove the finish line'} aria-label={g.state === 'done' ? 'Close' : 'Remove the finish line'} onClick={() => change('clear')}><I n="x" s={14} /></button>
  </section>
}

// Sets a finish line for the next message.
export function GoalButton({ value, onSet, right, ask }: { value: GoalDraft | null; onSet: (g: GoalDraft | null) => void; right?: boolean; ask?: number }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [check, setCheck] = useState('')
  const [cap, setCap] = useState(25)
  const ref = usePopover(open, setOpen)
  const show = () => {
    setText(value?.text ?? '')
    setCheck(value?.check ?? '')
    setCap(value?.cap ?? 25)
    setOpen(!open)
  }
  // Opened from the + menu, it needs no button of its own until a goal is set.
  const quiet = ask !== undefined && !value
  useEffect(() => { if (ask) show() }, [ask])
  const save = () => { if (!text.trim()) return; onSet({ text: text.trim(), check: check.trim() || undefined, cap }); setOpen(false) }
  return <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
    {!quiet && <button type="button" className={`ib${value ? ' goal-on' : ''}`} title={value ? `Works until: ${value.text}` : 'Work until it’s done'} aria-label="Work until it’s done" aria-haspopup="dialog" aria-expanded={open} onClick={show}><I n="goal" s={16} /></button>}
    {open && <form className="pop rise goal-pop" role="dialog" aria-label="Finish line" style={{ bottom: 36, [right ? 'right' : 'left']: 0 }} onSubmit={(e) => { e.preventDefault(); save() }}>
      <label>Done when<input className="inp" autoFocus value={text} maxLength={1000} placeholder="All tests pass" onChange={(e) => setText(e.target.value)} /></label>
      <label title="Runs on this Mac after each reply. It uses none of your plan.">Check with a command<input className="inp mono" value={check} maxLength={500} placeholder="npm test (optional)" spellCheck={false} onChange={(e) => setCheck(e.target.value)} /></label>
      <div className="goal-row" title="Share of a 5-hour window. It never uses credits.">
        <span>Spend up to</span>
        <span className="seg sm" role="group" aria-label="Spending cap">{CAPS.map((c) => <button key={c} type="button" className={cap === c ? 'on' : ''} aria-pressed={cap === c} onClick={() => setCap(c)}>{c}%</button>)}</span>
      </div>
      <div className="goal-row">
        {value ? <button type="button" className="btn gh sm" onClick={() => { onSet(null); setOpen(false) }}>Remove</button> : <span />}
        <button type="submit" className="btn pr sm" disabled={!text.trim()}>Set</button>
      </div>
    </form>}
  </span>
}

export function RewoundStrip({ session }: { session: Session }) {
  const r = useStore((s) => s.rewound[session.id])
  if (!r) return null
  const what = [r.files ? `${r.files} file${r.files === 1 ? '' : 's'}` : '', r.chat ? 'the chat' : ''].filter(Boolean).join(' and ')
  const undo = async () => {
    const done = await safe(api.call('undoRewind', session.id))
    if (!done) return
    if (r.chat && getState().drafts[session.id]?.startsWith(r.text)) set((s) => ({ drafts: { ...s.drafts, [session.id]: '' } }))
    toast(done.failed.length ? `Could not change ${done.failed.slice(0, 3).join(', ')}.` : 'Everything is back as it was.')
  }
  return <div className="keep" role="status">
    <I n="history" s={15} /><span>Rewound {what}</span>
    <button type="button" className="btn gh sm" onClick={() => void undo()}>Undo</button>
  </div>
}

const SIGN = { back: ['+', 'comes back'], changed: ['~', 'changes'], removed: ['−', 'is removed'] } as const

// Shows what would change before anything does.
export function RewindDialog({ m, session, close }: { m: ChatMessage; session: Session; close: () => void }) {
  const [p, setP] = useState<RewindPreview | null>(null)
  const [what, setWhat] = useState<'both' | 'files' | 'chat'>('both')
  const [off, setOff] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  const [going, setGoing] = useState(false)
  const first = useRef(true)
  const load = async () => {
    try {
      const next = await api.call('rewindPreview', session.id, m.id)
      setP(next)
      if (first.current && !next.files.length) setWhat('chat')
      first.current = false
    } catch (e) { setError((e as Error).message) }
  }
  useEffect(() => { void load() }, [])
  const files = p?.files ?? []
  const chosen = files.filter((f) => !off.has(f.path)).map((f) => f.path)
  const doFiles = what !== 'chat' && chosen.length > 0
  const go = async () => {
    setGoing(true)
    setError('')
    try {
      const r = await api.call('rewind', session.id, m.id, { files: doFiles ? chosen : null, chat: what !== 'files', now: p?.now ?? null })
      if (r.text) {
        const draft = getState().drafts[session.id]?.trim()
        set((s) => ({ drafts: { ...s.drafts, [session.id]: draft ? `${r.text}\n\n${draft}` : r.text } }))
        if (r.images.length + r.files.length) set({ attach: { sessionId: session.id, paths: [...r.images, ...r.files] } })
      }
      if (r.failed.length) toast(`Could not change ${r.failed.slice(0, 3).join(', ')}${r.failed.length > 3 ? ` and ${r.failed.length - 3} more` : ''}.`)
      close()
    } catch (e) {
      setError((e as Error).message)
      setGoing(false)
      void load()
    }
  }
  const secrets = 'Secrets such as .env files, and files Git ignores, are never copied, so they stay as they are.'
  return <Modal label="Rewind" close={close}>
    <div className="np-modal rewind rise">
      <header><h2>Rewind to before this message</h2><button type="button" className="ib" title="Close" aria-label="Close" onClick={close}><I n="x" s={16} /></button></header>
      <blockquote>{m.content.slice(0, 240)}</blockquote>
      <div className="seg" role="group" aria-label="What to put back">
        {(['both', 'files', 'chat'] as const).map((w) => <button key={w} type="button" className={what === w ? 'on' : ''} aria-pressed={what === w} disabled={w !== 'chat' && !files.length} title={w !== 'chat' && p && !files.length ? 'No files to put back' : undefined} onClick={() => setWhat(w)}>{w === 'both' ? 'Both' : w === 'files' ? 'Files' : 'Chat'}</button>)}
      </div>
      {!p && !error && <p role="status">Comparing files…</p>}
      {p && what !== 'files' && <p>{p.messages} message{p.messages === 1 ? '' : 's'} leave the chat. This one goes back in the message box.</p>}
      {p?.reason ? <p className="rewind-note"><I n="warn" s={14} />Files can’t be restored. {p.reason}</p>
        : p && !files.length ? <p>No files have changed since.</p>
          : what !== 'chat' && files.length > 0 && <>
            <ul className="rewind-files" aria-label="Files that will change">{files.slice(0, 300).map((f) => <li key={f.path}><label>
              <input type="checkbox" checked={!off.has(f.path)} onChange={() => setOff((o) => { const n = new Set(o); if (!n.delete(f.path)) n.add(f.path); return n })} />
              <b className={f.change} title={`This file ${SIGN[f.change][1]}`} aria-label={SIGN[f.change][1]}>{SIGN[f.change][0]}</b>
              <span title={f.path}>{f.path}</span>
              <small>{f.added > 0 && <i className="add">+{f.added}</i>}{f.removed > 0 && <i className="del">−{f.removed}</i>}</small>
            </label></li>)}</ul>
            {files.length > 300 && <p>and {files.length - 300} more</p>}
            <p>This includes any edits you made yourself since then.</p>
          </>}
      {p && what !== 'chat' && !p.reason && <details className="rewind-not" open={p.cannot.length > 0}>
        <summary>Can’t be restored</summary>
        <ul>
          {p.cannot.slice(0, 30).map((c) => <li key={c.path}><b>{c.path}</b> {c.why}</li>)}
          <li>{secrets}</li>
          {p.ran && <li>Commands and connectors ran after this message. Anything they changed elsewhere stays.</li>}
        </ul>
      </details>}
      {error && <p className="rewind-note" role="alert"><I n="warn" s={14} />{error}</p>}
      <footer><small>You can undo this until your next message.</small><button type="button" className="btn gh" onClick={close}>Cancel</button>{p && !going && !doFiles && what !== 'chat' && files.length > 0 && <span className="why-off">Pick a file, or choose Chat.</span>}<button type="button" className="btn pr" disabled={!p || going || !doFiles && what !== 'chat'} onClick={() => void go()}>Rewind</button></footer>
    </div>
  </Modal>
}

const short = (n: number) => n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)

// How much of what the model can hold this chat takes up, and a way to start it from a brief.
export function ChatFull({ session, busy }: { session: Session; busy: boolean }) {
  const fill = useStore((s) => s.messages[session.id]?.findLast((m) => m.role === 'assistant' && m.meta?.context && m.meta.engine === session.engine)?.meta?.context as ChatFill | undefined)
  const next = useStore((s) => !!s.handovers[session.id])
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState(false)
  const ref = usePopover(open, setOpen)
  if (!fill || next || working) return working ? <span className="fill-wait" role="status">Shortening…</span> : null
  const used = fill.window ? Math.min(100, fill.tokens / fill.window * 100) : null
  const level = used === null ? '' : used >= 90 ? 'bad' : used >= 70 ? 'warn' : ''
  const tip = used === null ? `${short(fill.tokens)} tokens in this chat` : `Chat ${Math.round(used)}% full`
  const shorten = async () => {
    setOpen(false)
    setWorking(true)
    try { await safe(api.call('shorten', session.id)) } finally { setWorking(false) }
  }
  return <span ref={ref as React.RefObject<HTMLSpanElement>} className="up-root">
    <button type="button" className="up-trigger fill" title={open ? undefined : tip} aria-label={tip} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><circle className={level} cx="10" cy="10" r="7.5" pathLength="100" strokeDasharray={`${Math.max(3, used ?? 0)} 100`} transform="rotate(-90 10 10)" /></svg>
      {level && <span className={level}>{Math.round(used!)}%</span>}
    </button>
    {open && <div className="pop up fill-pop" role="dialog" aria-label="How full this chat is" style={{ bottom: 36, right: 0 }}>
      <h3>{tip}</h3>
      {used !== null && <><span className="up-bar"><i className={level} style={{ width: `${used}%` }} /></span><small>{short(fill.tokens)} of {short(fill.window!)} tokens</small></>}
      <p>The model reads all of this again for every message. Shortening uses a little of your plan to write a brief, then carries on from that. Nothing here is deleted.</p>
      <button type="button" className="btn fill-go" disabled={busy} title={busy ? 'Wait for the reply to finish' : undefined} onClick={() => void shorten()}>Shorten chat</button>
    </div>}
  </span>
}
