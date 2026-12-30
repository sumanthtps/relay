import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { artifactType } from '../../../shared/artifacts'
import { canMerge, threadApprovals, threadState, type ThreadGroup } from '../../../shared/threadState'
import type { ApprovalRequest, Plan } from '../../../shared/types'
import { fileIcon, openFile } from '../files'
import { I } from '../icons'
import { usePopover } from '../popover'
import { SearchField } from '../SearchField'
import { useSteps, WorkDots } from '../StepCard'
import { ThreadMenu } from '../Thread'
import { api, safe } from '../store'
import { useUnread } from './read'
import { age, threadGroups, type Made, type Sift, type ThreadRow } from './threads'
import { NeedActions, openPlan, type Hot } from './views'

const GROUPS: [ThreadGroup, string][] = [['need', 'Needs you'], ['work', 'Working'], ['idle', 'Idle'], ['done', 'Done']]
const SIFTS: [Sift, string][] = [['all', 'Everything'], ['unread', 'Unread'], ['files', 'Made a file'], ['claude', 'Claude'], ['codex', 'Codex']]
const FOLDS = 'relay.river.folds'
const PAGE = 30
const CARDS = 3

function Picture({ file }: { file: Made }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [text, setText] = useState('')
  const page = artifactType(file.path) === 'Sites'
  useEffect(() => {
    let live = true
    setUrl(null)
    setText('')
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      if (/\.(md|csv)$/i.test(file.path)) return void api.call('readFile', file.path).then((d) => { if (live && 'text' in d) setText((d.text ?? '').slice(0, 500)) }).catch(() => {})
      const drawn = page || /\.svg$/i.test(file.path)
      void api.call(drawn ? 'thumbUrl' : 'artifactThumbnail', file.path).then((src) => { if (live) setUrl(src) }).catch(() => {})
    })
    observer.observe(ref.current!)
    return () => { live = false; observer.disconnect() }
  }, [file.path, file.at, page])
  // A page is drawn without its scripts.
  return <span ref={ref} className="rt-pic" aria-hidden="true">{text ? <span className="rt-text">{text}</span> : !url ? fileIcon(file.path, false, 22) : page ? <iframe src={url} sandbox="" tabIndex={-1} title="" /> : <img src={url} alt="" onError={() => setUrl(null)} />}</span>
}

const FileCard = ({ file, now, hot, plan }: { file: Made; now?: number; hot?: Hot; plan?: Plan }) => (
  <button type="button" className="rt-file" title={plan ? `${file.name}, from ${plan.title}` : file.name} onPointerEnter={() => plan && hot?.([plan.id])} onPointerLeave={() => hot?.([])} onClick={() => openFile(file.path)}>
    <Picture file={file} /><span><span>{file.name}</span>{now !== undefined && <small>{age(file.at, now)}</small>}</span>
  </button>
)

function Strip({ items, now, hot }: { items: { file: Made; plan: Plan }[]; now: number; hot: Hot }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const [end, setEnd] = useState(false)
  const look = () => { const el = ref.current; if (el) { setMore(el.scrollWidth > el.clientWidth + 4); setEnd(el.scrollLeft + el.clientWidth > el.scrollWidth - 8) } }
  useEffect(() => {
    look()
    const observer = new ResizeObserver(look)
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [items.length])
  return <div className="rt-reel">
    <div ref={ref} className="rt-strip" onScroll={look}>
      {items.map(({ file, plan }) => <FileCard key={plan.id + file.path} file={file} plan={plan} now={now} hot={hot} />)}
    </div>
    {more && <button type="button" className="ib" title={end ? 'Back to the first' : 'More files'} aria-label={end ? 'Back to the first file' : 'More files'} onClick={() => { const el = ref.current!; el.scrollTo({ left: end ? 0 : el.scrollLeft + el.clientWidth * 0.8 }) }}><I n="chevr" s={16} style={end ? { transform: 'rotate(180deg)' } : undefined} /></button>}
  </div>
}

function Mark({ plan, approvals, now }: { plan: Plan; approvals: ApprovalRequest[]; now: number }) {
  const state = plan.resolvedAt && !threadApprovals(plan, approvals).length ? 'merged' : threadState(plan, approvals, now)
  return <span className={`rt-mark ${state}`} aria-hidden="true">{state === 'work' ? <WorkDots /> : state === 'ready' || state === 'merged' ? <I n="check" s={15} /> : state === 'stopped' ? <I n="x" s={14} /> : <i />}</span>
}

function Row({ row, plans, approvals, now, hot, card }: { row: ThreadRow; plans: Plan[]; approvals: ApprovalRequest[]; now: number; hot: Hot; card?: boolean }) {
  const { plan: p, made } = row
  const [renaming, setRenaming] = useState(false)
  const steps = useSteps(p, row.line)
  const asks = threadApprovals(p, approvals)
  // A card already shows the question or the result.
  const told = card && (asks.length > 0 || !!p.asks?.length || canMerge(p))
  const rename = (title: string) => { setRenaming(false); if (title.trim() && title !== p.title) void safe(api.call('updateThread', p.id, { title: title.trim() })) }
  return (
    <div role="group" className={`rt${card ? ' card' : ''}`} aria-label={p.title} onPointerEnter={() => hot([p.id])} onPointerLeave={() => hot([])}>
      <div className="rt-top">
        {renaming ? <input className="inp rt-name" autoFocus aria-label="Thread name" defaultValue={p.title} onBlur={(e) => rename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setRenaming(false) } }} />
          : <button type="button" className="rt-open" {...steps.bind} onClick={() => openPlan(p.id)}><Mark plan={p} approvals={approvals} now={now} /><b title={p.title}>{p.title}</b>{!told && row.line && <small>{row.line}</small>}</button>}
        <span className="rt-end">{p.pinned && <I n="pin" s={12} />}{age(row.at, now)}{row.unread && <span className="rt-new" role="img" aria-label="Unread" />}</span>
        <span className="rt-menu"><ThreadMenu plan={p} plans={plans} onRename={() => setRenaming(true)} /></span>
      </div>
      {card && <div className="rt-more"><NeedActions plan={p} asks={asks} /></div>}
      {made.length > 0 && <div className="rt-out"><FileCard file={made[0]} />{made.length > 1 && <button type="button" className="rt-rest" onClick={() => openPlan(p.id)}>{made.length - 1} more</button>}</div>}
      {steps.card}
    </div>
  )
}

function Group({ title, count, open, toggle, children, extra }: { title: string; count: number; open: boolean; toggle: () => void; children: ReactNode; extra?: ReactNode }) {
  return <section className="rt-group" aria-label={title}><h3><button type="button" aria-expanded={open} onClick={toggle}>{title}<small>{count}</small><I n="chev" s={14} /></button>{open && extra}</h3>{open && children}</section>
}

function SiftMenu({ sift, setSift }: { sift: Sift; setSift: (s: Sift) => void }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className={`ib${sift === 'all' ? '' : ' on'}`} title="Filter threads" aria-label={sift === 'all' ? 'Filter threads' : `Filter threads: ${SIFTS.find(([x]) => x === sift)![1]}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="sliders" s={16} /></button>
      {open && <div className="pop rise" role="menu" style={{ top: 32, right: 0 }}>{SIFTS.map(([id, label]) => <button key={id} type="button" role="menuitemradio" aria-checked={id === sift} className={id === sift ? 'ck' : ''} onClick={() => { setOpen(false); setSift(id) }}><span className="dd-option-label">{label}</span><span className="pop-check">{id === sift && <I n="check" s={13} />}</span></button>)}</div>}
    </span>
  )
}

export function ThreadList({ plans, approvals, now, hot }: { plans: Plan[]; approvals: ApprovalRequest[]; now: number; hot: Hot }) {
  const unread = useUnread()
  const [query, setQuery] = useState('')
  const [sift, setSift] = useState<Sift>('all')
  const [shown, setShown] = useState<Record<string, number>>({})
  const [folded, setFolded] = useState<string[]>(() => { try { const x = JSON.parse(localStorage.getItem(FOLDS)!); return Array.isArray(x) ? x : ['done'] } catch { return ['done'] } })
  const groups = useMemo(() => threadGroups({ plans, approvals, now, query, sift, unread }), [plans, approvals, now, query, sift, unread])
  const made = GROUPS.flatMap(([id]) => groups[id]).flatMap((r) => r.made.map((file) => ({ file, plan: r.plan }))).sort((a, b) => b.file.at - a.file.at).slice(0, 20)
  const total = GROUPS.reduce((n, [id]) => n + groups[id].length, 0)
  const looking = !!query.trim() || sift !== 'all'
  // A search looks inside folded groups too.
  const open = (id: string) => looking || !folded.includes(id)
  const toggle = (id: string) => { const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id]; localStorage.setItem(FOLDS, JSON.stringify(next)); setFolded(next) }
  if (!plans.length) return <div className="rv2-view"><p className="rv2-say" role="status">Nothing started yet.</p></div>
  return (
    <>
      <div className="rt-bar"><SearchField label="Search threads" value={query} onChange={setQuery} /><SiftMenu sift={sift} setSift={setSift} /></div>
      <span className="sr-only" role="status">{looking ? `${total} thread${total === 1 ? '' : 's'}` : ''}</span>
      <div className="rt-list scroll" tabIndex={0} role="region" aria-label="Overview">
        {made.length > 0 && <Group title="Made here" count={made.length} open={open('made')} toggle={() => toggle('made')}><Strip items={made} now={now} hot={hot} /></Group>}
        {GROUPS.map(([id, title]) => {
          const list = groups[id], max = shown[id] ?? PAGE
          return list.length > 0 && <Group key={id} title={title} count={list.length} open={open(id)} toggle={() => toggle(id)}>
            {list.slice(0, max).map((row, i) => <Row key={row.plan.id} row={row} plans={plans} approvals={approvals} now={now} hot={hot} card={id === 'need' && i < CARDS} />)}
            {list.length > max && <button type="button" className="btn gh" onClick={() => setShown({ ...shown, [id]: max + PAGE })}>Show {Math.min(PAGE, list.length - max)} more</button>}
          </Group>
        })}
        {!total && <div className="empty">No thread matches.</div>}
      </div>
    </>
  )
}
