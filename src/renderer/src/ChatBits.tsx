import { SignInButton, authError } from './SignIn'
import { useEffect, useRef, useState } from 'react'
import { I, ProviderLogo } from './icons'
import { Markdown } from './md'
import { lightUp, phraseRange } from './phrase'
import { joinQuote, splitQuote, splitQuotes } from '../../shared/quotes'
import { api, getState, modelInfo, safe, set, toast, useStore } from './store'
import type { ApprovalRequest, ChatMessage, Session } from '../../shared/types'

const label = (id: unknown) => modelInfo(String(id))?.label ?? String(id ?? '')

// Messages waiting for the reply to finish.
export function QueueList({ session, busy }: { session: Session; busy: boolean }) {
  const list = useStore((s) => s.queues[session.id])
  if (!list?.length) return null
  const change = (id: string, to: 'remove' | 'first' | 'now') => void safe(api.call('changeQueue', session.id, id, to))
  return <ol className="queue" aria-label="Sends next">
    {list.map((m, i) => <li key={m.id}>
      <I n="to" s={14} />
      <span title={m.text}>{m.text}</span>
      {(m.images.length + m.files.length) > 0 && <small>{m.images.length + m.files.length} attached</small>}
      <button type="button" className="ib sm" title={busy ? 'Say it now' : 'Send'} aria-label={busy ? 'Say it now' : 'Send'} onClick={() => change(m.id, 'now')}><I n="send" s={14} /></button>
      {i > 0 && <button type="button" className="ib sm" title="Move to the front" aria-label="Move to the front" onClick={() => change(m.id, 'first')}><I n="up" s={14} /></button>}
      <button type="button" className="ib sm" title="Edit" aria-label="Edit" onClick={() => {
        const draft = getState().drafts[session.id] ?? ''
        change(m.id, 'remove')
        set((s) => ({ drafts: { ...s.drafts, [session.id]: draft.trim() ? `${m.text}\n\n${draft}` : m.text } }))
        if (m.images.length + m.files.length) set({ attach: { sessionId: session.id, paths: [...m.images, ...m.files] } })
      }}><I n="edit" s={14} /></button>
      <button type="button" className="ib sm" title="Remove" aria-label="Remove" onClick={() => change(m.id, 'remove')}><I n="x" s={14} /></button>
    </li>)}
  </ol>
}

// Goes to where the words were said, and lights them up for a moment.
function findQuote(text: string) {
  const want = text.replace(/\s+/g, ' ').trim().slice(0, 60).toLowerCase()
  const plain = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').toLowerCase()
  const hit = [...document.querySelectorAll('.chat-history .assistant-reply, .chat-history .msg')].find((e) => plain(e).includes(want))
  if (!hit) return
  const spot = [...hit.querySelectorAll('p,li,pre,td,h1,h2,h3,h4')].find((e) => plain(e).includes(want.slice(0, 40))) ?? hit
  spot.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  spot.classList.remove('quoted')
  void (spot as HTMLElement).offsetWidth
  spot.classList.add('quoted')
  setTimeout(() => spot.classList.remove('quoted'), 1800)
}

// The parts of the chat this message is about. With two or more, each can have its own question.
export function QuoteList({ session, onDone }: { session: Session; onDone: () => void }) {
  const quotes = useStore((s) => s.quote[session.id])
  const box = useRef<HTMLOListElement>(null)
  if (!quotes?.length) return null
  const put = (list: string[]) => set((s) => ({ quote: { ...s.quote, [session.id]: list } }))
  const many = quotes.length > 1
  return <ol className="quotes scroll" aria-label="Quotes" ref={box}>{quotes.map((q, i) => {
    const { text, ask } = splitQuote(q)
    return <li key={text} className="rise">
      {many ? <b aria-hidden="true">{i + 1}</b> : <I n="quote" s={13} />}
      <div><button type="button" title={text} onClick={() => findQuote(text)}>{text}</button>
        {many && <input aria-label={`Question about quote ${i + 1}`} placeholder="Ask about this" value={ask} onChange={(e) => put(quotes.map((x, j) => j === i ? joinQuote({ text, ask: e.target.value }) : x))} onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          const next = box.current?.querySelectorAll('input')[i + 1]
          if (next) next.focus()
          else onDone()
        }} />}</div>
      <button type="button" className="ib sm" title="Remove quote" aria-label="Remove quote" onClick={() => put(quotes.filter((_, j) => i !== j))}><I n="x" s={12} /></button>
    </li>
  })}</ol>
}

export function SentQuotes({ quote }: { quote: string }) {
  const list = splitQuotes(quote)
  return <ol className="quotes sent" aria-label="Quotes">{list.map((q, i) => <li key={i}>
    {list.length > 1 && <b aria-hidden="true">{i + 1}</b>}
    <div><button type="button" title={q.text} onClick={() => findQuote(q.text)}>{q.text}</button>{q.ask && <p>{q.ask}</p>}</div>
  </li>)}</ol>
}

// Questions running beside this chat.
export function Behind({ session }: { session: Session }) {
  const list = useStore((s) => s.behind[session.id])
  if (!list?.length) return null
  return <ul className="queue behind" aria-label="In the background">{list.map((b) => <li key={b.id}>
    <span className="dot pulse" style={{ background: 'var(--ac)' }} />
    <span title={b.text}>{b.text}</span><small>In the background</small>
    <button type="button" className="ib sm" title="Open" aria-label="Open it beside the chat" onClick={() => set((s) => ({ sideChat: { ...s.sideChat, [session.id]: b.id }, pane: 'panel' }))}><I n="pane" s={14} /></button>
    <button type="button" className="ib sm" title="Stop" aria-label="Stop the background question" onClick={() => void safe(api.call('stop', b.id))}><I n="x" s={14} /></button>
  </li>)}</ul>
}

// Words spoken on this Mac go in the message box, to read before sending.
export function Speak({ onText }: { onText: (text: string) => void }) {
  const [state, setState] = useState<'off' | 'starting' | 'on'>('off')
  const token = useRef('')
  const put = useRef(onText)
  put.current = onText
  useEffect(() => {
    const off = api.on(({ type, data }) => {
      if (!token.current || data?.token !== token.current) return
      if (type === 'dia-voice-ready') setState('on')
      if (type === 'dia-voice-result') {
        token.current = ''
        setState('off')
        if (data.error) toast(data.error)
        else if (data.text) put.current(data.text)
      }
    })
    return () => { off(); if (token.current) void api.call('diaStopVoice', token.current, false).catch(() => undefined) }
  }, [])
  const on = state !== 'off'
  return <button type="button" className={`ib speak ${on ? 'on' : ''} ${state}`} title={state === 'on' ? 'Listening. Press to finish' : state === 'starting' ? 'Starting the microphone' : 'Speak'} aria-label={on ? 'Stop listening' : 'Speak'} aria-pressed={on} onClick={() => {
    if (token.current) return void api.call('diaStopVoice', token.current, true)
    token.current = crypto.randomUUID()
    setState('starting')
    api.call('diaListen', 'voice', '0', token.current).catch((e: Error) => { token.current = ''; setState('off'); toast(e.message) })
  }}><I n="mic" s={16} /></button>
}

// What the next model is told about the chat so far.
export function HandoverCard({ session }: { session: Session }) {
  const h = useStore((s) => s.handovers[session.id])
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  if (!h) return null
  const text = draft ?? h.brief
  const save = () => {
    if (draft !== null && draft !== h.brief) void safe(api.call('setHandover', session.id, { brief: draft }))
    setDraft(null)
  }
  return <section className="handover rise" aria-label={h.short ? 'Brief for the next message' : 'Brief for the new model'}>
    <div>
      <I n="note" s={15} />
      <button type="button" className="handover-open" aria-expanded={open} onClick={() => setOpen(!open)}>{label(session.model)} gets {h.whole ? 'the whole chat' : h.short ? 'this brief next' : 'a short brief'}<I n="chev" s={12} style={{ transform: open ? 'none' : 'rotate(-90deg)' }} /></button>
      <span className="seg sm" role="group" aria-label="What to hand over">
        <button type="button" className={h.whole ? '' : 'on'} aria-pressed={!h.whole} title={`Cheaper. ${h.short ? 'It' : 'The new model'} can still look up the rest.`} onClick={() => void safe(api.call('setHandover', session.id, { whole: false }))}>Brief</button>
        <button type="button" className={h.whole ? 'on' : ''} aria-pressed={h.whole} title={`About ${h.words.toLocaleString()} words`} onClick={() => void safe(api.call('setHandover', session.id, { whole: true }))}>Whole chat</button>
      </span>
      {h.short && <button type="button" className="btn gh sm" title="Go back to the full chat" onClick={() => void safe(api.call('undoShorten', session.id))}>Undo</button>}
    </div>
    {open && !h.whole && <textarea className="inp" aria-label="Brief" value={text} rows={Math.min(9, Math.max(4, text.split('\n').length + 1))} onChange={(e) => setDraft(e.target.value)} onBlur={save} />}
    {open && h.whole && <p>{h.words.toLocaleString()} words go with your next message, once.</p>}
  </section>
}

export function EditBox({ m, session, onClose }: { m: ChatMessage; session: Session; onClose: () => void }) {
  const [text, setText] = useState(m.content)
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { ta.current?.focus(); ta.current?.setSelectionRange(m.content.length, m.content.length) }, [])
  const send = () => {
    if (!text.trim()) return
    onClose()
    void safe(api.call('editMessage', session.id, m.id, text.trim()))
  }
  return <div className="edit-box">
    <textarea ref={ta} aria-label="Edit message" value={text} rows={Math.min(8, text.split('\n').length + 1)} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
    }} />
    <div>
      <button type="button" className="btn gh" onClick={onClose}>Cancel</button>
      <button type="button" className="btn pr" disabled={!text.trim()} title="The old wording and its replies stay as a version. Files already changed stay as they are." onClick={send}>Send again</button>
    </div>
  </div>
}

export function VersionNav({ m, session }: { m: ChatMessage; session: Session }) {
  const v = m.meta?.version as { n: number; count: number } | undefined
  if (!v || v.count < 2) return null
  const go = (n: number) => void safe(api.call('showVersion', session.id, m.id, n))
  const off = session.status !== 'idle'
  return <div className="versions" role="group" aria-label="Versions of this message" title={off ? 'Change version when the reply is done' : undefined}>
    <button type="button" className="ib sm" title="Earlier version" aria-label="Earlier version" disabled={off || v.n === 0} onClick={() => go(v.n - 1)}><I n="back" s={14} /></button>
    <span>{v.n + 1} of {v.count}</span>
    <button type="button" className="ib sm" title="Later version" aria-label="Later version" disabled={off || v.n === v.count - 1} onClick={() => go(v.n + 1)}><I n="chevr" s={14} /></button>
  </div>
}

const VERDICT: Record<string, string> = { agree: 'agrees', partly: 'partly agrees', differ: 'disagrees' }

// The words a point is about come first, in quote marks.
const about = (point: string) => /^\s*[“"]([^”"]{3,200})[”"]/.exec(point)?.[1]

export function SecondOpinion({ m, session }: { m: ChatMessage; session: Session }) {
  const s = m.meta?.second as { engine: 'claude' | 'codex'; model: string; state: string; verdict?: string; summary?: string; differences?: string[]; error?: string } | undefined
  const [open, setOpen] = useState(true)
  const box = useRef<HTMLElement>(null)
  const last = useStore((st) => st.messages[session.id]?.at(-1)?.id === m.id)
  const differs = s?.state === 'done' && s.verdict !== 'agree'
  const points = differs ? s.differences ?? [] : []
  useEffect(() => {
    const words = open ? points.flatMap((d) => about(d) ?? []) : []
    const text = box.current?.closest('.assistant-reply')?.querySelector('.md')
    lightUp('second-words', m.id, text ? words.flatMap((w) => phraseRange(text, w) ?? []) : [])
    return () => lightUp('second-words', m.id, [])
  }, [open, m.content, points.join('\n')])
  if (!s) return null
  const name = s.engine === 'claude' ? 'Claude' : 'Codex'
  const correct = async () => {
    const sent = await safe(api.call('send', session.id, `Correct your last answer. ${name} checked it and said: ${s.summary}${points.length ? `\n\n${points.map((d) => `- ${d}`).join('\n')}` : ''}\n\nCheck each point first, and keep what was right.`, []).then(() => true))
    if (sent) setOpen(false)
  }
  return <aside ref={box} className={`second rise ${s.verdict ?? s.state}`} aria-label={`Second opinion from ${name}`}>
    <button type="button" className="second-head" disabled={s.state !== 'done'} aria-expanded={s.state === 'done' ? open : undefined} title={label(s.model)} onClick={() => setOpen(!open)}>
      <ProviderLogo engine={s.engine} size={16} />
      <strong>{s.state === 'working' ? `${name} is checking` : s.state === 'failed' ? `${name} could not check this` : `${name} ${VERDICT[s.verdict ?? 'partly']}`}</strong>
      {s.state === 'working' && <span className="dots"><i /><i /><i /></span>}
      {s.state === 'done' && <I n="chev" s={12} style={{ transform: open ? 'none' : 'rotate(-90deg)' }} />}
    </button>
    {s.state === 'failed' && <><p>{s.error}</p><div className="second-acts">{authError(s.error) && <SignInButton engine={s.engine} />}<button type="button" className="btn sm" onClick={() => void safe(api.call('secondOpinion', session.id, m.id))}>Try again</button></div></>}
    {s.state === 'done' && open && <>
      <p>{s.summary}</p>
      {!!s.differences?.length && <ul>{s.differences.map((d, i) => <li key={i}>{d}</li>)}</ul>}
      {differs && last && session.status === 'idle' && <div className="second-acts"><button type="button" className="btn pr sm" onClick={() => void correct()}>Correct it</button><button type="button" className="btn sm" onClick={() => setOpen(false)}>Leave it</button></div>}
    </>}
  </aside>
}

export function SideNote({ m }: { m: ChatMessage }) {
  const [open, setOpen] = useState(false)
  return <aside className="side-note rise" aria-label="From a side chat">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><I n="merge" s={15} /><strong>From the side chat</strong><span>{open ? '' : m.content.replace(/[#*`>]/g, '').slice(0, 140)}</span><I n="chev" s={12} style={{ transform: open ? 'none' : 'rotate(-90deg)' }} /></button>
    {open && <Markdown text={m.content} />}
  </aside>
}

export function Countdown({ a }: { a: ApprovalRequest }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!a.autoAt) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [a.autoAt])
  if (!a.autoAt) return null
  const left = Math.max(0, a.autoAt - now)
  return <div className="countdown" title="This chat runs in Auto, so Thunder says yes if you don't answer.">
    <span role="timer" aria-live="off">Goes ahead in {Math.ceil(left / 1000)}s</span>
    <i style={{ transform: `scaleX(${left / Math.max(1, a.autoAt - a.createdAt)})` }} />
  </div>
}

// The chat as a list of its questions.
export function Folded({ messages, onOpen }: { messages: ChatMessage[]; onOpen: (id: string) => void }) {
  const turns = messages.flatMap((m, i) => m.role === 'user' && m.content.trim() ? [{ m, answer: messages.slice(i + 1).find((x) => x.role === 'assistant' && x.content.trim() || x.role === 'user') }] : [])
  return <ol className="folded" aria-label="Questions in this chat">
    {turns.map(({ m, answer }) => <li key={m.id}><button type="button" onClick={() => onOpen(m.id)}>
      <strong>{m.content.replace(/\s+/g, ' ').slice(0, 160)}</strong>
      {answer?.role === 'assistant' && <span>{answer.content.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 180)}</span>}
    </button></li>)}
  </ol>
}
