import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Code } from '../DiffView'
import { api, safe, toast } from '../store'
import type { PrThread, ReviewAsk, ReviewComment } from '../../../core/codereview'
import { matchPath, parseDiff } from '../../../shared/reviewDiff'
import { movedLines } from '../../../shared/reviewFacts'
import { useRoom, type Spot } from './ctx'
import { Lost } from './Lost'
import { commentsOf, level, openComment, type Leaf } from './model'
import { AskNote, FindingNote, LineBox, ThreadNote, Tool } from './Notes'
import { ROW, rowAt, rowsOf, STEP, type More, type Row } from '../../../shared/reviewRows'

const HEAD = 42, PAD = 8
type Mark = { id: string; line: number | null; side: 'LEFT' | 'RIGHT'; c?: ReviewComment; t?: PrThread; a?: ReviewAsk }
type Box = { file: string; line: number; side: 'LEFT' | 'RIGHT'; from: number; start: string }
export interface Reader { to: (spot: Spot, now?: boolean) => void; find: () => void }

const language = (path: string) => { const ext = path.split('.').pop()?.toLowerCase() ?? ''; return ext === 'tsx' ? 'typescript' : ext === 'jsx' ? 'javascript' : ext }

const Line = memo(function Line({ row, lang, hot, here, hit, moved, pick, more }: { more: (gap: number) => void; row: Row; lang: string; hot: number; here: boolean; hit: boolean; moved: boolean; pick: ((line: number, side: 'LEFT' | 'RIGHT', far: boolean) => void) | null }) {
  if (row.t === 'gap') return <button type="button" className="isle-gap" title="Show more lines" aria-label="Show more unchanged lines" onClick={() => more(row.gap!)} />
  const line = row.n ?? row.o, side = row.n === null ? 'LEFT' : 'RIGHT'
  return <div className={`isle-line${row.t === '+' ? ' a' : row.t === '-' ? ' d' : row.t === 'new' ? ' new' : ''}${row.old ? ' old' : ''}${row.cut ? ' cut' : ''}${here ? ' cur' : ''}${hit ? ' hit' : ''}${moved ? ' moved' : ''}${hot ? ` hot t${hot}` : ''}`} title={moved ? 'Only moved, not changed' : undefined}>
    {line === null || !pick ? <b>{line ?? ''}</b> : <button type="button" title="Ask or comment" aria-label={`Ask or comment on line ${line}`} onClick={(e) => pick(line, side, e.shiftKey)}>{line}</button>}
    <i>{row.t === '-' ? '−' : row.t === '+' || row.t === 'new' ? '+' : ''}</i><span><Code text={row.text || ' '} language={lang} /></span></div>
})

function FileCode({ more, point, leaf, rows, marks, nid, pick, box, setBox, hide, narrow, moved, find, found }: {
  moved?: Set<string>; find: string; found: number;  more: (path: string, gap: number) => void; point: number | null; leaf: Leaf; rows: Row[]; marks: Mark[]; nid: string | null; pick: (id: string) => void; box: Box | null; setBox: (b: Box | null) => void; hide: (id: string) => void; narrow: boolean
}) {
  const room = useRoom(), review = room.isle!.review!
  const [near, setNear] = useState(false)
  const [open, setOpen] = useState(leaf.kind !== 'quiet' && rows.length < 1500)
  const section = useRef<HTMLElement>(null), side = useRef<HTMLDivElement>(null)
  const read = room.seen(leaf.path) >= 1
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => setNear(e!.isIntersecting), { root: section.current!.closest('.isle-code'), rootMargin: '1400px 0px' })
    watch.observe(section.current!)
    return () => watch.disconnect()
  }, [])
  useEffect(() => { if (marks.some((m) => m.id === nid) || box || found >= 0) setOpen(true) }, [nid, box, found])
  // Notes sit level with their lines and push each other down when they would touch.
  useLayoutEffect(() => {
    const el = side.current
    if (el && narrow) el.style.minHeight = ''
    if (!el || narrow) return
    const lay = () => {
      let y = 6
      const cards = [...el.children] as HTMLElement[]
      for (const card of cards.sort((a, b) => Number(a.dataset.top) - Number(b.dataset.top))) {
        const top = Math.max(y, Number(card.dataset.top) * ROW + PAD - 6)
        card.style.transform = `translateY(${top}px)`
        requestAnimationFrame(() => card.classList.add('set'))
        y = top + card.offsetHeight + 8
      }
      el.style.minHeight = `${y + 12}px`
    }
    lay()
    const watch = new ResizeObserver(lay)
    for (const card of el.children) watch.observe(card)
    return () => watch.disconnect()
  })
  const lang = language(leaf.path)
  const hot = useMemo(() => {
    const map = new Map<number, number>()
    for (const m of marks) if (m.c ? openComment(m.c) : m.t && !m.t.resolved && !m.t.answered) { const i = rowAt(rows, m.line, m.side), l = m.c ? level(m.c) : 3; map.set(i, Math.min(map.get(i) ?? 9, l)) }
    return map
  }, [marks, rows])
  const current = marks.find((m) => m.id === nid), here = found >= 0 ? found : current ? rowAt(rows, current.line, current.side) : box ? rowAt(rows, box.line, box.side) : point !== null ? rowAt(rows, point) : -1
  // Shift stretches the open box to another line of the same side.
  const add = room.isle!.review!.status === 'done' && !room.only ? (line: number, s: 'LEFT' | 'RIGHT', far = false) => setBox(far && box && box.side === s ? { ...box, from: Math.min(box.from, line), line: Math.max(box.line, line) } : { file: leaf.path, line, from: line, side: s, start: '' }) : null
  const within = (row: Row) => { const n = box && (box.side === 'LEFT' ? row.o : row.n); return !!n && !(box.side === 'LEFT' ? row.t === '+' : row.t === '-') && n >= box.from && n <= box.line }
  const chosen = box?.side === 'RIGHT' ? rows.filter((row) => row.t !== 'new' && within(row)) : [], code = box && chosen.length === box.line - box.from + 1 ? chosen.map((row) => row.text).join('\n') : null
  const latest = useRef(add)
  latest.current = add
  const widen = useMemo(() => (gap: number) => more(leaf.path, gap), [more, leaf.path])
  const click = useMemo(() => (line: number, s: 'LEFT' | 'RIGHT', far: boolean) => latest.current?.(line, s, far), [])
  return <section ref={section} className="isle-file" data-file={leaf.path} data-rows={open ? rows.length : 0} aria-label={leaf.path}>
    <header><b title={leaf.path}>{leaf.name}</b><span>{leaf.why || leaf.path}</span><small>{moved ? `${moved.size} lines only moved. ` : ''}+{leaf.added} −{leaf.removed}</small>
      {review.status === 'done' && !room.only && !review.quick && !leaf.read && <button type="button" className="btn gh sm" title="No reviewer read this file. Read it now." disabled={review.asks?.some((a) => a.file === leaf.path && a.line === 0 && a.status !== 'failed')} onClick={() => void safe(api.call('crAsk', review.id, `Review ${leaf.name}`, { file: leaf.path, line: 0 }))}>Not reviewed</button>}
      {!room.only && <Tool icon="eye" label={read ? 'Mark as not read' : 'Mark as read'} on={read} onClick={() => room.see(leaf.path, read ? 0 : 1)} />}</header>
    {open ? <div className="isle-lines" style={{ minHeight: rows.length * ROW + PAD * 2 }} tabIndex={-1}><div>{near && rows.map((row, i) => <Line key={row.key} row={row} lang={lang} hot={hot.get(i) ?? 0} here={i === here || within(row)} hit={!!find && holds(row, find)} moved={!!moved?.has(row.t === '-' ? `o${row.o}` : row.t === '+' ? `n${row.n}` : '')} pick={add ? click : null} more={widen} />)}</div></div>
      : <div className="isle-skip"><button type="button" className="btn sm" onClick={() => setOpen(true)}>Show {rows.length.toLocaleString()} lines</button></div>}
    <div ref={side} className="isle-side">
      {marks.map((m) => {
        const at = open ? rowAt(rows, m.line, m.side) : 0
        return m.c ? <FindingNote key={m.id} c={m.c} at={at} current={m.id === nid} pick={() => pick(m.id)} />
          : m.t ? <ThreadNote key={m.id} t={m.t} at={at} current={m.id === nid} pick={() => pick(m.id)} />
            : <AskNote key={m.id} a={m.a!} at={at} close={() => hide(m.id)} comment={(start) => { hide(m.id); setBox({ file: leaf.path, line: m.line!, from: m.line!, side: 'RIGHT', start }) }} />
      })}
      {box && <LineBox key={`${box.side}${box.start}`} at={rowAt(rows, box.line, box.side) + 0.01} {...box} code={code} close={() => setBox(null)} />}
    </div>
  </section>
}

export function Reading({ diff, point, nid, pick, here, narrow, ref }: { diff: string; point: Spot | null; nid: string | null; pick: (id: string | null) => void; here: (path: string) => void; narrow: boolean; ref: Ref<Reader> }) {
  const room = useRoom(), isle = room.isle!, review = isle.review!
  const [box, setBox] = useState<Box | null>(null)
  const [hidden, setHidden] = useState<string[]>([])
  const [wide, setWide] = useState<Record<string, More>>({})
  const pane = useRef<HTMLDivElement>(null)
  const [find, setFind] = useState<{ text: string; at: number } | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const more = useCallback(async (path: string, gap: number) => {
    if (room.only) return toast('Open the whole change to see the lines around it')
    const lines = wideNow.current[path]?.lines ?? await safe(api.call('crFile', review.id, path))
    if (!lines) return toast('The rest of this file could not be loaded')
    setWide((w) => { const was = w[path] ?? { lines, open: {} }; return { ...w, [path]: { lines, open: { ...was.open, [gap]: (was.open[gap] ?? 0) + STEP } } } })
  }, [review.id, room.only])
  const wideNow = useRef(wide)
  wideNow.current = wide
  const files = useMemo(() => parseDiff(diff), [diff])
  const comments = commentsOf(isle), paths = room.leaves.map((l) => l.path)
  const fixes = comments.filter((c) => c.fix && room.shown.has(c.id))
  const shownKey = fixes.map((c) => c.id).join()
  const rows = useMemo(() => new Map(room.leaves.map((leaf) => [leaf.path, rowsOf(files.get(leaf.path) ?? [], fixes.filter((c) => c.file === leaf.path).map((c) => ({ id: c.id, fix: c.fix! })), review.fresh?.[leaf.path] ?? (review.fresh ? [] : undefined), wide[leaf.path])])), [files, room.leaves, shownKey, review.fresh, wide])
  const marks = useMemo(() => {
    const by = new Map<string, Mark[]>(), put = (path: string, mark: Mark) => { const at = matchPath(paths, path) ?? path; by.set(at, [...(by.get(at) ?? []), mark]) }
    const mine = new Set(comments.map((c) => c.githubId).filter(Boolean))
    for (const c of comments) put(c.file, { id: c.id, line: c.line, side: c.anchor?.side ?? 'RIGHT', c })
    for (const t of room.threads) if (t.comments.length && !t.comments.some((x) => mine.has(x.id))) put(isle.tag + t.path, { id: t.id, line: t.line, side: 'RIGHT', t })
    for (const a of review.asks ?? []) if (a.file && a.line && !hidden.includes(a.id)) put(a.file, { id: a.id, line: a.line, side: 'RIGHT', a })
    return by
  }, [review, room.threads, hidden, room.leaves])
  const moved = useMemo(() => movedLines(diff), [diff])
  const word = find && find.text.trim().length > 1 ? find.text.trim().toLowerCase() : ''
  const hits = useMemo(() => word ? room.leaves.flatMap((leaf) => (rows.get(leaf.path) ?? []).flatMap((row, i) => holds(row, word) ? [{ path: leaf.path, i }] : [])).slice(0, 5000) : [], [word, rows, room.leaves])
  const hit = find && hits.length ? hits[find.at % hits.length]! : null
  const step = (by: number) => setFind((f) => f && hits.length ? { ...f, at: (f.at % hits.length + by + hits.length) % hits.length } : f)
  useEffect(() => {
    if (!hit) return
    // A closed file opens first.
    const timer = setTimeout(() => {
      const el = pane.current, target = el && [...el.querySelectorAll<HTMLElement>('[data-file]')].find((x) => x.dataset.file === hit.path)
      if (el && target) el.scrollTo({ top: target.offsetTop + HEAD + hit.i * ROW - Math.min(190, el.clientHeight * 0.3) })
    }, 40)
    return () => clearTimeout(timer)
  }, [hit?.path, hit?.i])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.('input,textarea,select,[role=menu]')
      if (document.querySelector('[role=dialog],dialog[open]') || !((e.metaKey || e.ctrlKey) && e.key === 'f' && !e.shiftKey || e.key === '/' && !typing && !e.metaKey)) return
      // The same key opens the app's own search everywhere else.
      e.preventDefault()
      e.stopPropagation()
      setFind((f) => f ?? { text: '', at: 0 })
      requestAnimationFrame(() => field.current?.select())
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])
  const loose = [...marks].filter(([path]) => !paths.includes(path)).flatMap(([, list]) => list)

  useImperativeHandle(ref, () => ({
    find: () => setFind((f) => f ?? { text: '', at: 0 }),
    to({ file, line, id }, now) {
      const el = pane.current, leaf = matchPath(paths, file) ?? file
      const target = el && [...el.querySelectorAll<HTMLElement>('[data-file]')].find((x) => x.dataset.file === leaf)
      if (!el || !target) return
      const mark = id ? marks.get(leaf)?.find((m) => m.id === id) : undefined
      const at = line === null && !mark ? 0 : HEAD + rowAt(rows.get(leaf) ?? [], mark?.line ?? line, mark?.side) * ROW - Math.min(190, el.clientHeight * 0.3)
      el.scrollTo({ top: target.offsetTop + at, behavior: now || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
  }), [rows, marks])

  // A file counts as read once its end has been on screen for long enough to read it.
  const latest = useRef({ room, here })
  latest.current = { room, here }
  useEffect(() => {
    const spent = new Map<string, number>(), deep = new Map<string, number>()
    let last = ''
    const timer = setInterval(() => {
      const el = pane.current
      if (!el || document.hidden) return
      const top = el.scrollTop, bottom = top + el.clientHeight
      let near = 1e9, now = ''
      for (const s of el.querySelectorAll<HTMLElement>('[data-file]')) {
        const from = s.offsetTop, to = from + s.offsetHeight, path = s.dataset.file!, count = Number(s.dataset.rows)
        if (to < top + 90 || from > bottom) continue
        const off = Math.abs(from - top)
        if (from <= top + 90 || !now) { if (off < near || from <= top + 90) { near = off; now = path } }
        if (!count || latest.current.room.seen(path) >= 1) continue
        const tall = HEAD + PAD * 2 + count * ROW, need = Math.min(25, 0.8 + count * 0.1)
        deep.set(path, Math.max(deep.get(path) ?? 0, Math.min(1, (bottom - 70 - from) / tall)))
        spent.set(path, (spent.get(path) ?? 0) + 0.25)
        const seen = Math.min(deep.get(path)! > 0.97 ? 1 : deep.get(path)!, spent.get(path)! / need)
        if (seen - latest.current.room.seen(path) > 0.08 || seen >= 1) latest.current.room.see(path, seen)
      }
      if (now && now !== last) { last = now; latest.current.here(now) }
    }, 250)
    return () => clearInterval(timer)
  }, [])

  return <>{find ? <div className="isle-find-bar" role="search"><input ref={field} autoFocus aria-label="Find in the changes" placeholder="Find in the changes" spellCheck={false} value={find.text} onChange={(e) => setFind({ text: e.target.value, at: 0 })}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFind(null); pane.current?.focus() } }} />
      <small role="status">{word ? hits.length ? `${find.at % hits.length + 1} of ${hits.length}` : 'Nothing' : ''}</small><Tool icon="back" label="Previous" disabled={!hits.length} onClick={() => step(-1)} /><Tool icon="chevr" label="Next" disabled={!hits.length} onClick={() => step(1)} /><Tool icon="x" label="Close" onClick={() => setFind(null)} /></div> : null}
  <div ref={pane} className={`isle-code scroll${narrow ? ' narrow' : ''}`} tabIndex={0} role="region" aria-label="Changes">
    {[room.lost.diff, ...room.lost.rest].some((l) => l.why !== undefined) && <div className="isle-lost"><Lost {...room.lost.diff} />{room.lost.rest.map((l) => <Lost key={l.what} {...l} />)}</div>}
    {loose.length > 0 && <section className="isle-file loose" aria-label="Not on a line"><header><b>Not on a line</b></header><div className="isle-side">{loose.map((m) => m.c ? <FindingNote key={m.id} c={m.c} at={0} current={m.id === nid} pick={() => pick(m.id)} /> : m.t && <ThreadNote key={m.id} t={m.t} at={0} current={m.id === nid} pick={() => pick(m.id)} />)}</div></section>}
    {(diff || room.lost.diff.why === undefined) && room.leaves.map((leaf) => <FileCode key={leaf.path} more={more} leaf={leaf} point={point?.file === leaf.path ? point.line : null} rows={rows.get(leaf.path) ?? []} marks={marks.get(leaf.path) ?? NONE} nid={nid} pick={pick} narrow={narrow} moved={moved.get(leaf.path)} find={word} found={hit?.path === leaf.path ? hit.i : -1}
      box={box?.file === leaf.path ? box : null} setBox={(b) => { setBox(b); if (b) pick(null) }} hide={(id) => setHidden((x) => [...x, id])} />)}
    {!room.leaves.length && <p className="isle-none">No changed lines to show.</p>}
  </div></>
}
const NONE: Mark[] = []
const holds = (row: Row, word: string) => row.t !== 'gap' && row.text.toLowerCase().includes(word)
