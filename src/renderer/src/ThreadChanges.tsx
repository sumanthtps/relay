import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Extras } from './Extras'
import { CheckStrip } from './CheckStrip'
import { NO_NOTES, saveNotes } from './notes'
import { read as speak, type Reading } from './day/voice'
import { FileDiffCard, useDiffOptions } from './DiffView'
import { I } from './icons'
import { api, safe, set, toast, useStore } from './store'
import { canMerge } from '../../shared/threadState'
import { canSteer } from '../../shared/waves'
import { parseDiff } from '../../shared/reviewDiff'
import { linesAt, notesAsk, placeNote, type ThreadNote } from '../../shared/threadNotes'
import type { ThreadWalk } from '../../shared/walk'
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
  const notes = useStore((s) => s.notes[plan.id]) ?? NO_NOTES
  if (!plan.diff?.files.length || !canMerge(plan) && !plan.mergedAt) return <CheckStrip plan={plan} />
  const run = async (task: () => Promise<unknown>) => { setBusy(true); await task(); setBusy(false) }
  const waits = first && !first.mergedAt && !first.resolvedAt
  const names = plan.diff.files.map((f) => f.path).join('\n')
  return (<>
    <CheckStrip plan={plan} quiet={open} />
    <div className="merge-bar" role="group" aria-label="Changes in this thread">
      <Extras plan={plan} />
      {plan.example && !plan.mergedAt && !conflicts.length && <div className="merge-eg" title={`Worked out by ${plan.rows.at(-1)?.assignment.engine === 'codex' ? 'Codex' : 'Claude'}, which made these changes`}><b>Example</b>{plan.example}</div>}
      {conflicts.length > 0 && <p role="alert"><I n="warn" s={14} />The project changed too: {conflicts.join(', ')}</p>}
      {plan.mergedAt
        ? <button type="button" className="btn" disabled={busy} onClick={() => void run(() => safe(api.call('undoMergeThread', plan.id)).then((r) => { if (r) toast('Merge undone') }))}><I n="undo" />Undo merge</button>
        : conflicts.length
          ? <button type="button" className="btn pr" disabled={busy} title="Brings the project's changes into this thread, which then settles them" onClick={() => void run(() => safe(api.call('catchUpThread', plan.id)).then((r) => { if (r) { setConflicts([]); toast(r.conflicts.length ? 'Settling the differences' : 'Up to date. Merge again.') } }))}>Settle it</button>
          : <button type="button" className={`btn${notes.length || plan.checks?.state === 'failed' || plan.cross?.state === 'failed' ? '' : ' pr'}`} disabled={busy || !!waits} title={waits ? `Goes after ${first.title}` : notes.length ? `${notes.length === 1 ? 'Your comment has' : 'Your comments have'} not been sent` : 'Puts these changes in your project folder. Nothing is committed.'} onClick={() => void run(async () => setConflicts(await mergePlan(plan)))}><I n="merge" />{busy ? 'Merging…' : 'Merge'}</button>}
      <button type="button" className="btn gh" aria-expanded={!!open} title={names} onClick={toggle}>{open ? 'Hide changes' : 'See changes'}<span className="merge-count"><i>+{plan.diff.added}</i><b>-{plan.diff.removed}</b></span></button>
      {waits && <span className="merge-note">After {first.title}</span>}
    </div>
  </>)
}

type Spot = Pick<ThreadNote, 'file' | 'side' | 'start' | 'end'>
const LOUD = 'relay:walk-sound'

function NoteBox({ note, focus, save, cancel }: { note?: ThreadNote; focus?: boolean; save: (text: string) => void; cancel: () => void }) {
  const [text, setText] = useState(note?.text ?? '')
  const done = useRef(false)
  const end = (keep: boolean) => { if (done.current) return; done.current = true; if (keep && text.trim()) save(text.trim()); else cancel() }
  return <textarea className="inp note-in" rows={2} autoFocus={focus} aria-label="Comment" placeholder="What should change here?" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => end(true)} onKeyDown={(e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false) }
    else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); end(true) }
  }} />
}

export function ThreadChanges({ plan, close }: { plan: Plan; close: () => void }) {
  const [diff, setDiff] = useState<ThreadDiff | null | 'gone'>(null)
  const [shut, setShut] = useState<Set<string>>(new Set())
  const [opts] = useDiffOptions()
  const notes = useStore((s) => s.notes[plan.id]) ?? NO_NOTES
  const [spot, setSpot] = useState<Spot | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [walk, setWalk] = useState<ThreadWalk | null>(null)
  const [at, setAt] = useState(-1)
  const [making, setMaking] = useState(false)
  const [loud, setLoud] = useState(() => localStorage.getItem(LOUD) === '1')
  const voice = useRef<Reading | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let current = true
    void safe(api.call('threadChanges', plan.id)).then((d) => { if (current) setDiff(d ?? 'gone') })
    return () => { current = false }
  }, [plan.id, plan.diff])
  const files = diff && diff !== 'gone' ? diff.files : []
  // Only a thread that works in several repositories needs their names.
  const own = plan.tree?.root.split('/').pop() ?? ''
  const repoOf = (path: string) => plan.trees?.length ? plan.trees.find((t) => path.startsWith(`${t.name}/`))?.name ?? own : ''
  const hunks = useMemo(() => new Map(files.map((f) => [f.path, [...parseDiff(f.diff).values()][0] ?? []])), [diff])
  const places = useMemo(() => new Map(notes.map((n) => [n.id, placeNote(n, hunks.get(n.file) ?? [])])), [notes, hunks])

  const stops = walk ? [...walk.stops, ...(walk.missed.length ? [{ file: '', line: null, say: `That is the main part. ${walk.missed.length === 1 ? 'One file was' : `${walk.missed.length} files were`} left out: ${walk.missed.slice(0, 4).map((p) => p.split('/').pop()).join(', ')}${walk.missed.length > 4 ? ' and more' : ''}.` }] : [])] : []
  const stop = at >= 0 ? stops[at] : undefined
  const hush = () => { voice.current?.stop(); voice.current = null }
  const leave = () => { hush(); setAt(-1) }
  useEffect(() => hush, [])
  useEffect(() => { leave(); setWalk(null) }, [plan.id, plan.diff])
  const go = (to: number, sound = loud, list = stops) => {
    hush()
    if (to < 0 || to >= list.length) return setAt(-1)
    setAt(to)
    if (sound) voice.current = speak(list.slice(to).map((s) => s.say), false, { line: (i) => setAt(to + i), word: () => {}, silent: () => {}, done: () => { voice.current = null } })
  }
  const start = async () => {
    // The button goes away, so the arrow keys and Esc need somewhere to land.
    box.current?.focus({ preventScroll: true })
    if (walk) return go(0)
    setMaking(true)
    const made = await safe(api.call('walkThread', plan.id))
    setMaking(false)
    if (made && box.current) { setWalk(made); setAt(0) }
  }
  useEffect(() => { if (walk && at === 0 && loud && !voice.current) go(0) }, [walk])
  useEffect(() => {
    if (!stop?.file) return
    setShut((s) => { if (!s.has(stop.file)) return s; const n = new Set(s); n.delete(stop.file); return n })
    const id = requestAnimationFrame(() => {
      const card = [...box.current?.querySelectorAll<HTMLElement>('[data-path]') ?? []].find((e) => e.dataset.path === stop.file)
      const line = stop.line === null ? null : card?.querySelector(`[data-new-line="${stop.line}"]`)
      ;(line ?? card)?.scrollIntoView({ block: line ? 'center' : 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    })
    return () => cancelAnimationFrame(id)
  }, [at, walk])

  const pick = (file: string, side: Spot['side'], line: number, extend: boolean) => {
    hush()
    setEditing(null)
    setSpot((s) => {
      if (!extend || s?.file !== file || s.side !== side) return { file, side, start: line, end: line }
      const [a, b] = [Math.min(s.start, line), Math.max(s.end, line)]
      return linesAt(hunks.get(file) ?? [], side, a, b).length === b - a + 1 ? { file, side, start: a, end: b } : s
    })
  }
  const add = (text: string) => {
    if (!spot) return
    saveNotes(plan.id, [...notes, { ...spot, id: crypto.randomUUID(), text, code: linesAt(hunks.get(spot.file) ?? [], spot.side, spot.start, spot.end).map((l) => l.text).join('\n') }])
    setSpot(null)
  }
  const change = (id: string, text: string | null) => { saveNotes(plan.id, text === null ? notes.filter((n) => n.id !== id) : notes.map((n) => n.id === id ? { ...n, text } : n)); setEditing(null) }
  const open = canSteer(plan) || plan.status === 'running' && plan.rows.length === 1
  const send = async () => {
    if (!await safe(api.call('steerThread', plan.id, notesAsk(notes)))) return
    toast(notes.length === 1 ? 'Comment sent' : `${notes.length} comments sent`)
    saveNotes(plan.id, [])
    close()
  }
  const one = (n: ThreadNote, lost = false) => editing === n.id
    ? <NoteBox key={n.id} note={n} focus save={(t) => change(n.id, t)} cancel={() => setEditing(null)} />
    : <div key={n.id} className="note"><button type="button" title="Edit" onClick={() => setEditing(n.id)}>{lost && <small>{n.file.split('/').pop()}, a line that has changed since</small>}{n.text}</button><button type="button" className="ib sm" title="Remove" aria-label={`Remove comment: ${n.text}`} onClick={() => change(n.id, null)}><I n="x" s={13} /></button></div>
  const lost = notes.filter((n) => !places.get(n.id))
  const below = (file: string) => (side: Spot['side'], line: number) => {
    const here = notes.filter((n) => n.file === file && n.side === side && places.get(n.id)?.end === line)
    const writing = spot?.file === file && spot.side === side && spot.end === line
    return here.length || writing ? <div className="notes">{here.map((n) => one(n))}{writing && <NoteBox key={`${spot.start}-${spot.end}`} focus save={add} cancel={() => setSpot(null)} />}</div> : null
  }
  useEffect(() => { if (!box.current?.closest('.river-side')) return; set({ readingChanges: true }); return () => set({ readingChanges: false }) }, [])
  return (<div className="changes-box" onKeyDown={(e) => {
      const typing = (e.target as HTMLElement).closest('textarea,input')
      if (e.key === 'Escape') { e.stopPropagation(); if (stop) leave(); else close() }
      else if (stop && !typing && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); go(at + (e.key === 'ArrowRight' ? 1 : -1)) }
    }}>
    <div ref={box} className="thread-body scroll thread-changes" tabIndex={0} role="region" aria-label="Changes" onClick={(e) => {
      // The whole line can be pressed, unless its text is being selected.
      const el = e.target as HTMLElement
      if (!open || el.closest('button,textarea,.dv-crow') || !e.shiftKey && !getSelection()?.isCollapsed) return
      const line = [...el.closest('tr')?.querySelectorAll<HTMLButtonElement>('.dv-line-action') ?? []].at(-1)
      if (line) { getSelection()?.removeAllRanges(); line.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: e.shiftKey })) }
    }}>
      {files.length > 0 && at < 0 && <button type="button" className="btn walk-go" disabled={making} title="A light model puts the changes in order and explains them" onClick={() => void start()}><span className={`walk-orb${making ? ' busy' : ''}`} />{making ? 'Reading the changes' : 'Walk me through'}</button>}
      {lost.length > 0 && diff && <div className="notes">{lost.map((n) => one(n, true))}</div>}
      {diff === 'gone' ? <div className="empty">These changes are no longer kept.</div> : files.map((f, i) => <Fragment key={f.path}>
        {repoOf(f.path) !== (i ? repoOf(files[i - 1].path) : '') && <h3 className="changes-repo"><I n="folder" s={14} />{repoOf(f.path)}</h3>}
        <FileDiffCard path={f.path} diff={f.diff} review={null} comments={[]} opts={{ ...opts, mode: 'unified', wrap: true }} open={!shut.has(f.path)} added={f.added} removed={f.removed} status={f.status}
          onAnchor={open ? (side, line, extend) => pick(f.path, side, line, extend) : undefined} below={below(f.path)}
          anchor={spot?.file === f.path ? spot : stop?.file === f.path && stop.line !== null ? { side: 'RIGHT', start: stop.line, end: stop.line } : undefined}
          toggle={() => setShut((s) => { const n = new Set(s); if (!n.delete(f.path)) n.add(f.path); return n })} /></Fragment>)}
    </div>
      {(stop || notes.length > 0) && <div className="changes-foot">
        {stop && <div className="walk-say">
          <span className="walk-orb" />
          <p role="status">{stop.say}</p>
          <div>
            <small>{at + 1} of {stops.length}</small>
            <button type="button" className="ib sm" title={loud ? 'Stop reading aloud' : 'Read aloud'} aria-label="Read aloud" aria-pressed={loud} onClick={() => { const v = !loud; setLoud(v); localStorage.setItem(LOUD, v ? '1' : '0'); go(at, v) }}><I n={loud ? 'sound' : 'mute'} s={14} /></button>
            <button type="button" className="ib sm" title="Back (←)" aria-label="Previous stop" disabled={at === 0} onClick={() => go(at - 1)}><I n="back" s={15} /></button>
            <button type="button" className="btn sm" title="Next (→)" onClick={() => go(at + 1)}>{at === stops.length - 1 ? 'Done' : 'Next'}</button>
            <button type="button" className="ib sm" title="Leave the walk (Esc)" aria-label="Leave the walk" onClick={leave}><I n="x" s={14} /></button>
          </div>
        </div>}
        {notes.length > 0 && <button type="button" className="btn pr" disabled={!open} title={plan.status === 'running' ? 'Sent when it finishes' : 'Sends every comment back as one message'} onClick={() => void send()}><I n="send" s={14} />Send {notes.length === 1 ? 'comment' : `${notes.length} comments`}</button>}
      </div>}
  </div>)
}
