import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { I } from './icons'
import { AccountMenu, VersionNotice, moveChat, ProjectMenu, RowMenu } from './SidebarMenus'
import { later, NeedCard, Peek } from './SidebarCards'
import { NewProjectModal } from './NewProject'
import { ProjectIcon } from './ProjectSettings'
import { Resizer, usePanelWidth } from './resize'
import { focusLine } from '../../shared/focus'
import { endFocus } from './home/Focus'
import { useHeld, useNeeds, useNow } from './needs'
import { hush, isOlder, rows as listRows, STATE_WORDS, strongest, type Need, type Row, type RowState } from '../../shared/sidebar'
import { api, getState, isShelfTab, newChat, openProject, openProjectChat, openSession, openRiverThread, safe, set, useAssistant, useStore, type Page } from './store'
import type { Project } from '../../shared/types'
import { useAway } from './popover'
import './sidebar.css'

// The day page has no fixed label: it is named after whoever it works for.
export const PAGES: { id: Page; label: string; icon: string }[] = [
  { id: 'dia', label: 'Dia', icon: 'brain' },
  { id: 'dia-ai', label: '', icon: 'sun' },
  { id: 'projects', label: 'Projects', icon: 'river' },
  { id: 'review', label: 'Code review', icon: 'pr' },
  { id: 'recents', label: 'Shelf', icon: 'library' }
]
export const openPage = (page: Page) => set(page === 'projects' ? { page, river: null } : { page })
const SOURCE_ICON = { projects: 'river', review: 'pr', dia: 'brain', chat: 'chat' }
const OLDER_STEP = 100

const calm = () => !!document.querySelector('.app.reduce-motion')

// Rows glide to a new place, and one highlight slides to where you are.
function useGlide(box: React.RefObject<HTMLDivElement | null>, mark: React.RefObject<HTMLDivElement | null>) {
  const was = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const root = box.current!
    const old = was.current
    const next = new Map<string, number>()
    const moved: [HTMLElement, Keyframe[]][] = []
    for (const el of root.querySelectorAll<HTMLElement>('[data-k]')) {
      const top = el.offsetTop
      const from = old.get(el.dataset.k!)
      next.set(el.dataset.k!, top)
      if (!old.size || from === top) continue
      moved.push([el, from === undefined ? [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }] : [{ transform: `translateY(${from - top}px)` }, { transform: 'none' }]])
    }
    was.current = next
    if (!calm()) for (const [el, frames] of moved) el.animate(frames, { duration: 300, easing: 'cubic-bezier(.2,.85,.25,1)' })
    const on = root.querySelector<HTMLElement>('.si.on')
    const m = mark.current!
    m.style.opacity = on ? '1' : '0'
    if (!on) return
    m.style.left = on.offsetLeft + 'px'
    m.style.width = on.offsetWidth + 'px'
    m.style.height = on.offsetHeight + 'px'
    m.style.transform = `translateY(${on.offsetTop}px)`
  })
}

const MARKS: Partial<Record<RowState, string>> = { need: 'M8 4.4v4.2M8 11.4v.1', ready: 'm3.4 8.4 3 3 6.2-6.6', failed: 'm4.4 4.4 7.2 7.2m0-7.2-7.2 7.2' }
const Word = ({ state }: { state: RowState }) => STATE_WORDS[state] ? (
  <span className={`sb-state sb-is ${state}`}>
    <span className="sb-word">{STATE_WORDS[state]}</span>
    <span className="sb-dot" aria-hidden="true">{state === 'work' ? <><i /><i /><i /></> : MARKS[state] ? <svg viewBox="0 0 16 16"><path pathLength={1} d={MARKS[state]} /></svg> : <i />}</span>
  </span>
) : null

function Heading({ id, children, action, warm }: { id: string; children: ReactNode; action?: ReactNode; warm?: boolean }) {
  return <div className={`sb-head${warm ? ' warm' : ''}`} data-k={`h:${id}`}><h2>{children}</h2>{action}</div>
}

export function Sidebar() {
  const [width, setWidth] = usePanelWidth('sidebar', 280)
  const projects = useStore((s) => s.projects)
  const metas = useStore((s) => s.projectMeta)
  const sessions = useStore((s) => s.sessions)
  const plans = useStore((s) => s.plans)
  const approvals = useStore((s) => s.approvals)
  const unread = useStore((s) => s.unread)
  const page = useStore((s) => s.page)
  const river = useStore((s) => s.river)
  const sessionId = useStore((s) => s.currentSessionId)
  const planId = useStore((s) => s.openPlanId)
  const engines = useStore((s) => s.engines)
  const profile = useStore((s) => s.profile)
  const assistant = useAssistant()
  const now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLDivElement>(null)
  const aside = useRef<HTMLElement>(null)
  const [over, setOver] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [olderOpen, setOlderOpen] = useState(false)
  const [olderMax, setOlderMax] = useState(OLDER_STEP)
  const [onlyId, setOnly] = useState<string | null>(() => localStorage.getItem('thunder:only'))
  const [menu, setMenu] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [need, setNeed] = useState<{ key: string; at: number } | null>(null)
  const [peek, setPeek] = useState<{ key: string; at: number } | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const drag = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Nothing moves under the pointer: while it is here, new questions wait and the order holds.
  const all = useNeeds()
  const focus = useStore((s) => s.focus), held = useHeld()
  const shown = useRef(new Set<string>())
  const waiting = over ? all.filter((n) => shown.current.has(n.key)) : all
  const homeId = useStore((s) => s.homeId)
  const list = useMemo(() => hush(listRows({ projects, sessions: sessions.filter((s) => s.id !== homeId || s.title !== 'New chat'), plans, approvals, unread, now: Math.max(now, Date.now()) }), !!focus), [focus, homeId, projects, sessions, plans, approvals, unread, now])
  const rank = useRef(new Map<string, number>())
  const ordered = over ? [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (rank.current.get(a.key) ?? -1) - (rank.current.get(b.key) ?? -1)) : list
  useEffect(() => {
    if (over) return
    shown.current = new Set(all.map((n) => n.key))
    rank.current = new Map(list.map((r, i) => [r.key, i]))
  }, [over, all, list])
  // Ending focus time is asking for what it held, so that shows at once.
  useEffect(() => setOver(false), [focus])
  useGlide(box, mark)

  const visible = projects.filter((p) => !metas[p.id]?.archived).sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const only = visible.find((p) => p.id === onlyId) ?? null
  const showOnly = (id: string | null) => {
    setOnly(id)
    if (id) { localStorage.setItem('thunder:only', id); void openProjectChat(id) } else localStorage.removeItem('thunder:only')
  }
  const known = new Set(visible.map((p) => p.id))
  const older = ordered.filter((r) => isOlder(r, now) && (only ? r.projectId === only.id : !r.projectId || known.has(r.projectId))).sort((a, b) => b.at - a.at)
  const olderKeys = new Set(older.map((r) => r.key))
  const recent = ordered.filter((r) => !olderKeys.has(r.key))
  const loose = recent.filter((r) => !r.projectId)
  const kidsOf = (id: string) => recent.filter((r) => r.projectId === id)

  // Where you are: the chat or thread itself, or the closest row that is showing.
  const session = sessions.find((s) => s.id === sessionId)
  const here = page === 'chat' || page === 'projects' && river ? list.find((r) => r.id === planId) ?? (page === 'chat' ? list.find((r) => r.id === sessionId) : undefined) : undefined
  const hereProject = page === 'projects' ? river : page === 'chat' ? session?.projectId ?? null : null
  const isOpen = (id: string) => only?.id === id || (open[id] ?? hereProject === id)
  const at = here && olderKeys.has(here.key) ? (olderOpen ? here.key : 'older')
    : here && (!here.projectId || isOpen(here.projectId)) ? here.key : hereProject ? `g:${hereProject}` : `p:${isShelfTab(page) ? 'recents' : page}`
  useEffect(() => { if (here && olderKeys.has(here.key)) setOlderOpen(true) }, [here?.key])

  const topOf = (el: Element) => (el.getBoundingClientRect().top - aside.current!.getBoundingClientRect().top) / (Number(document.body.style.zoom) || 1) - 8
  const shut = () => { clearTimeout(timer.current); setPeek(null); setNeed(null) }
  const rest = (r: Row, el: Element) => {
    clearTimeout(timer.current)
    if (need || menu || renaming || drag.current) return
    timer.current = setTimeout(() => setPeek({ key: r.key, at: topOf(el) }), peek ? 320 : 550)
  }
  const leave = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setPeek(null), 420) }
  useEffect(() => () => clearTimeout(timer.current), [])
  useAway(!!(need || peek), {
    el: () => aside.current,
    holds: (n) => !!n.closest('.sb-card, .sb-need'),
    close: shut,
    back: () => box.current?.querySelector<HTMLElement>(`[data-k="${CSS.escape(need ? `n:${need.key}` : peek?.key ?? '')}"] .row-main`)
  })
  const openedNeed = all.find((n) => n.key === need?.key)
  useEffect(() => {
    if (!need || openedNeed) return
    setNeed(null)
    if (document.activeElement === document.body) (box.current?.querySelector<HTMLElement>('.sb-need .row-main') ?? aside.current?.querySelector<HTMLElement>('.sb-new'))?.focus({ preventScroll: true })
  }, [need, openedNeed])
  const peeked = !need && !menu ? list.find((r) => r.key === peek?.key) : undefined

  const visit = (r: Row) => { shut(); void (r.plan && r.projectId ? openRiverThread(r.projectId, r.session.id, r.plan.id) : openSession(r.id)) }
  const visitProject = (p: Project) => {
    shut()
    if (at === `g:${p.id}` && getState().page === 'projects' && getState().river === p.id) { setOpen({ ...open, [p.id]: !isOpen(p.id) }); return }
    setOpen({ ...open, [p.id]: true })
    void openProjectChat(p.id)
  }
  const saveName = (r: Row, name: string) => {
    setRenaming(null)
    const title = name.trim()
    if (title && title !== r.title) void safe<unknown>(r.plan ? api.call('updateThread', r.id, { title }) : api.call('updateSession', r.id, { title }))
  }

  const row = (r: Row, kind: 'kid' | 'own' | 'old') => {
    const group = r.projectId ?? ''
    if (renaming === r.key) return (
      <div key={r.key} data-k={r.key} className={`si ${kind === 'own' ? '' : 'kid'}`}>
        <input className="inp" aria-label={r.plan ? 'Rename thread' : 'Rename chat'} autoFocus defaultValue={r.title} onFocus={(e) => e.currentTarget.select()} onBlur={(e) => saveName(r, e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); setRenaming(null) }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) saveName(r, e.currentTarget.value)
          }} />
      </div>
    )
    return (
      <div key={r.key} data-k={r.key} data-g={group} className={`si ${kind === 'own' ? '' : 'kid'}${at === r.key ? ' on' : ''}${r.state === 'new' ? ' new' : ''}`}
        draggable={!r.plan} onDragStart={(e) => { shut(); drag.current = r.id; e.dataTransfer.setData('application/x-thunder-chat', r.id); e.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => { drag.current = null; setDropOn(null) }}
        onContextMenu={(e) => { e.preventDefault(); shut(); setMenu(r.key) }}
        onPointerEnter={(e) => { if (e.pointerType !== 'touch') rest(r, e.currentTarget) }} onPointerLeave={leave}>
        <button type="button" className="row-main" aria-current={at === r.key ? 'page' : undefined} onClick={() => visit(r)}
          onKeyDown={(e) => { if (e.key === ' ') { e.preventDefault(); setPeek({ key: r.key, at: topOf(e.currentTarget) }) } }}>
          {kind === 'own' && <I n="chat" />}<span className="tx">{r.title}</span>
          {r.pinned && <span className="sb-pin" role="img" aria-label="Pinned"><I n="pin" s={12} /></span>}
          {kind === 'old' ? r.projectId && <small className="sb-state">{projects.find((p) => p.id === r.projectId)?.name}</small> : <Word state={r.state} />}
        </button>
        <RowMenu row={r} open={menu === r.key} setOpen={(v) => { shut(); setMenu(v ? r.key : null) }} rename={() => setRenaming(r.key)} />
      </div>
    )
  }

  const askRow = (n: Need) => (
    <div key={n.key} data-k={`n:${n.key}`} className={`si sb-need${need?.key === n.key ? ' open' : ''}`}>
      <button type="button" className="row-main" aria-haspopup="dialog" aria-expanded={need?.key === n.key} onClick={(e) => {
        const top = topOf(e.currentTarget)
        shut()
        if (need?.key !== n.key) setNeed({ key: n.key, at: top })
      }}>
        <I n={SOURCE_ICON[n.source]} s={16} /><span className="tx"><b>{n.ask}</b><small>{n.from}</small></span>
      </button>
      <span className="sb-act"><button type="button" className="ib" title="Not now, ask in an hour" aria-label="Not now, ask in an hour" onClick={() => { shut(); later(n) }}><I n="clock" s={15} /></button></span>
    </div>
  )

  const claude = engines.find((e) => e.engine === 'claude')
  const codex = engines.find((e) => e.engine === 'codex')
  const name = profile?.name || claude?.account?.split('@')[0] || 'You'
  const plan = [claude?.signedIn && claude.plan, codex?.signedIn && codex.plan].filter(Boolean).map((p) => String(p).replace(/^ChatGPT /, '')).join(' + ')
  const groupAt = (e: React.DragEvent) => (e.target as Element).closest<HTMLElement>('[data-g]')?.dataset.g
  const droppable = (e: React.DragEvent) => {
    const g = groupAt(e)
    const files = e.dataTransfer.types.includes('Files')
    return g !== undefined && (files ? !!g : !!drag.current) ? g : null
  }

  return (
    <aside ref={aside} className="sb" aria-label="Navigation and chats" style={{ width }} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <div className="sb-top drag" />
      <div className="sb-start">
        <button type="button" className="si sb-new" title="New chat ⌘N" onClick={() => void newChat(null)}><I n="plus" /><span className="tx">New chat</span><kbd aria-hidden="true">⌘N</kbd></button>
        <button type="button" className="si" title="Search ⌘K. Paste a pull request link to review it." onClick={() => set({ palette: true })}><I n="search" /><span className="tx">Search</span><kbd aria-hidden="true">⌘K</kbd></button>
      </div>
      <div ref={box} className="sb-scroll scroll" onKeyDown={(e) => {
        if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !(e.target as Element).matches('.row-main')) return
        e.preventDefault()
        const items = [...box.current!.querySelectorAll<HTMLElement>('.row-main')]
        items[Math.max(0, Math.min(items.length - 1, items.indexOf(e.target as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
      }}
        onDragOver={(e) => { const g = droppable(e); setDropOn(g); if (g !== null) e.preventDefault() }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(null) }}
        onDrop={(e) => {
          const g = droppable(e)
          setDropOn(null)
          if (g === null) return
          e.preventDefault()
          const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
          if (paths.length) { setOpen({ ...open, [g]: true }); void newChat(g, paths) }
          else if (drag.current) { if (g) setOpen({ ...open, [g]: true }); void moveChat(drag.current, g || null) }
          drag.current = null
        }}>
        <div ref={mark} className="sb-mark" aria-hidden="true" />
        <nav aria-label="Pages">
          {PAGES.map((p, i) => <div key={p.id} data-k={`p:${p.id}`} className={`si${at === `p:${p.id}` ? ' on' : ''}`}>
            <button type="button" className="row-main" title={`${p.label || assistant} ⌘${i + 1}`} aria-current={at === `p:${p.id}` ? 'page' : undefined} onClick={() => { shut(); openPage(p.id) }}><I n={p.icon} s={16} /><span className="tx">{p.label || assistant}</span></button>
          </div>)}
        </nav>
        {focus && <div className="si sb-focus" data-k="focus"><I n="focus" s={16} /><span className="tx">{focusLine(focus, held)}</span><button type="button" className="btn gh" aria-label="End focus" onClick={() => void endFocus()}>End</button></div>}
        {waiting.length > 0 && <><Heading id="need" warm>Needs you</Heading>{waiting.map(askRow)}</>}
        <Heading id="projects" action={!only && <button type="button" className="ib" title="Add a project" aria-label="Add a project" onClick={() => setCreating(true)}><I n="plus" s={15} /></button>}>{only ? 'Project' : 'Projects'}</Heading>
        {only && <div className="si" data-k="all"><button type="button" className="row-main" onClick={() => showOnly(null)}><I n="back" /><span className="tx">Show all projects</span></button></div>}
        {(only ? [only] : visible).map((p) => {
          const kids = kidsOf(p.id)
          const spread = isOpen(p.id)
          return (
            <Fragment key={p.id}>
              <div data-k={`g:${p.id}`} data-g={p.id} className={`si sb-project${at === `g:${p.id}` ? ' on' : ''}${dropOn === p.id ? ' over' : ''}`} onContextMenu={(e) => { e.preventDefault(); shut(); setMenu(`g:${p.id}`) }}>
                <button type="button" className="row-main" title={p.path} aria-expanded={spread} aria-current={at === `g:${p.id}` ? 'page' : undefined} onClick={() => visitProject(p)}>
                  <ProjectIcon projectId={p.id} size={18} /><span className="tx">{p.name}</span>
                  {p.pinned && <span className="sb-pin" role="img" aria-label="Pinned"><I n="pin" s={12} /></span>}
                  {!spread && <Word state={strongest(kids)} />}
                </button>
                <ProjectMenu p={p} open={menu === `g:${p.id}`} setOpen={(v) => { shut(); setMenu(v ? `g:${p.id}` : null) }} only={!!only} showOnly={showOnly} />
                <span className="sb-act"><button type="button" className="ib" title={`New chat in ${p.name}`} aria-label={`New chat in ${p.name}`} onClick={() => { setOpen({ ...open, [p.id]: true }); void newChat(p.id) }}><I n="plus" s={15} /></button></span>
              </div>
              {spread && kids.map((r) => row(r, 'kid'))}
              {spread && !kids.length && <div className="sb-none kid" data-k={`e:${p.id}`}>No recent chats</div>}
            </Fragment>
          )
        })}
        {!only && !visible.length && <div className="si" data-k="first"><button type="button" className="row-main" onClick={() => void openProject()}><I n="folder" /><span className="tx">Open a project folder</span></button></div>}
        {!only && (loose.length > 0 || dropOn !== null) && <div data-g="" className={dropOn === '' ? 'over' : ''}><Heading id="chats">Chats</Heading></div>}
        {!only && loose.map((r) => row(r, 'own'))}
        {older.length > 0 && <div data-k="older" className={`si sb-older${at === 'older' ? ' on' : ''}`}><button type="button" className="row-main" aria-expanded={olderOpen} onClick={() => setOlderOpen(!olderOpen)}><I n="history" /><span className="tx">Older chats</span><span className="sb-state">{older.length}</span></button></div>}
        {olderOpen && older.slice(0, olderMax).map((r) => row(r, 'old'))}
        {olderOpen && older.length > olderMax && <div className="si kid" data-k="olderer"><button type="button" className="row-main" onClick={() => setOlderMax(olderMax + OLDER_STEP)}><span className="tx">Show {Math.min(OLDER_STEP, older.length - olderMax)} more</span></button></div>}
      </div>
      <VersionNotice />
      <AccountMenu name={name} plans={plan} title={[claude?.account, codex?.account].filter(Boolean).join(' · ')} />
      {openedNeed && need && <NeedCard n={openedNeed} at={need.at} close={shut} />}
      {peeked && peek && <Peek key={peeked.key} row={peeked} at={peek.at} close={shut} onEnter={() => clearTimeout(timer.current)} onLeave={leave} />}
      {creating && <NewProjectModal close={() => setCreating(false)} />}
      <Resizer side="right" label="Resize sidebar" width={width} setWidth={setWidth} min={260} max={() => Math.max(260, Math.min(520, window.innerWidth * 0.4))} def={280} />
    </aside>
  )
}
