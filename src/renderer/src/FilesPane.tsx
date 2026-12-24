import { Dropdown } from './Dropdown'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FileRow, Session, TidyMove, TidyPlan } from '../../shared/types'
import { api, safe, set, toast, useStore } from './store'
import { I } from './icons'
import { fileIcon, openFile } from './files'
import { Resizer, usePanelWidth } from './resize'

export const FILE_DRAG = 'application/x-thunder-file'

const folderOf = (p: string) => p.split('/').slice(0, -1).join('/')
const nameOf = (p: string) => p.split('/').pop()!
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function FilesPane({ session }: { session: Session }) {
  const [width, setWidth] = usePanelWidth('files', 400)
  const plan = useStore((s) => s.tidies[session.id])
  const reads = useStore((s) => s.filesVersion)
  const [dir, setDir] = useState<string>()
  const [here, setHere] = useState<{ root: string; dir: string; rows: FileRow[] } | null>(null)
  const [places, setPlaces] = useState<{ name: string; path: string }[]>([])
  const [find, setFind] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [found, setFound] = useState<FileRow[] | null>(null)
  useEffect(() => {
    let live = true
    void safe(api.call('files', session.id, dir)).then((h) => { if (!live) return; setFailed(!h && !dir); if (h) setHere(h); else if (dir) setDir(undefined) })
    return () => { live = false }
  }, [session.id, dir, plan, reads, attempt])
  useEffect(() => {
    void safe(api.call('filePlaces')).then((p) => p && setPlaces(p))
    void safe(api.call('tidy', session.id)).then((p) => set((s) => ({ tidies: { ...s.tidies, [session.id]: p ?? null } })))
  }, [session.id])
  useEffect(() => {
    if (!find.trim()) return setFound(null)
    let live = true
    const t = setTimeout(() => void safe(api.call('findFiles', session.id, find, dir)).then((r) => { if (live) setFound(r ?? []) }), 180)
    return () => { live = false; clearTimeout(t) }
  }, [find, dir, session.id])
  const rows = found ?? here?.rows ?? []
  const base = here && [{ name: nameOf(here.root) || 'Home', path: here.root }, ...places].filter((p) => here.dir === p.path || here.dir.startsWith(p.path + '/')).sort((a, b) => b.path.length - a.path.length)[0]
  const trail = here && base ? here.dir.slice(base.path.length).split('/').filter(Boolean) : []
  return <aside className="files-pane" aria-label="Files" style={{ width, maxWidth: '92vw' }}>
    <Resizer side="left" label="Resize files" width={width} setWidth={setWidth} min={300} max={() => Math.min(900, window.innerWidth * 0.6)} def={400} />
    <header className="drag">
      <nav className="nodrag" aria-label="Folder">
        <button type="button" onClick={() => { setFind(''); setDir(base?.path) }}>{base?.name ?? 'Files'}</button>
        {trail.map((t, i) => <span key={i}><I n="chevr" s={12} /><button type="button" onClick={() => { setFind(''); setDir([base!.path, ...trail.slice(0, i + 1)].join('/')) }}>{t}</button></span>)}
      </nav>
      <button type="button" className="ib nodrag" title="Show in Finder" aria-label="Show in Finder" disabled={!here} onClick={() => void safe(api.call('openInApp', here!.dir))}><I n="external" s={15} /></button>
      <button type="button" className="ib nodrag" title="Close" aria-label="Close files" onClick={() => set({ filing: false })}><I n="x" /></button>
    </header>
    {plan ? <Tidy key={`${plan.state}${plan.moves.length}`} plan={plan} session={session} /> : null}
    {plan?.state !== 'planned' && <>
      <div className="files-find"><input className="inp" type="search" aria-label="Find a file" placeholder="Find a file" value={find} onChange={(e) => setFind(e.target.value)} />
        {places.length > 0 && <div className="files-places" role="group" aria-label="Places">{[{ name: 'This chat', path: '' }, ...places].map((p) => {
          const on = p.path ? base?.path === p.path : base?.path === here?.root
          return <button type="button" key={p.path} aria-pressed={on} className={on ? 'on' : ''} onClick={() => { setFind(''); setDir(p.path || undefined) }}>{p.name}</button>
        })}</div>}
      </div>
      <ul className="scroll files-list" aria-label={found ? 'Found' : 'In this folder'}>
        {rows.map((r) => <li key={r.path}>
          <button type="button" draggable={!r.dir} title={r.path} onDragStart={(e) => { e.dataTransfer.setData(FILE_DRAG, r.path); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => { if (r.dir) { setFind(''); setDir(r.path) } else openFile(r.path) }}>
            {fileIcon(r.path, r.dir)}<span>{r.name}</span>{r.read && <small title="It has read this file">Read</small>}
          </button>
          {!r.dir && <button type="button" className="ib sm" title="Ask about it" aria-label={`Ask about ${r.name}`} onClick={() => { set({ attach: { sessionId: session.id, paths: [r.path] } }); document.getElementById('composer')?.focus() }}><I n="plus" s={14} /></button>}
        </li>)}
        {failed && !here && <li className="files-none" role="alert">Could not read this folder. <button type="button" className="btn sm" onClick={() => setAttempt(attempt + 1)}>Try again</button></li>}
        {here && !rows.length && <li className="files-none">{found ? 'No file has that name' : 'Nothing here yet'}</li>}
      </ul>
    </>}
  </aside>
}

// The plan, before anything moves. Files can be dragged to another folder first.
function Tidy({ plan, session }: { plan: TidyPlan; session: Session }) {
  const [moves, setMoves] = useState(plan.moves)
  const [over, setOver] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const seen = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const next = new Map<string, number>()
    let i = 0
    for (const el of box.current?.querySelectorAll<HTMLElement>('[data-file]') ?? []) {
      const top = el.offsetTop
      next.set(el.dataset.file!, top)
      const was = seen.current.get(el.dataset.file!)
      if (was !== undefined && was !== top && !calm()) el.animate([{ transform: `translateY(${was - top}px)` }, { transform: 'none' }], { duration: 420, delay: i++ * 25, fill: 'backwards', easing: 'cubic-bezier(.3,.8,.25,1)' })
    }
    seen.current = next
  })
  const change = async (what: 'move' | 'cancel' | 'undo', list?: TidyMove[]) => { setBusy(true); await safe(api.call('changeTidy', session.id, what, list)); setBusy(false) }
  if (plan.state === 'moved') return <div className="tidy-done" role="status">
    <I n="check" s={15} /><span>{plan.error ?? `Moved ${plan.moves.length} file${plan.moves.length === 1 ? '' : 's'}`}</span>
    <button type="button" className="btn" disabled={busy || !plan.moves.length} onClick={() => void change('undo')}>Undo</button>
    <button type="button" className="ib sm" title="Keep it this way" aria-label="Keep it this way" onClick={() => void change('cancel')}><I n="x" s={13} /></button>
  </div>
  const groups = [...new Set([...plan.moves, ...moves].map((m) => folderOf(m.to)))].sort((a, b) => Number(/not sure/i.test(a)) - Number(/not sure/i.test(b)) || a.localeCompare(b))
  const renamed = moves.filter((m) => nameOf(m.to) !== nameOf(m.from)).length
  const put = (from: string, folder: string) => setMoves((l) => l.map((m) => m.from === from ? { ...m, to: [folder, nameOf(m.to)].filter(Boolean).join('/') } : m))
  return <div className="tidy">
    <section className="tidy-ask" aria-label="Tidy up">
      <strong>Nothing has moved yet</strong>
      <p>{moves.length} file{moves.length === 1 ? '' : 's'}{renamed ? `, ${renamed} with a clearer name` : ''}. Drag any to another folder.</p>
      <div><button type="button" className="btn gh" disabled={busy} onClick={() => void change('cancel')}>Cancel</button><button type="button" className="btn pr" disabled={busy || !moves.length} onClick={() => void change('move', moves)}>Move them</button></div>
    </section>
    <div className="scroll tidy-groups" ref={box}>
      {groups.map((g) => <section key={g} className={over === g ? 'over' : ''} aria-label={g || 'This folder'} onDragOver={(e) => { e.preventDefault(); setOver(g) }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }} onDrop={(e) => { e.preventDefault(); setOver(null); const from = e.dataTransfer.getData('text/plain'); if (from) put(from, g) }}>
        <h3>{fileIcon(g || 'folder', true, 15)}{g || 'This folder'}<small>{moves.filter((m) => folderOf(m.to) === g).length}</small></h3>
        {moves.filter((m) => folderOf(m.to) === g).map((m) => <div key={m.from} data-file={m.from} className="tidy-file" draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', m.from); e.dataTransfer.effectAllowed = 'move' }}>
          {fileIcon(m.from)}<span title={m.from}>{nameOf(m.to)}{nameOf(m.to) !== nameOf(m.from) && <small>{nameOf(m.from)}</small>}</span>
          {nameOf(m.to) !== nameOf(m.from) && <button type="button" className="ib sm" title="Keep the old name" aria-label={`Keep the name ${nameOf(m.from)}`} onClick={() => setMoves((l) => l.map((x) => x === m ? { ...x, to: [g, nameOf(m.from)].filter(Boolean).join('/') } : x))}><I n="undo" s={13} /></button>}
          <Dropdown compact align="right" label={`Folder for ${nameOf(m.to)}`} value={g} onChange={(v) => put(m.from, v)} options={groups.map((x) => ({ value: x, label: x || 'This folder' }))} />
          <button type="button" className="ib sm" title="Leave it where it is" aria-label={`Leave ${nameOf(m.from)} where it is`} onClick={() => setMoves((l) => l.filter((x) => x !== m))}><I n="x" s={13} /></button>
        </div>)}
      </section>)}
    </div>
  </div>
}
