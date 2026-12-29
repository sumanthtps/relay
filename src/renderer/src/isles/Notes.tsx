import { useEffect, useRef, useState, type ReactNode } from 'react'
import { I } from '../icons'
import { addFoundProject, api, openSession, safe, toast, useKept } from '../store'
import type { PrThread, ReviewAsk, ReviewComment } from '../../../core/codereview'
import { isManualFinding } from '../../../shared/reviewNotes'
import { useRoom } from './ctx'
import { Saved } from './Extras'
import { level } from './model'

export const Dot = ({ tone, local }: { tone?: number | 'ok' | 'no'; local?: boolean }) => <span className={`isle-dot${tone ? ` t${tone}` : ''}${local ? ' local' : ''}`} aria-hidden="true" />
export const Tool = ({ icon, label, on, onClick, disabled }: { icon: string; label: string; on?: boolean; onClick: () => void; disabled?: boolean }) =>
  <button type="button" className={`ib${on ? ' on' : ''}`} title={label} aria-label={label.replace(/ \([A-Z]\)$/, '')} aria-pressed={on} disabled={disabled} onClick={onClick}><I n={icon} s={16} /></button>

export function Words({ text }: { text: string }) {
  return <>{text.split(/(`[^`\n]+`)/).map((part, i) => part.length > 2 && part[0] === '`' && part.at(-1) === '`' ? <code key={i}>{part.slice(1, -1)}</code> : part)}</>
}

export const openLink = (url: string) => void safe(api.call('openExternal', url))
export async function takeBack(key: string) { if (!await safe(api.call('crUndo', key))) toast('It is already on GitHub') }

// The bar empties while a comment can still be taken back.
export function Countdown({ until, undo, children }: { until: number; undo: () => void; children: ReactNode }) {
  const total = useRef(Math.max(300, until - Date.now()))
  return <><div className="isle-count"><i style={{ animationDuration: `${total.current}ms` }} /></div><div className="isle-row"><span>{children}</span><button type="button" className="btn sm" onClick={undo}>Undo</button></div></>
}

// Starts a fix, and when the code is not on this Mac asks where to get it before carrying on.
function useFix(review: string, id: string, said?: { file: string; line: number | null; text: string }) {
  const [missing, setMissing] = useState('')
  const [busy, setBusy] = useState<'' | 'find' | 'copy' | 'folder'>('')
  const start = async (where?: 'copy' | 'folder') => {
    if (busy) return
    setBusy(where ?? 'find')
    const got = await safe(api.call('crFix', review, id, said, where))
    setBusy('')
    if (!got) return
    if ('missing' in got) return setMissing(got.missing)
    setMissing('')
    if (got.added) addFoundProject(got.project)
    toast(got.added ? `${got.project.name} is now a project. A chat there is fixing it. Nothing is pushed.` : 'A chat is fixing it. Nothing is pushed.')
    void openSession(got.sessionId)
  }
  const ask = missing && <div className="isle-ask" role="group" aria-label="Where is the code?"><p role="status">{busy === 'copy' ? `Copying ${missing} from GitHub. The fix starts when it is here.` : `Thunder could not find ${missing} on this Mac. The fix needs its code.`}</p>
    <div className="isle-row"><button type="button" className="btn pr sm" autoFocus title="Goes in Documents, Thunder, Projects" disabled={!!busy} onClick={() => void start('copy')}>{busy === 'copy' ? 'Copying' : 'Copy it and fix'}</button><button type="button" className="btn sm" disabled={!!busy} onClick={() => void start('folder')}>Choose its folder</button>{busy !== 'copy' && <button type="button" className="btn sm" onClick={() => setMissing('')}>Cancel</button>}</div></div>
  return { start, busy: !!busy, ask }
}

const cardProps = (at: number, cls = '') => ({ className: `isle-note ${cls}`, 'data-top': at })

export function FindingNote({ c, at, current, pick }: { c: ReviewComment; at: number; current: boolean; pick: () => void }) {
  const room = useRoom(), isle = room.isle!, r = isle.review!
  const [change, setChange] = useKept<{ title: string; detail: string } | null>(`note:${r.id}:${c.id}`, null)
  const { title, detail } = change ?? c, edit = !!change
  const setTitle = (title: string) => setChange({ title, detail }), setDetail = (detail: string) => setChange({ title, detail })
  const setEdit = (on: boolean) => setChange(on ? { title: c.title, detail: c.detail } : null)
  const [why, setWhy] = useState(false)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const own = isManualFinding(c), id = c.id, key = `${r.id}:${id}`
  const thread = room.threads.find((t) => t.comments.some((x) => x.id === c.githubId))
  const send = () => void safe(api.call('crSend', r.id, id)).then((url) => { if (url) toast('On GitHub') })
  const prove = async (yes = false) => { setSure(false); if ((await safe(api.call('crProve', r.id, id, yes)))?.ask) setSure(true) }
  const drop = async (note?: string) => {
    setWhy(false)
    if (!await safe(api.call('crDisposition', r.id, id, 'false-positive'))) return
    if (!note || !isle.repo.includes('/')) return
    const before = new Set((room.cfg.apps[isle.repo]?.notes ?? []).map((x) => x.id))
    const next = await safe(api.call('crAddNote', isle.repo, `${note}: ${c.title}`))
    if (!next) return
    room.putCfg(next)
    const added = next.apps[isle.repo]?.notes.find((x) => !before.has(x.id))
    toast('Noted for the next reviews', added ? () => void safe(api.call('crForgetNote', isle.repo, added.id)).then(room.putCfg) : undefined)
  }
  const fix = useFix(r.id, id)
  const fixIt = async () => {
    if (!r.local?.sessionId) return fix.start()
    setBusy(true)
    const sent = await safe(api.call('send', r.local.sessionId, `Fix this review finding in ${c.file}${c.line ? `:${c.line}` : ''}.\n\n${c.title}\n${c.detail}${c.suggestion ? `\n\nSuggested fix: ${c.suggestion}` : ''}\n\nKeep the change small, then run the relevant tests.`))
    setBusy(false)
    if (sent !== null) { toast('A chat is fixing it. Nothing is pushed.'); void openSession(r.local.sessionId) }
  }
  useEffect(() => { if (!current) setWhy(false) }, [current])
  useEffect(() => {
    if (!current) return
    const act = (e: Event) => { const k = (e as CustomEvent<string>).detail; if (k === 'p' && !c.proof && !r.local) void prove(); if (k === 'x' && !own) setWhy(true); if (k === 'f' && c.fix) room.showFix(id) }
    window.addEventListener('isle-key', act)
    return () => window.removeEventListener('isle-key', act)
  })

  if (c.published || c.resolved) return <PostedNote c={c} at={at} thread={thread} current={current} pick={pick} />
  if (c.disposition === 'false-positive') return <div {...cardProps(at, 'min')} data-note={id}><span title={c.title}>Dropped. {c.title}</span><button type="button" className="btn gh sm" onClick={() => void safe(api.call('crDisposition', r.id, id, null))}>Undo</button></div>
  if (c.sending && c.sending > Date.now() - 60_000) return <div {...cardProps(at)} data-note={id}><h5><Dot tone={level(c)} />{c.title}</h5>{c.sending > Date.now() ? <Countdown until={c.sending} undo={() => void takeBack(key)}>Sending as you</Countdown> : <p>Sending as you</p>}</div>
  if (edit) return <form {...cardProps(at, 'cur')} data-note={id} onSubmit={(e) => { e.preventDefault(); void safe(api.call('crUpdateComment', r.id, id, own ? { detail, title: detail.trim().split('\n', 1)[0]!.slice(0, 100) } : { title: title.trim() || c.title, detail })).then(() => setEdit(false)) }}>
    {!own && <textarea rows={2} aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />}<textarea rows={4} aria-label="Comment" autoFocus value={detail} onChange={(e) => setDetail(e.target.value)} />
    <div className="isle-row"><button className="btn pr sm" disabled={!detail.trim()}>Save</button><button type="button" className="btn sm" onClick={() => setEdit(false)}>Cancel</button></div></form>

  const proof = c.proof, running = proof?.status === 'writing' || proof?.status === 'running', refuted = proof?.status === 'refuted'
  return <div {...cardProps(at, current ? 'cur' : '')} data-note={id} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,textarea')) pick() }}>
    <h5><Dot tone={level(c)} />{own ? 'Your comment' : <Words text={c.title} />}</h5>
    {c.detail && c.detail !== c.title || own ? <p><Words text={c.detail} /></p> : null}
    {c.checked && <p><b>Checked</b> <Words text={c.checked} /></p>}
    {c.suggestion && !c.fix && <p><Words text={c.suggestion} /></p>}
    {c.sees && <button type="button" className="isle-from" onClick={() => room.go({ file: c.sees!.file, line: c.sees!.line })}><I n="link" s={14} />{c.sees.file}</button>}
    {c.basis && <button type="button" className="isle-from" title="Only you see this" onClick={() => room.pane('know')}><I n="book" s={14} />{c.basis}</button>}
    {proof && <div className={`isle-proof ${proof.status}`} title={proof.output}><I n={running ? 'flask' : proof.status === 'proven' ? 'check' : refuted ? 'x' : 'flask'} s={15} /><span>{proof.text}</span>{running && <button type="button" className="btn gh sm" onClick={() => void safe(api.call('crStopProof', r.id, id))}>Stop</button>}</div>}
    {proof?.test && !running && <details className="isle-test"><summary>The test</summary><pre>{proof.test}</pre></details>}
    {c.sendError && <div className="isle-proof failed" role="alert"><I n="warn" s={15} /><span>{c.sendError}</span></div>}
    {sure && <div className="isle-ask" role="group" aria-label="Run this code?"><p>The author is outside your repositories. This runs their code on your Mac, on a copy without your keys or the network.</p><div className="isle-row"><button type="button" className="btn pr sm" onClick={() => void prove(true)}>Run it</button><button type="button" className="btn sm" onClick={() => setSure(false)}>Cancel</button></div></div>}
    {fix.ask ? fix.ask : why ? <div className="isle-row" role="group" aria-label="Why drop it?">
      <button type="button" className="btn sm" autoFocus onClick={() => void drop('Not a problem here')}>Wrong</button><button type="button" className="btn sm" onClick={() => void drop('Not worth a comment')}>Not worth it</button><button type="button" className="btn sm" onClick={() => void drop()}>Just here</button>
    </div> : <div className="isle-row">
      {refuted ? <button type="button" className="btn pr sm" onClick={() => void drop('Not a problem here')}>Drop it</button>
        : isle.mine || r.local ? <button type="button" className="btn pr sm" disabled={busy || fix.busy} onClick={() => void fixIt()}>Fix it</button>
          : <button type="button" className="btn pr sm" title="Posts this one as you" onClick={send}>Send</button>}
      {isle.mine && !r.local && <Tool icon="send" label="Send it to GitHub as you" onClick={send} />}
      {!r.local && !own && !running && <Tool icon="flask" label="Prove it with a test (P)" onClick={() => void prove()} />}
      {c.fix && <Tool icon="wrench" label="Show the fix in the code (F)" on={room.shown.has(id)} onClick={() => room.showFix(id)} />}
      <Tool icon="edit" label="Edit" onClick={() => { setTitle(c.title); setDetail(c.detail); setEdit(true) }} />
      {own ? <Tool icon="trash" label="Delete" onClick={() => void safe(api.call('crDeleteInline', r.id, id))} /> : <Tool icon="x" label="Drop it (X)" onClick={() => setWhy(true)} />}
      {c.aside && <Tool icon="plus" label="Add it to your review" onClick={() => void safe(api.call('crUpdateComment', r.id, id, { aside: false }))} />}
      {!own && r.reviewers.length > 1 && c.reviewers.length > 0 && <span className="isle-by" role="img" title={`Found by ${c.reviewers.join(' and ')}`} aria-label={`Found by ${c.reviewers.join(' and ')}`}>{c.reviewers.slice(0, 6).map((x) => <Dot key={x} />)}</span>}
    </div>}
  </div>
}

function PostedNote({ c, at, thread, current, pick }: { c: ReviewComment; at: number; thread?: PrThread; current: boolean; pick: () => void }) {
  const { isle, refresh, since } = useRoom(), r = isle!.review!
  const fixed = c.fixedBy || c.resolved || thread?.resolved || since?.answered.includes(c.id)
  const settle = async (on: boolean) => { if (thread && await safe(api.call('crResolveThread', thread.id, on).then(() => true)) === null) return; await safe(api.call('crResolve', r.id, c.id, on)); refresh() }
  const head = <><I n={fixed ? 'check' : 'pr'} s={15} /><span title={c.title}>{c.fixedBy ? 'Fixed. ' : c.resolved || thread?.resolved ? 'Resolved. ' : fixed ? 'These lines changed since. ' : 'On GitHub. '}{c.title}</span></>
  if (!current) return <button type="button" {...cardProps(at, 'min')} data-note={c.id} onClick={pick}>{head}</button>
  return <div {...cardProps(at, 'cur')} data-note={c.id}><h5>{head}</h5><p><Words text={c.detail} /></p>{c.fixedBy && <p><b>Fixed</b> <Words text={c.fixedBy} /></p>}
    {thread?.comments.slice(1).map((x) => <p key={x.id}><b>{x.author}</b> <Words text={x.body} /></p>)}
    {thread && <Reply url={isle!.url} thread={thread} />}
    <div className="isle-row">{c.published && <button type="button" className="btn sm" onClick={() => openLink(c.published!)}>Open</button>}<button type="button" className="btn sm" onClick={() => void settle(!(c.resolved || thread?.resolved))}>{c.resolved || thread?.resolved ? 'Open it again' : 'Resolve'}</button></div></div>
}

function Reply({ url, thread, draft, children }: { url: string; thread: PrThread; draft?: () => Promise<string | null>; children?: ReactNode }) {
  const { refresh } = useRoom()
  const [until, setUntil] = useState(0)
  const [busy, setBusy] = useState(false)
  const first = thread.comments[0]!, key = `reply:${url}:${first.id}`
  const [text, setText] = useKept(key, '')
  const send = async () => { setUntil(Date.now() + 5000); const sent = await safe(api.call('crAnswerThread', url, first.id, text)); setUntil(0); if (sent) { setText(''); refresh() } }
  if (until) return <Countdown until={until} undo={() => void takeBack(key)}>Replying as you</Countdown>
  return <><textarea rows={text.length > 90 ? 4 : 1} aria-label="Reply" placeholder="Reply" value={text} onChange={(e) => setText(e.target.value)} />
    <div className="isle-row">{text.trim() ? <button type="button" className="btn pr sm" onClick={() => void send()}>Reply</button> : draft && <button type="button" className="btn sm" disabled={busy} onClick={() => { setBusy(true); void draft().then((x) => { if (x) setText(x); setBusy(false) }) }}>{busy ? 'Writing' : 'Draft a reply'}</button>}{children}<Saved text={text} put={setText} /></div></>
}

export function ThreadNote({ t, at, current, pick }: { t: PrThread; at: number; current: boolean; pick: () => void }) {
  const { isle, refresh } = useRoom(), r = isle!.review!, first = t.comments[0]!, file = isle!.tag + t.path, all = t.comments.map((c) => `${c.author}: ${c.body}`).join('\n\n')
  const fix = useFix(r.id, t.id, { file, line: t.line, text: all })
  const settle = () => void safe(api.call('crResolveThread', t.id, !t.resolved).then(() => refresh()))
  const tools = <>{isle!.mine && !t.resolved && <button type="button" className="btn pr sm" disabled={fix.busy} onClick={() => void fix.start()}>Fix it</button>}
    <Tool icon="check" label={t.resolved ? 'Open it again' : 'Resolve on GitHub'} onClick={settle} /><Tool icon="link" label="Open on GitHub" onClick={() => openLink(first.url)} /></>
  if ((t.resolved || t.answered) && !current) return <button type="button" {...cardProps(at, 'min')} data-note={t.id} onClick={pick}><I n="check" s={15} /><span>{t.resolved ? 'Resolved.' : 'Answered.'} {first.body}</span></button>
  return <div {...cardProps(at, current ? 'cur' : '')} data-note={t.id} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,textarea')) pick() }}>
    {t.comments.map((c, i) => i ? <p key={c.id}><b>{c.author}</b> <Words text={c.body.slice(0, 1500)} /></p> : <div key={c.id}><h5><Dot tone="no" />{c.author}</h5><p><Words text={c.body.slice(0, 1500)} /></p></div>)}
    {!t.resolved && <Reply url={isle!.url} thread={t} draft={isle!.mine ? () => safe(api.call('crDraftReply', r.id, file, t.line, all)) : undefined}>{!fix.ask && tools}</Reply>}
    {fix.ask || t.resolved && <div className="isle-row">{tools}</div>}
  </div>
}

export function AskNote({ a, at, close, comment }: { a: ReviewAsk; at: number; close: () => void; comment: (text: string) => void }) {
  const waiting = a.status === 'waiting' || a.status === 'reading' || a.status === 'sent'
  return <div {...cardProps(at)} data-note={a.id}><h5><I n="ask" s={15} />{a.text}</h5><p role="status">{waiting ? 'Reading the code' : <Words text={a.answer ?? ''} />}</p>
    <div className="isle-row"><small>Only you see this</small>{a.status === 'done' && <Tool icon="chat" label="Turn it into a comment" onClick={() => comment(a.answer ?? '')} />}<Tool icon="x" label="Close" onClick={close} /></div></div>
}

export function LineBox({ at, file, line, from, side, start, code, close }: { at: number; file: string; line: number; from: number; side: 'LEFT' | 'RIGHT'; start: string; code: string | null; close: () => void }) {
  const r = useRoom().isle!.review!
  const [text, setText] = useKept(`line:${r.id}:${file}:${line}:${side}:${start}`, start)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { box.current?.focus({ preventScroll: true }) }, [file, line, from, side])
  const many = from < line, suggest = () => { setText(`${text.trim() ? `${text.trimEnd()}\n` : ''}\`\`\`suggestion\n${code}\n\`\`\``); box.current?.focus({ preventScroll: true }) }
  const ask = () => { if (text.trim()) void safe(api.call('crAsk', r.id, many ? `About lines ${from} to ${line}: ${text}` : text, { file, line })).then((x) => { if (x) { setText(undefined); close() } }) }
  const comment = () => { if (text.trim()) void safe(api.call('crAddInline', r.id, file, { side, start: from, end: line }, text)).then((x) => { if (x) { setText(undefined); close() } }) }
  return <form {...cardProps(at, 'cur')} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }} onSubmit={(e) => { e.preventDefault(); ask() }}>
    <small className="isle-span">{many ? `Lines ${from} to ${line}` : 'Shift-click another line number to cover several lines'}</small>
    <textarea ref={box} rows={2} aria-label="Ask or comment" placeholder={r.local ? 'Ask about this line' : 'Ask, or write a comment'} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (e.metaKey && !r.local) comment(); else ask() } }} />
    <div className="isle-row"><button className="btn sm" title="Only you see the answer (Enter)" disabled={!text.trim()}><I n="ask" s={14} />Ask</button>{!r.local && <button type="button" className="btn sm" title="Keep it as your comment (⌘ Enter)" disabled={!text.trim()} onClick={comment}><I n="chat" s={14} />Comment</button>}{!r.local && code !== null && !text.includes('```suggestion') && <Tool icon="wrench" label="Suggest a change to these lines" onClick={suggest} />}{!r.local && <Saved text={text} put={setText} />}<Tool icon="x" label="Close" onClick={close} /></div></form>
}
