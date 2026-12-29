import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChatView } from '../Chat'
import type { Destination } from '../Composer'
import { fileIcon } from '../files'
import { I } from '../icons'
import { NewProjectModal } from '../NewProject'
import { usePopover } from '../popover'
import { ProjectIcon } from '../ProjectSettings'
import { SearchField } from '../SearchField'
import { openMemory } from '../SharedMemory'
import { ThreadView } from '../Thread'
import { mergePlan } from '../ThreadChanges'
import { StepCard, useSteps, WorkDots, working } from '../StepCard'
import { ChatNotice } from '../ChatNotice'
import { api, approveDraft, getState, loadSessionData, newChat, openRiver, openSession, safe, set, useStore } from '../store'
import { threadFiles } from '../../../shared/brief'
import { canMerge, sharedFiles, threadApprovals, threadState } from '../../../shared/threadState'
import { canSteer } from '../../../shared/waves'
import type { OrchestratorMode, Plan, Project } from '../../../shared/types'
import { clock, mergeWaits, momentsSince, projectRiver, type Moment } from './model'
import { RiverScene } from './scene'
import { OPEN_PROJECT_USAGE, UsageMenu } from '../UsagePopover'
import { CrossView, openPlan, PlanView, planLeft, QuietView, RaceView, SourceView, useEngines } from './views'
import { ThreadList } from './ThreadList'
import { Resizer, usePanelWidth } from '../resize'
import './river.css'

type View = 'home' | 'quiet' | 'plan' | 'source' | 'cross'
type Route = { kind: 'auto' } | { kind: 'new' } | { kind: 'main' } | { kind: 'thread'; id: string }
const AWAY = 10 * 60e3
const seenKey = (id: string) => `relay.river.seen.${id}`
const steerable = (p: Plan) => !p.resolvedAt && (canSteer(p) || p.status === 'running' && p.rows.length === 1)

// A thread's name on the river. While it works, pointing at it shows its steps.
function Label({ x, plan, on, past, hot, open, children }: { x: { id: string; name: string; sub: string; state: string }; plan?: Plan; on: boolean; past: boolean; hot: (ids: string[]) => void; open: () => void; children?: ReactNode }) {
  const { bind, card } = useSteps(plan, x.sub)
  return (
    <div className={`river-label ${x.state}${on ? ' on' : ''}`} data-river-at={`label|${x.id}`} onPointerEnter={() => hot([x.id])} onPointerLeave={() => hot([])}>
      <button type="button" className="river-name" aria-current={on || undefined} title={working(plan) ? undefined : x.name} {...bind} onClick={open}><b><span>{x.name}</span>{working(plan) && <WorkDots />}</b>{x.sub && !past && <small>{x.sub}</small>}</button>
      {children}
      {card}
    </div>
  )
}

function RowMenu({ project }: { project: Project }) {
  const archived = useStore((s) => !!s.projectMeta[project.id]?.archived)
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const act = (f: () => unknown) => () => { setOpen(false); void f() }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" title="More" aria-label={`More for ${project.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="dots" s={16} /></button>
      {open && <div className="pop rise" role="menu" style={{ top: 32, right: 0 }}>
        <button type="button" role="menuitem" onClick={act(async () => { if (await safe(api.call('updateProject', project.id, { pinned: !project.pinned })) !== null) set((st) => ({ projects: st.projects.map((x) => x.id === project.id ? { ...x, pinned: !project.pinned } : x) })) })}><I n="pin" s={14} />{project.pinned ? 'Unpin' : 'Pin'}</button>
        <button type="button" role="menuitem" onClick={act(() => newChat(project.id))}><I n="plus" s={14} />New chat</button>
        <button type="button" role="menuitem" onClick={act(() => set({ projectSettings: project.id }))}><I n="gear" s={14} />Settings</button>
        <button type="button" role="menuitem" onClick={act(() => safe(api.call('revealPath', project.path)))}><I n="folder" s={14} />Show in Finder</button>
        <button type="button" role="menuitem" onClick={act(async () => { const m = await safe(api.call('setProjectMeta', project.id, { archived: !archived })); if (m) set((st) => ({ projectMeta: { ...st.projectMeta, [project.id]: m } })) })}><I n="archive" s={14} />{archived ? 'Put back' : 'Archive'}</button>
        <div className="pop-sep" />
        <button type="button" role="menuitem" className="danger" onClick={act(async () => { if (confirm(`Remove ${project.name} from Thunder? Files stay on disk.`) && await safe(api.call('removeProject', project.id)) !== null) set((st) => ({ projects: st.projects.filter((x) => x.id !== project.id) })) })}><I n="trash" s={14} />Remove</button>
      </div>}
    </span>
  )
}

function ChatMenu({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const chats = useStore((s) => s.sessions).filter((x) => x.projectId === projectId && !x.parentId && (!x.archived || x.id === sessionId))
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const pick = (id: string) => { setOpen(false); localStorage.setItem(`relay.last.${projectId}`, id); void openRiver(projectId, getState().openPlanId) }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib nodrag river-chats" title="Chats in this project" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><span>{chats.find((c) => c.id === sessionId)?.title}</span><I n="chev" s={13} /></button>
      {open && <div className="pop rise" role="menu" style={{ top: 32, left: 0 }}>
        {chats.map((c) => <button key={c.id} type="button" role="menuitemradio" aria-checked={c.id === sessionId} className={c.id === sessionId ? 'ck' : ''} onClick={() => pick(c.id)}><span className="dd-option-label">{c.title}</span><span className="pop-check">{c.id === sessionId && <I n="check" s={13} />}</span></button>)}
        <div className="pop-sep" />
        <button type="button" role="menuitem" onClick={async () => { setOpen(false); const made = await safe(api.call('createSession', { projectId })); if (made) { set((st) => ({ sessions: [made, ...st.sessions.filter((x) => x.id !== made.id)] })); pick(made.id) } }}><I n="plus" s={14} />New chat</button>
      </div>}
    </span>
  )
}

function Target({ label, plans, route, mode, pick, setMode }: { label: string; plans: Plan[]; route: Route; mode: OrchestratorMode; pick: (r: Route) => void; setMode: (m: OrchestratorMode) => void }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const choose = (r: Route) => () => { setOpen(false); pick(r); document.getElementById('composer')?.focus() }
  const item = (r: Route, text: string, on: boolean, key: string) => <button key={key} type="button" role="menuitemradio" aria-checked={on} className={on ? 'ck' : ''} onClick={choose(r)}><span className="dd-option-label">{text}</span><span className="pop-check">{on && <I n="check" s={13} />}</span></button>
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative', minWidth: 0 }}>
      <button type="button" className="ib river-to" title="Where this goes" aria-label={`Goes to ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="to" s={15} /><span>{label}</span></button>
      {open && <div className="pop rise" role="menu" style={{ bottom: 36, left: 0 }}>
        {item({ kind: 'auto' }, 'Decide for me', route.kind === 'auto', 'auto')}
        {item({ kind: 'main' }, 'Main chat', route.kind === 'main', 'main')}
        {item({ kind: 'new' }, 'New thread', route.kind === 'new', 'new')}
        {plans.length > 0 && <div className="pop-sep" />}
        {plans.slice(0, 12).map((p) => item({ kind: 'thread', id: p.id }, p.title, route.kind === 'thread' && route.id === p.id, p.id))}
        <div className="pop-sep" />
        <div className="ph">Plans</div>
        {([['off', 'Direct', 'One model answers, no plan'], ['auto', 'Auto', 'Plans only when splitting the work saves usage'], ['on', 'Plan', 'Always splits into steps']] as [OrchestratorMode, string, string][]).map(([m, text, hint]) =>
          <button key={m} type="button" role="menuitemradio" aria-checked={mode === m} title={hint} className={mode === m ? 'ck' : ''} onClick={() => { setOpen(false); setMode(m) }}><span className="dd-option-label">{text}</span><span className="pop-check">{mode === m && <I n="check" s={13} />}</span></button>)}
      </div>}
    </span>
  )
}

export function RiverPage() {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const metas = useStore((s) => s.projectMeta)
  const plansBySession = useStore((s) => s.plans)
  const approvals = useStore((s) => s.approvals)
  const schedules = useStore((s) => s.schedules)
  const sidebarHidden = useStore((s) => s.sidebarHidden)
  const river = useStore((s) => s.river && s.projects.some((p) => p.id === s.river) ? s.river : null)
  const session = useStore((s) => s.sessions.find((x) => x.id === s.currentSessionId && x.projectId === s.river))
  const openId = useStore((s) => s.openPlanId)
  const engines = useEngines()
  const [now, setNow] = useState(Date.now())
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<View>('home')
  const [solo, setSolo] = useState<string | null>(null)
  const [tucked, setTuck] = useState(false)
  const reading = useStore((s) => s.readingChanges)
  const tuck = tucked || reading
  const autoTuck = useRef(false)
  // The thread list can be put away. An opened thread still shows.
  const [away, setAway] = useState(() => localStorage.getItem('relay.river.side') === 'off')
  const [side, setSide] = usePanelWidth('river-side', 0)
  const [caption, setCaption] = useState('')
  const [past, setPast] = useState(false)
  const [seen, setSeen] = useState<number | null>(null)
  const [left, setLeft] = useState<string[]>([])
  const stage = useRef<HTMLDivElement>(null)
  const water = useRef<HTMLCanvasElement>(null)
  const ink = useRef<HTMLCanvasElement>(null)
  const sun = useRef<HTMLDivElement>(null)
  const spark = useRef<HTMLSpanElement>(null)
  const scene = useRef<RiverScene | null>(null)
  const replay = useRef<Moment[] | null>(null)

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60e3); return () => clearInterval(t) }, [])
  useEffect(() => { for (const p of projects) if (!getState().projectMeta[p.id]) void safe(api.call('projectMeta', p.id)).then((m) => { if (m) set((st) => ({ projectMeta: { ...st.projectMeta, [p.id]: m } })) }) }, [projects])
  // Archiving or deleting the open chat leaves the project open, with its next chat.
  useEffect(() => { if (river && !session) void openRiver(river) }, [river, session?.id])
  // Anything that just happened belongs to the present.
  useEffect(() => setNow(Date.now()), [plansBySession, approvals])

  const plansOf = useMemo(() => {
    const by = new Map<string, Plan[]>()
    for (const s of sessions) if (s.projectId) by.set(s.projectId, [...by.get(s.projectId) ?? [], ...plansBySession[s.id] ?? []])
    return by
  }, [sessions, plansBySession])
  const query = river ? '' : search.trim().toLowerCase()
  const listed = useMemo(() => [...projects]
    .filter((p) => !query || [p.name, p.path, ...(plansOf.get(p.id) ?? []).map((x) => x.title)].some((x) => x.toLowerCase().includes(query)))
    .sort((a, b) => Number(!!metas[a.id]?.archived) - Number(!!metas[b.id]?.archived) || Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt), [projects, query, plansOf, metas])
  const rivers = useMemo(() => listed.map((p) => projectRiver(p, plansOf.get(p.id) ?? [], schedules.filter((t) => t.enabled && t.projectId === p.id), approvals, now)), [listed, plansOf, schedules, approvals, now])
  const plans = river ? plansOf.get(river) ?? [] : []
  const data = rivers.find((r) => r.id === river)
  const project = projects.find((p) => p.id === river)
  const selected = plans.find((p) => p.id === openId)
  const pairs = useMemo(() => sharedFiles(plans, threadFiles).filter(({ a, b }) => a.mergeAfter !== b.id && b.mergeAfter !== a.id && !left.includes(a.id + b.id)), [plans, left])
  const pair = pairs[0]
  const tries = selected?.race && solo !== selected.id ? plans.filter((p) => p.race === selected.race && !p.resolvedAt && !p.mergedAt) : []

  const hot = useCallback((ids: string[]) => { if (scene.current) { scene.current.hot = new Set(ids); scene.current.wake() } }, [])
  // Pointing at a working stream shows its steps too.
  const [over, setOver] = useState<{ id: string; at: DOMRect } | null>(null)
  const onWater = (e: React.PointerEvent) => {
    const id = river && (e.target === e.currentTarget || e.target instanceof HTMLCanvasElement) ? scene.current?.streamAt(e.clientX, e.clientY) ?? null : null
    const p = id && plans.find((y) => y.id === id)
    if (working(p || undefined)) { if (over?.id !== id) { hot([id!]); setOver({ id: id!, at: new DOMRect(e.clientX, e.clientY - 12, 0, 24) }) } }
    else if (over) { hot([]); setOver(null) }
  }
  const overPlan = past ? undefined : plans.find((p) => p.id === over?.id)
  const onTime = useCallback((u: number, t: number) => {
    const live = u >= 1
    setPast(!live)
    sun.current?.setAttribute('aria-valuenow', String(Math.round(u * 100)))
    sun.current?.setAttribute('aria-valuetext', live ? 'Now' : clock(t, Date.now()))
    const moment = replay.current?.findLast((m) => m.at <= t)
    if (replay.current) {
      setCaption(moment?.text ?? clock(t, Date.now()))
      if (live) { replay.current = null; setTimeout(() => { if (!replay.current && scene.current?.cut === 1) setCaption('') }, 1800) }
    } else setCaption(live ? '' : clock(t, Date.now()))
    const box = stage.current?.querySelector<HTMLElement>('.river-talk .transcript')
    const at = new Map((getState().messages[getState().currentSessionId ?? ''] ?? []).map((m) => [`msg-${m.id}`, m.createdAt]))
    let last: HTMLElement | undefined
    for (const el of box?.querySelectorAll<HTMLElement>('.transcript-message') ?? []) {
      const later = !live && (at.get(el.id) ?? 0) > t
      el.classList.toggle('river-later', later)
      if (!later) last = el
    }
    if (box && last) box.scrollTop = live ? box.scrollHeight : last.offsetTop - box.clientHeight * 0.5
  }, [])

  useLayoutEffect(() => {
    const s = new RiverScene(stage.current!, water.current!, ink.current!, { onTime })
    scene.current = s
    if (getState().river) s.cam = s.camTo = 1
    const app = stage.current!.closest('.app')
    const look = () => { s.calm = !!app?.classList.contains('reduce-motion'); s.theme() }
    look()
    const observer = new MutationObserver(look)
    if (app) observer.observe(app, { attributes: true })
    const wake = () => s.wake()
    window.addEventListener('focus', wake)
    return () => { observer.disconnect(); window.removeEventListener('focus', wake); s.dispose(); scene.current = null }
  }, [onTime])
  useLayoutEffect(() => { scene.current?.setData(rivers, river, now) }, [rivers, river, now])
  useLayoutEffect(() => {
    const s = scene.current!
    s.camTo = river ? 1 : 0
    s.tuck = tuck
    s.selected = river ? openId ?? (view === 'quiet' ? 'quiet' : null) : null
    s.wake()
  }, [river, tuck, openId, view])
  useLayoutEffect(() => { scene.current?.setCross(pair ? { a: pair.a.id, b: pair.b.id } : null) }, [pair?.a.id, pair?.b.id])

  // Remember when this project was last looked at.
  useEffect(() => {
    setView('home'); setTuck(false); setLeft([]); setSolo(null); setRoute({ kind: 'auto' }); setRace(false); setCaption('')
    autoTuck.current = false
    replay.current = null
    scene.current?.seek(1)
    if (!river) return
    const mark = () => localStorage.setItem(seenKey(river), String(Date.now()))
    const back = () => { const t = Number(localStorage.getItem(seenKey(river))); if (t && Date.now() - t > AWAY) setSeen(t) }
    setSeen(Number(localStorage.getItem(seenKey(river))) || null)
    window.addEventListener('blur', mark)
    window.addEventListener('focus', back)
    void api.call('raceBlocked', river).then(setBlocked).catch(() => {})
    return () => { mark(); window.removeEventListener('blur', mark); window.removeEventListener('focus', back) }
  }, [river])
  useEffect(() => { if (openId) setView('home') }, [openId])
  useEffect(() => {
    const show = () => { openPlan(null); setView('plan') }
    window.addEventListener(OPEN_PROJECT_USAGE, show)
    return () => window.removeEventListener(OPEN_PROJECT_USAGE, show)
  }, [])
  useEffect(() => { if (selected && !getState().messages[selected.sessionId]) void safe(loadSessionData(selected.sessionId)) }, [selected?.id])
  const moments = useMemo(() => seen ? momentsSince(plans, seen) : [], [plans, seen])
  const since = () => {
    const axis = scene.current?.axis
    if (!axis || !seen) return
    replay.current = moments
    openPlan(null)
    scene.current!.play(axis.toU(seen), 2500 + moments.length * 900)
    setSeen(null)
  }

  // One text box, which always says where the words will go.
  const [route, setRoute] = useState<Route>({ kind: 'auto' })
  const [race, setRace] = useState(false)
  const [blocked, setBlocked] = useState<string | null>('Checking')
  const [text, setText] = useState('')
  const [guess, setGuess] = useState<{ text: string; threadId: string | null; fresh: boolean }>({ text: '', threadId: null, fresh: false })
  const sentAt = useRef(0)
  useEffect(() => {
    if (!river || !text.trim()) return
    let current = true
    const t = setTimeout(() => void api.call('guessThread', river, text).then((g) => { if (current) setGuess({ text, ...g }) }).catch(() => {}), 160)
    return () => { current = false; clearTimeout(t) }
  }, [text, river])
  const chain = /^then\b/i.test(text) && selected && (selected.status === 'running' || selected.after) ? selected : null
  const mode = session?.mode ?? 'auto'
  const place = ((): { label: string; threadId?: string; fresh?: boolean; after?: string; race?: boolean; main?: boolean } => {
    if (race) return { label: 'Claude and Codex', race: true }
    if (chain) return { label: `After ${chain.title}`, after: chain.id }
    if (route.kind === 'thread') { const p = plans.find((x) => x.id === route.id); if (p) return { label: p.title, threadId: p.id } }
    if (route.kind === 'new') return { label: 'New thread', fresh: true }
    if (route.kind === 'main') return { label: 'Main chat', main: true }
    if (selected && steerable(selected) && (!text.trim() || /^(also|and|but|use|change|before|no|yes|instead|actually)\b/i.test(text.trim()))) return { label: selected.title, threadId: selected.id }
    if (!text.trim()) return { label: 'Main chat' }
    const hit = guess.threadId && plans.find((p) => p.id === guess.threadId)
    if (hit && mode !== 'off') return { label: hit.title, ...(guess.text === text ? { threadId: hit.id } : {}) }
    return { label: guess.fresh && mode !== 'off' || mode === 'on' ? 'New thread' : 'Main chat' }
  })()
  const flash = () => {
    const from = stage.current?.querySelector('[aria-label="Send"],[aria-label="Stop"]')?.getBoundingClientRect()
    const base = stage.current?.getBoundingClientRect()
    const to = sun.current?.getBoundingClientRect()
    if (!from || !base || !to || scene.current?.calm) return
    const [x, y, tx, ty] = [from.left - base.left + 16, from.top - base.top + 16, to.left - base.left + 28, to.top - base.top + 28]
    spark.current?.animate([{ transform: `translate(${x}px,${y}px) scale(.6)`, opacity: 0 }, { opacity: 1, offset: 0.15 }, { transform: `translate(${(x + tx) / 2}px,${Math.min(y, ty) + 40}px) scale(1.15)`, opacity: 1, offset: 0.6 }, { transform: `translate(${tx}px,${ty}px) scale(.7)`, opacity: 0 }], { duration: 760, easing: 'cubic-bezier(.4,0,.3,1)' })
  }
  const to: Destination = {
    placeholder: 'Ask, or start something',
    onText: setText,
    text: (value) => chain ? value.replace(/^then[\s,:]+/i, '') || value : value,
    mode: () => place.main ? 'off' : undefined,
    extra: () => place.race ? { race: true, newThread: true } : place.after ? { after: place.after, newThread: true } : place.threadId ? { threadId: place.threadId } : place.fresh ? { newThread: true } : {},
    sent: () => {
      sentAt.current = Date.now() - 1500
      if (place.threadId) openPlan(place.threadId)
      setRoute({ kind: 'auto' }); setRace(false)
      scene.current?.seek(1)
      flash()
    },
    chip: <Target label={place.label} plans={plans.filter(steerable).sort((a, b) => b.createdAt - a.createdAt)} route={route} mode={mode} pick={(r) => { setRoute(r); setRace(false) }} setMode={(m) => session && void safe(api.call('updateSession', session.id, { mode: m }))} />,
    race: <button type="button" className={`ib river-race${race ? ' on' : ''}`} title={blocked ?? 'Claude and Codex both try. You keep one. Uses both plans.'} aria-label="Race" aria-pressed={race} disabled={!!blocked} onClick={() => setRace(!race)}><I n="race" s={15} /></button>
  }
  // Show a thread as soon as the message that started it lands.
  useEffect(() => {
    if (!sentAt.current) return
    const made = plans.findLast((p) => p.createdAt >= sentAt.current)
    if (made) { sentAt.current = 0; openPlan(made.id) }
  }, [plans])

  const startThen = () => { const box = document.getElementById('composer') as HTMLTextAreaElement | null; if (session) set((s) => ({ drafts: { ...s.drafts, [session.id]: 'Then ' } })); requestAnimationFrame(() => { box?.focus(); box?.setSelectionRange(5, 5) }) }
  const answer = (p: Plan) => {
    const ask = threadApprovals(p, approvals)[0]
    if (ask) { if (openId === p.id && !ask.questions && !ask.risks) void safe(api.call('resolveApproval', ask.id, 'allow_once')); else openPlan(p.id) }
    else if (p.status === 'draft') for (const x of p.race ? plans.filter((y) => y.race === p.race && y.status === 'draft') : [p]) approveDraft(x.id)
    else if (p.race && plans.filter((y) => y.race === p.race && !y.resolvedAt).length > 1) openPlan(p.id)
    else if (canMerge(p)) void mergePlan(p).then((c) => { if (c.length) openPlan(p.id) })
    else openPlan(p.id)
  }
  const verb = (p: Plan) => threadApprovals(p, approvals).length ? 'Answer' : p.status === 'draft' ? 'Start' : p.race && plans.filter((y) => y.race === p.race && !y.resolvedAt).length > 1 ? 'Compare' : canMerge(p) && !mergeWaits(p, plans) ? 'Merge' : 'Open'

  useEffect(() => {
    if (!river) return
    const onKey = (e: KeyboardEvent) => {
      const st = getState()
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open], .pop') || st.settingsOpen || st.palette || st.projectSettings) return
      const typing = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement
      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !(typing && (e.target as HTMLInputElement).value)) {
        e.preventDefault()
        const order = scene.current?.labelOrder().filter((id) => id === 'main' || plans.some((p) => p.id === id)) ?? []
        const next = order[(order.indexOf(st.openPlanId ?? 'main') + (e.key === 'ArrowDown' ? 1 : -1) + order.length) % order.length]
        openPlan(next === 'main' ? null : next ?? null)
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const need = (p?: Plan) => !!p && !p.resolvedAt && threadState(p, approvals) === 'need'
        const chosen = plans.find((p) => p.id === st.openPlanId)
        if (need(chosen)) { e.preventDefault(); answer(chosen!) }
        else { const p = plans.find(need); if (p) { e.preventDefault(); openPlan(p.id) } }
      } else if (e.key === 'Escape') {
        if (scene.current && scene.current.cut < 1) { replay.current = null; scene.current.seek(1) }
        else if (st.openPlanId) openPlan(null)
        else setView('home')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const onWheel = (e: React.WheelEvent) => {
    const box = (e.target as HTMLElement).closest('.river-talk')?.querySelector('.transcript')
    if (!box) return
    if (e.deltaY < 0 && !tuck && box.scrollTop > 0) { autoTuck.current = true; setTuck(true) }
    else if (e.deltaY > 0 && autoTuck.current && box.scrollTop + box.clientHeight > box.scrollHeight - 4) { autoTuck.current = false; setTuck(false) }
  }
  const toggleView = (v: View) => { openPlan(null); setView(view === v && !openId ? 'home' : v) }
  const sided = !away || !!openId || view !== 'home'
  const toggleSide = () => { localStorage.setItem('relay.river.side', sided ? 'off' : 'on'); setAway(sided); if (sided) home() }
  const wide = () => stage.current?.clientWidth ?? window.innerWidth
  const home = () => { openPlan(null); setView('home') }
  const sched = openId?.startsWith('sched:') ? schedules.find((t) => `sched:${t.id}` === openId) : undefined
  const owner = selected && sessions.find((s) => s.id === selected.sessionId)
  const gauges = (['claude', 'codex'] as const).map((e) => ({ e, left: planLeft(engines, e) })).filter((g) => g.left !== null)

  return (
    <div className="river-page">
      <header className="drag river-bar" style={{ paddingLeft: sidebarHidden ? 284 : undefined }}>
        {project ? <>
          <button type="button" className="ib nodrag" title="All projects" aria-label="All projects" onClick={() => set({ river: null, openPlanId: null })}><I n="back" s={17} /></button>
          <ProjectIcon projectId={project.id} />
          <h1 title={project.path}>{project.name}</h1>
          {session && <ChatMenu projectId={project.id} sessionId={session.id} />}
          <span className="river-gap" />
          {moments.length > 0 && <button type="button" className="btn nodrag river-since" title="Replay what happened while you were away" onClick={since}><I n="history" />Since you left</button>}
          {gauges.length > 0 && session && <UsageMenu projectId={project.id} sessionId={session.id} className={`ib nodrag river-gauge${view === 'plan' && !openId ? ' on' : ''}`} label={gauges.map((g) => `${g.e === 'claude' ? 'Claude' : 'Codex'} ${g.left}% left`).join(', ')}>{gauges.map((g) => <span key={g.e}><i style={{ height: `${g.left}%`, background: g.left! <= 10 ? 'var(--bd)' : g.left! <= 25 ? 'var(--wn)' : undefined }} /></span>)}</UsageMenu>}
          {session && <button type="button" className={`ib nodrag${sided ? ' on' : ''}`} aria-pressed={sided} title={sided ? 'Hide threads' : 'Show threads'} aria-label="Threads" onClick={toggleSide}><I n="pane" s={16} /></button>}
          <button type="button" className={`ib nodrag${view === 'source' && !openId ? ' on' : ''}`} aria-pressed={view === 'source' && !openId} title="Brief, files and instructions" aria-label="Brief, files and instructions" onClick={() => toggleView('source')}><I n="library" s={17} /></button>
          {session && <button type="button" className="ib nodrag" title="Shared memory" aria-label="Shared memory" onClick={() => openMemory(session.id)}><I n="brain" s={17} /></button>}
          <button type="button" className="ib nodrag" title="Project settings" aria-label="Project settings" onClick={() => set({ projectSettings: project.id })}><I n="gear" s={16} /></button>
          {session && <button type="button" className="ib nodrag" title="Full chat, with review, logs and browser" aria-label="Open full chat" onClick={() => void openSession(session.id, { planId: openId && selected?.sessionId === session.id ? openId : null })}><I n="expand" s={16} /></button>}
        </> : <>
          <h1>Projects</h1>
          <span className="river-gap" />
          <span className="nodrag river-find"><SearchField label="Search projects" value={search} onChange={setSearch} /></span>
          <span className="sr-only" role="status">{query ? `${listed.length} of ${projects.length}` : ''}</span>
          <button type="button" className="btn pr nodrag" aria-label="New project" onClick={() => setCreating(true)}><I n="plus" />New</button>
        </>}
      </header>
      {creating && <NewProjectModal close={() => setCreating(false)} />}
      <div ref={stage} className={`river-stage${tuck ? ' tuck' : ''}${past ? ' past' : ''}`} onPointerMove={onWater} onPointerLeave={() => { if (over) { hot([]); setOver(null) } }} onWheel={(e) => { if (!river) scene.current?.scrollRows(e.deltaY) }}>
        <canvas ref={water} aria-hidden="true" />
        <canvas ref={ink} aria-hidden="true" />
        {!listed.length && !river && <div className="river-none"><div className="empty">{projects.length ? 'No project matches.' : 'No projects yet.'}{projects.length ? <button type="button" className="btn" onClick={() => setSearch('')}>Show all</button> : <button type="button" className="btn" onClick={() => setCreating(true)}>New project</button>}</div></div>}
        {!river && listed.map((p) => {
          const r = rivers.find((x) => x.id === p.id)!
          const need = plansOf.get(p.id)?.find((x) => x.id === r.needs)
          return [
            <button key={p.id} type="button" className="river-row" data-river-at={`row|${p.id}`} title={p.path} onFocus={() => scene.current?.showRow(p.id)} onClick={() => void openRiver(p.id)}><strong>{p.pinned && <I n="pin" s={14} />}<span>{p.name}</span></strong><small className={r.needs ? 'need' : ''}>{metas[p.id]?.archived ? 'Archived' : r.line}</small></button>,
            <div key={`${p.id}-more`} className="river-row-act" data-river-at={`row|${p.id}`} data-end="1">{need && <button type="button" className="btn pr" aria-label={`${verb(need)} ${need.title}`} title={need.title} onClick={() => void openRiver(p.id, need.id)}>Answer</button>}<RowMenu project={p} /></div>
          ]
        })}
        {river && data && [...data.streams.filter((x) => !x.end), { id: 'main', name: 'Main', sub: '', state: 'main' as const }].map((x) => {
          const p = plans.find((y) => y.id === x.id)
          const on = x.id === 'main' ? !openId && view === 'home' : x.id === 'quiet' ? view === 'quiet' && !openId : openId === x.id
          return (
            <Label key={x.id} x={x} plan={past ? undefined : p} on={on} past={past} hot={hot} open={() => x.id === 'main' ? home() : x.id === 'quiet' ? toggleView('quiet') : openPlan(x.id)}>
              {p && x.state === 'need' && !past && verb(p) !== 'Open' && <button type="button" className="btn pr" aria-label={`${verb(p)}: ${p.title}`} onClick={() => answer(p)}>{verb(p)}</button>}
            </Label>
          )
        })}
        {river && data?.streams.filter((x) => x.made && !x.end).map((x) => <button key={x.id} type="button" className="river-tile" data-river-at={`tile|${x.id}`} title={x.made!.name} aria-label={`${x.made!.name}, made by ${x.name}`} onClick={() => openPlan(x.id)}>{x.made!.image ? <I n="image" s={16} /> : fileIcon(x.made!.name, false, 16)}</button>)}
        {river && pair && <button type="button" className="river-cross" data-river-at={`cross|${pair.a.id}`} aria-label={`${pair.a.title} and ${pair.b.title} both changed ${pair.files[0]}`} onClick={() => toggleView('cross')}><I n="warn" s={14} /><span>{pair.files.length > 1 ? `${pair.files.length} shared files` : pair.files[0].split('/').pop()}</span></button>}
        <div ref={sun} className="river-sun" data-river-at="sun|" role="slider" tabIndex={river ? 0 : -1} aria-label="Time in this project" title="Drag to go back in time" aria-valuemin={0} aria-valuemax={100} aria-valuenow={100} aria-valuetext="Now"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); replay.current = null; scene.current!.dragging = true }}
          onPointerMove={(e) => { const s = scene.current!; if (s.dragging) s.seek(s.uAt(e.clientX)) }}
          onPointerUp={() => { scene.current!.dragging = false }} onPointerCancel={() => { scene.current!.dragging = false }}
          onKeyDown={(e) => {
            const step = ({ ArrowLeft: -0.04, ArrowDown: -0.04, ArrowRight: 0.04, ArrowUp: 0.04, Home: -1, End: 1 } as Record<string, number>)[e.key]
            if (!step || e.altKey) return
            e.preventDefault()
            replay.current = null
            scene.current!.seek(scene.current!.cut + step)
          }} />
        {over && overPlan && working(overPlan) && <StepCard plan={overPlan} at={over.at} line={data?.streams.find((x) => x.id === over.id)?.sub} />}
        <div className={`river-caption${caption ? '' : ' river-off'}`} role="status">{caption}{past && !replay.current && <button type="button" onClick={() => scene.current?.seek(1)}>Now</button>}</div>
        {river && session && <section className={`river-sheet${sided ? '' : ' alone'}`} style={side ? { '--side': `${side}px` } as React.CSSProperties : undefined} data-river-sheet aria-label={project?.name} onWheel={onWheel}>
          <button type="button" className="river-grab" title={tuck ? 'Grow the river' : 'Shrink the river'} aria-label={tuck ? 'Grow the river' : 'Shrink the river'} aria-pressed={tuck} onClick={() => { autoTuck.current = false; setTuck(!tuck) }} />
          <div className="river-talk"><ChatView key={session.id} session={session} to={to} /><ChatNotice id={session.id} archived={session.archived} /></div>
          {sided && <aside className="river-side" aria-label="Details">
            <Resizer side="left" label="Resize threads" width={side || Math.round(wide() * 0.465)} setWidth={setSide} min={320} max={() => wide() - 500} def={Math.round(wide() * 0.465)} />
            {tries.length > 1 ? <RaceView tries={tries} back={home} hot={hot} solo={(id) => { setSolo(id); openPlan(id) }} />
              : selected && owner ? <div className="rv2-fill" key={selected.id}>
                {selected.after && selected.status === 'draft' && <div className="rv2-lined"><span>Starts after {plans.find((p) => p.id === selected.after)?.title ?? 'another thread'}</span><button type="button" className="btn" onClick={() => void safe(api.call('startLined', selected.id))}>Start now</button></div>}
                <ThreadView session={owner} plan={selected} river />
                {selected.status === 'running' && <button type="button" className="btn gh rv2-then" title="Line up what comes after this" onClick={startThen}><I n="to" />Then…</button>}
              </div>
              : sched ? <div className="rv2-view scroll"><header className="rv2-head"><button type="button" className="ib" aria-label="Back to overview" onClick={home}><I n="back" s={16} /></button><h2>{sched.title}</h2></header><p className="rv2-quote">{sched.prompt}</p><div className="rv2-row"><button type="button" className="btn pr" onClick={() => void safe(api.call('runSchedule', sched.id))}>Run now</button><button type="button" className="btn gh" onClick={() => set({ page: 'scheduled' })}>Edit</button></div></div>
              : view === 'quiet' ? <QuietView plans={plans.filter((p) => !p.resolvedAt && !data?.streams.some((x) => x.id === p.id))} back={home} />
              : view === 'plan' ? <PlanView back={home} projectId={project!.id} sessionId={session!.id} />
              : view === 'source' ? <SourceView session={session} plans={plans} back={home} hot={hot} />
              : view === 'cross' && pair ? <CrossView pair={pair} back={home} hot={hot} leave={() => { setLeft([...left, pair.a.id + pair.b.id]); home() }} />
              : <ThreadList key={river} plans={plans} approvals={approvals} now={now} hot={hot} />}
          </aside>}
        </section>}
        <span ref={spark} className="river-spark" aria-hidden="true" />
      </div>
    </div>
  )
}
