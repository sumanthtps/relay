import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { habits, reminder, route, searchWords, type Job } from '../../../shared/bolt'
import { captured, clock, dayWord, endOfDay, parseEntry } from '../../../shared/dia-day'
import { reviewLinks } from '../../../shared/reviewDiff'
import { teamProjects, ticketLink } from '../../../shared/tickets'
import { focusLine } from '../../../shared/focus'
import { weekStart } from '../../../shared/week'
import { hush, isReady, rows, STATE_WORDS, strongest } from '../../../shared/sidebar'
import type { Project, Session } from '../../../shared/types'
import { Composer, type Delivery, type Destination } from '../Composer'
import { I } from '../icons'
import { useHeld, useNeeds } from '../needs'
import { ProjectIcon } from '../ProjectSettings'
import { openPage } from '../Sidebar'
import { NeedInside } from '../SidebarCards'
import { api, getState, newChat, openProjectChat, openRiver, safe, set, toast, useAssistant, useStore } from '../store'
import { BoltScene, type Shot } from './scene'
import { FocusButton } from './Focus'
import { LookBack } from './Week'
import './home.css'

interface Place { id: string; name: string; icon: string; line: string; state?: string }
type Undo = () => Promise<unknown>

function verb(job: Job, assistant: string): string {
  if (job.kind === 'chat') return 'Start a chat'
  if (job.kind === 'project') return 'Start a new thread'
  if (job.kind === 'ticket') return `Start on ${ticketLink(job.text)?.key ?? 'the ticket'}`
  if (job.kind === 'task') return `Add to ${assistant}`
  if (job.kind === 'mac') return 'Do it on this Mac'
  if (job.kind === 'find') return 'Search your files'
  const numbers = reviewLinks(job.text).urls.map((u) => `#${u.split('/').pop()}`)
  return numbers.length ? `Review ${numbers.join(', ')}` : 'Add a pull request link'
}

export function Home({ session }: { session: Session }) {
  const projects = useStore((s) => s.projects)
  const metas = useStore((s) => s.projectMeta)
  const sessions = useStore((s) => s.sessions)
  const plans = useStore((s) => s.plans)
  const approvals = useStore((s) => s.approvals)
  const unread = useStore((s) => s.unread)
  const tickets = useStore((s) => s.tickets)
  const text = useStore((s) => s.drafts[session.id] ?? '')
  const waiting = useNeeds()
  const focus = useStore((s) => s.focus), held = useHeld()
  const showNeeds = useStore((s) => s.showNeeds)
  const assistant = useAssistant()
  const root = useRef<HTMLDivElement>(null)
  const sky = useRef<HTMLCanvasElement>(null)
  const ink = useRef<HTMLCanvasElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const scene = useRef<BoltScene | null>(null)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [landed, setLanded] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [weeks, setWeeks] = useState<number | null>(null)
  const [cleared, setCleared] = useState(false)
  const [reading, setReading] = useState('')
  const [over, setOver] = useState(false)
  const total = useRef(0)

  // A choice belongs to the message it was made for.
  const lead = useRef(text.slice(0, 3))
  const chosen = text && lead.current === text.slice(0, 3) ? picks : {}
  useEffect(() => { if (text.slice(0, 3) !== lead.current) { lead.current = text.slice(0, 3); setPicks({}) } }, [text])

  const list = useMemo(() => hush(rows({ projects, sessions, plans, approvals, unread }), !!focus), [focus, projects, sessions, plans, approvals, unread])
  const open = useMemo(() => {
    const touched = (p: Project) => Math.max(p.id === landed ? Infinity : 0, ...list.filter((r) => r.projectId === p.id).map((r) => r.at), p.createdAt ?? 0)
    return projects.filter((p) => !metas[p.id]?.archived).sort((a, b) => touched(b) - touched(a))
  }, [projects, metas, list, landed])
  const known = useMemo(() => habits([
    ...sessions.filter((s) => !s.parentId).map((s) => ({ projectId: s.projectId, title: s.title })),
    ...sessions.filter((s) => s.projectId).flatMap((s) => (plans[s.id] ?? []).map((p) => ({ projectId: s.projectId, title: p.title })))
  ].filter((t) => !t.projectId || open.some((p) => p.id === t.projectId))), [sessions, plans, open])
  const teams = useMemo(() => teamProjects(tickets), [tickets])
  const busy = asking || weeks !== null
  const jobs = useMemo(() => busy ? [] : route(text, open, known, chosen, teams), [text, open, known, chosen, teams, busy])

  const places = useMemo((): Place[] => {
    // The two projects used last, and any other one while the message names it.
    const named = jobs.filter((j) => j.kind === 'project' || j.kind === 'ticket').map((j) => j.place)
    const shown = open.slice(0, Math.max(2, new Set(named).size))
    for (const id of named) {
      const p = shown.some((x) => x.id === id) ? undefined : open.find((x) => x.id === id)
      const spare = shown.findLastIndex((x) => !named.includes(x.id))
      if (p) { if (spare < 0) shown.push(p); else shown[spare] = p }
    }
    const asks = (source: string) => waiting.filter((n) => n.source === source).length
    const review = asks('review'), dia = asks('dia')
    return [
      { id: 'chat', name: 'New chat', icon: 'chat', line: 'Ask anything' },
      ...shown.map((p): Place => {
        const own = list.filter((r) => r.projectId === p.id), state = strongest(own), asks = waiting.filter((n) => n.projectId === p.id)
        // Put off for an hour: say so quietly, as the line above does.
        if (state === 'need' && !asks.length) return { id: p.id, name: p.name, icon: '', line: 'Asking again later' }
        if (state === 'need' && asks.every(isReady)) return { id: p.id, name: p.name, icon: '', line: 'Ready to merge', state: 'ready' }
        return { id: p.id, name: p.name, icon: '', line: STATE_WORDS[state] ?? own[0]?.title ?? 'Nothing here yet', state }
      }),
      ...(open.length ? [] : [{ id: 'open', name: 'Open a folder', icon: 'folder', line: 'Work on a project' }]),
      { id: 'review', name: 'Code review', icon: 'pr', line: review ? `${review} ${review === 1 ? 'needs' : 'need'} you` : 'Paste a pull request link', state: review ? 'need' : undefined },
      { id: 'dia', name: 'Dia', icon: 'brain', line: dia ? `${dia} ${dia === 1 ? 'needs' : 'need'} you` : notes.dia ?? 'Reminders and this Mac', state: dia ? 'need' : notes.dia ? 'done' : undefined },
      { id: 'taxila', name: 'Taxila', icon: 'library', line: 'Find files you made' }
    ]
  }, [jobs, open, list, waiting, notes])
  const nameOf = (id: string) => places.find((p) => p.id === id)?.name ?? ''
  const fresh = !projects.length && !sessions.some((s) => s.id !== session.id && !s.parentId)

  const ready = waiting.filter(isReady).length, asks = waiting.length - ready
  const need = asking ? waiting[0] : undefined
  const walk = () => { total.current = waiting.length; setWeeks(null); setAsking(true) }
  useEffect(() => {
    if (!showNeeds || focus) return
    set({ showNeeds: false })
    if (waiting.length) walk()
  }, [showNeeds, focus])
  // A new week says once that the last one can be looked back on.
  const [seenWeek, setSeenWeek] = useState(() => Number(localStorage.getItem('thunder:week')) || 0)
  const monday = weekStart(Date.now()), fresh7 = seenWeek < monday && sessions.some((s) => !s.parentId && s.createdAt < monday)
  const lookBack = () => {
    setAsking(false)
    setWeeks(fresh7 ? -1 : 0)
    localStorage.setItem('thunder:week', String(monday))
    setSeenWeek(monday)
  }
  useEffect(() => {
    if (!asking || waiting.length) return
    setAsking(false)
    setCleared(true)
    requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }, [asking, waiting.length])
  useEffect(() => { if (waiting.length) setCleared(false) }, [waiting.length])
  const wasAsking = useRef(false)
  useEffect(() => {
    if (wasAsking.current && !busy) document.getElementById('composer')?.focus()
    wasAsking.current = busy
  }, [busy])

  const shots = useRef<() => Shot[]>(() => [])
  shots.current = () => {
    const base = root.current
    if (!base) return []
    const page = base.getBoundingClientRect(), zoom = page.width / base.clientWidth || 1
    if (weeks !== null) return []
    const box = base.querySelector(need ? '.home-ask' : '.home-box .composer-card')?.getBoundingClientRect()
    if (!box) return []
    const x = (v: number) => (v - page.left) / zoom, y = (v: number) => (v - page.top) / zoom
    const end = (id: string) => base.querySelector(`[data-place="${CSS.escape(id)}"]`)?.getBoundingClientRect()
    if (need) {
      const to = end(need.review ? 'review' : need.source === 'dia' ? 'dia' : need.projectId ?? 'chat')
      return to ? [{ x0: x(box.left + box.width / 2), y0: y(box.bottom), x1: x(to.left + to.width / 2), y1: y(to.top), tone: isReady(need) ? '--ok' : '--wn' }] : []
    }
    const marks = ghost.current?.classList.contains('long') ? [] : [...ghost.current?.querySelectorAll<HTMLElement>('mark') ?? []]
    return jobs.flatMap((job, i): Shot[] => {
      const to = end(job.place)
      if (!to) return []
      const word = marks.find((m) => m.dataset.job === String(i))?.getClientRects()[0]
      const from = word ? word.left + Math.min(word.width, 200) / 2 : box.left + box.width * (jobs.length > 1 ? (i + 1) / (jobs.length + 1) : 0.5)
      return [{ x0: x(from), y0: y(box.bottom), x1: x(to.left + to.width / 2), y1: y(to.top) }]
    })
  }
  useLayoutEffect(() => {
    const s = new BoltScene(root.current!, sky.current!, ink.current!, () => shots.current())
    scene.current = s
    const app = root.current!.closest('.app')
    const look = () => { s.calm = !!app?.classList.contains('reduce-motion'); s.theme() }
    look()
    const seen = new MutationObserver(look)
    if (app) seen.observe(app, { attributes: true })
    return () => { seen.disconnect(); s.dispose(); scene.current = null }
  }, [])
  useLayoutEffect(() => {
    const box = root.current?.querySelector('textarea')
    ghost.current?.classList.toggle('long', !!box && box.scrollHeight > box.clientHeight + 2)
    if (scene.current) { scene.current.charge = Math.min(1, 0.45 + text.length / 90); scene.current.clear = cleared }
  })

  const land = useCallback((p: Project) => {
    set((s) => ({ projects: s.projects.some((x) => x.id === p.id) ? s.projects : [p, ...s.projects] }))
    setLanded(p.id)
    requestAnimationFrame(() => {
      const base = root.current?.getBoundingClientRect(), at = root.current?.querySelector(`[data-place="${CSS.escape(p.id)}"]`)?.getBoundingClientRect()
      if (!base || !at) return
      const zoom = base.width / root.current!.clientWidth || 1
      scene.current?.land((at.left + at.width / 2 - base.left) / zoom, (at.top - base.top) / zoom)
    })
  }, [])
  const addFolder = async () => {
    const p = await safe(api.call('openProject'))
    if (p) land(p)
    return p
  }
  const point = async (id: string) => {
    const box = document.getElementById('composer') as HTMLTextAreaElement | null
    if (!jobs.length) {
      if (id === 'open') return void addFolder()
      if (id === 'chat') return box?.focus()
      if (id === 'review' || id === 'dia') return openPage(id)
      if (id === 'taxila') return openPage('recents')
      return void openProjectChat(id)
    }
    const caret = box?.selectionStart ?? text.length
    const at = Math.max(0, jobs.findIndex((j) => caret >= j.from && caret <= j.to))
    if (id === 'review' && !reviewLinks(jobs[at]!.text).urls.length) return toast('Add a pull request link to send this to Code review.')
    const to = id === 'open' ? (await addFolder())?.id : id
    if (!to) return
    lead.current = text.slice(0, 3)
    setPicks({ ...chosen, [at]: to })
    box?.focus()
  }

  // Starts one job and returns how to take it back.
  const start = async (job: Job, m: Delivery): Promise<{ undo?: Undo; go?: () => unknown; said: string } | null> => {
    if (job.kind === 'task') {
      const entry = parseEntry(reminder(job.text), Date.now())
      const made = await safe(api.call('diaCaptureTask', captured(entry)))
      if (!made) return null
      const due = entry.due ? `, ${dayWord(entry.due, Date.now())}${entry.due === endOfDay(entry.due) ? '' : ` at ${clock(entry.due)}`}` : ''
      setNotes((n) => ({ ...n, dia: `Added to ${assistant}` }))
      return { said: `Added to ${assistant}${due}`, undo: async () => { setNotes({}); if (entry.repeat) await api.call('diaEditTask', made.id, { repeat: null }); return api.call('diaTaskStatuses', [{ id: made.id, status: 'archived' }]) } }
    }
    if (job.kind === 'mac') {
      if (await safe(api.call('diaLightFrom', job.text).then(() => true)) === null) return null
      return { said: 'Dia is on it', undo: () => api.call('diaLightStop') }
    }
    if (job.kind === 'find') return { said: 'Searching your files', go: () => set({ page: 'artifacts', taxilaQuery: searchWords(job.text) }) }
    if (job.kind === 'review') {
      const { urls, focus, error } = reviewLinks(job.text)
      if (error || !urls.length) { toast(error || 'Add a pull request link to send this to Code review.'); return null }
      const mode = focus ? { asks: [focus] } : undefined
      const made = await safe(urls.length === 1 ? api.call('crStart', urls[0]!, mode) : api.call('crStartMany', urls, mode))
      return made && { said: 'Review started', undo: () => api.call('crDelete', made.id), go: () => set({ page: 'review', reviewId: made.id }) }
    }
    if (job.kind === 'ticket') {
      const projectId = job.place === 'open' ? (await addFolder())?.id : job.place
      if (!projectId) return null
      setReading(ticketLink(job.text)?.key ?? '')
      const like = (await safe(api.call('homeChat')))?.changed ? session.id : undefined
      const made = await safe(api.call('startTicket', { text: job.text, projectId, like }))
      setReading('')
      if (!made) return null
      const { sessionId, title } = made
      return {
        said: `Started ${title}`,
        undo: async () => { await api.call('deleteSession', sessionId); set((s) => ({ sessions: s.sessions.filter((x) => x.id !== sessionId) })) },
        go: async () => openRiver(projectId, (await safe(api.call('projectPlans', projectId)))?.find((p) => p.sessionId === sessionId)?.id ?? null)
      }
    }
    const { changed } = (await safe(api.call('homeChat'))) ?? { changed: false }
    const project = job.kind === 'project' ? job.place : null
    const state = getState()
    const last = localStorage.getItem(`relay.last.${project}`)
    const chats = project ? state.sessions.filter((s) => s.projectId === project && !s.parentId && !s.archived) : []
    let chat = changed ? undefined : chats.find((s) => s.id === last) ?? chats[0]
    const made = !chat
    if (!chat) {
      const now = state.sessions.find((s) => s.id === session.id) ?? session
      chat = await safe(api.call('createSession', { projectId: project, ...(changed || !project ? { model: now.model, effort: now.effort, mode: now.mode } : {}) })) ?? undefined
      if (!chat) return null
      if (changed || !project) await safe(api.call('updateSession', chat.id, { permMode: now.permMode }))
      const added = chat
      set((s) => ({ sessions: [added, ...s.sessions.filter((x) => x.id !== added.id)] }))
    }
    const { id } = chat, since = Date.now()
    const drop = async () => { await api.call('deleteSession', id); set((s) => ({ sessions: s.sessions.filter((x) => x.id !== id) })) }
    if (await safe(api.call('send', id, job.text, m.images, undefined, null, m.files, { ...(project ? { newThread: true } : {}), ...(m.goal ? { goal: m.goal } : {}) })) === null) {
      if (made) await safe(drop())
      return null
    }
    if (!project) return { said: 'Chat started', undo: drop }
    const thread = async () => (await api.call('projectPlans', project)).find((p) => p.sessionId === id && p.createdAt >= since)
    return {
      said: `Sent to ${nameOf(project)}`,
      undo: made ? drop : async () => {
        const plan = await thread()
        if (!plan) throw new Error('It is still starting. Open the project to stop it.')
        return api.call('deleteThread', plan.id)
      },
      go: async () => openRiver(project, (await safe(thread()))?.id ?? null)
    }
  }

  // Undo stops the work and puts the message back in the box.
  const giveBack = (m: Delivery, undos: Undo[]) => () => void safe((async () => {
    for (const undo of undos) await undo()
    set({ page: 'chat' })
    await newChat(null)
    const id = getState().currentSessionId
    if (!id) return
    const paths = [...m.images, ...m.files]
    set((s) => ({ drafts: { ...s.drafts, [id]: m.text }, ...(m.goal ? { goalDrafts: { ...s.goalDrafts, [id]: m.goal } } : {}), ...(paths.length ? { attach: { sessionId: id, paths } } : {}) }))
  })())
  const sent = useRef<Delivery | null>(null)
  const deliver = async (m: Delivery): Promise<'here' | 'done' | 'kept'> => {
    const list = route(m.text, open, known, chosen, teams)
    if ((m.images.length || m.files.length || m.goal) && list.some((j) => j.kind !== 'chat' && j.kind !== 'project')) {
      toast(m.goal ? 'A finish line needs a chat or a project.' : 'Files can go to a chat or a project.')
      return 'kept'
    }
    const flash = scene.current?.strike()
    if (list.length < 2 && (list[0]?.kind ?? 'chat') === 'chat') { await flash; sent.current = m; return 'here' }
    const done: NonNullable<Awaited<ReturnType<typeof start>>>[] = [], failed: Job[] = []
    for (const job of list) { const r = await start(job, m); if (r) done.push(r); else failed.push(job) }
    await flash
    if (failed.length) {
      if (done.length) set((s) => ({ drafts: { ...s.drafts, [session.id]: failed.map((j) => j.text).join('\n') } }))
      return 'kept'
    }
    const undos = done.flatMap((d) => d.undo ?? [])
    const go = done.length === 1 ? done[0]!.go : list.some((j) => j.kind === 'find') ? done[list.findIndex((j) => j.kind === 'find')]!.go : undefined
    // Reading a ticket takes a moment. Whoever left Home meanwhile stays where they went.
    if (root.current) await go?.()
    if (undos.length) toast(done.length > 1 ? `${done.length} jobs started` : done[0]!.said, giveBack(m, undos))
    return 'done'
  }

  const names = [...new Set(jobs.map((j) => nameOf(j.place)))].join(' and ')
  let cut = 0
  const marked = jobs.flatMap((j, i) => {
    if (j.at < 0) return []
    const before = text.slice(cut, j.at)
    cut = j.at + j.word.length
    return [before, <mark key={i} data-job={i}>{j.word}</mark>]
  })
  const to: Destination = {
    home: true,
    placeholder: 'Type anything. The bolt shows where it goes.',
    onText: () => {}, text: (value) => value, mode: () => undefined, extra: () => ({}), race: null,
    chip: <span className="home-to" role="status">{reading ? <>Reading <b>{reading}</b></> : names && <>Return: <b>{names}</b></>}</span>,
    under: <div ref={ghost} className="home-ghost" aria-hidden="true">{marked}{text.slice(cut)}{'\u200b'}</div>,
    deliver,
    sent: () => {
      const m = sent.current
      sent.current = null
      if (m) toast('Chat started', giveBack(m, [async () => { await api.call('deleteSession', session.id); set((s) => ({ sessions: s.sessions.filter((x) => x.id !== session.id), currentSessionId: null })) }]))
    }
  }

  return (
    <div ref={root} className={`home${over ? ' over' : ''}`}
      onKeyDown={(e) => { if (busy && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); setAsking(false); setWeeks(null) } }}
      onDragOver={(e) => { if (e.defaultPrevented || !e.dataTransfer.types.includes('Files')) { setOver(false); return } e.preventDefault(); setOver(true) }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={(e) => {
        setOver(false)
        if (e.defaultPrevented) return
        e.preventDefault()
        const items = [...e.dataTransfer.items].map((x) => ({ folder: !!x.webkitGetAsEntry()?.isDirectory, file: x.getAsFile() })).flatMap((x) => x.file ? [{ folder: x.folder, path: window.relay.pathForFile(x.file) }] : []).filter((x) => x.path)
        const files = items.filter((x) => !x.folder).map((x) => x.path)
        if (files.length) set({ attach: { sessionId: session.id, paths: files } })
        void (async () => { for (const x of items) if (x.folder) { const p = await safe(api.call('addProject', x.path)); if (p) land(p) } })()
      }}>
      <canvas ref={sky} className="home-sky" aria-hidden="true" />
      <canvas ref={ink} className="home-ink" aria-hidden="true" />
      <div className="home-top drag" />
      <div className="home-quiet nodrag">
        <button type="button" className="btn gh" aria-expanded={weeks !== null} onClick={() => weeks === null ? lookBack() : setWeeks(null)}><I n="history" s={15} />{fresh7 ? 'Last week' : 'Look back'}{fresh7 && <i className="home-new" role="img" aria-label="New" />}</button>
        <FocusButton />
      </div>
      <div className="home-air" />
      <header className="home-head">
        <h1>What should we work on?</h1>
        {waiting.length > 0
          ? <button type="button" className="home-waits" aria-expanded={asking} onClick={() => asking ? setAsking(false) : walk()}>{asking ? 'Back to typing' : <>{asks > 0 && <b>{asks} {asks === 1 ? 'needs' : 'need'} you</b>}{asks > 0 && ready > 0 && ' '}{ready > 0 && <em>{ready} {ready === 1 ? 'is' : 'are'} ready</em>}<I n="chevr" s={15} /></>}</button>
          : <p>{focus ? focusLine(focus, held) : fresh ? 'Your first message can go to any of these places.' : cleared ? 'Nothing is waiting for you.' : ''}</p>}
      </header>
      {need && <section key={need.key} className="home-ask" aria-label={need.ask}><NeedInside n={need} close={() => {}} count={total.current > 1 ? `${Math.max(1, total.current - waiting.length + 1)} of ${Math.max(total.current, waiting.length)}` : undefined} /></section>}
      {weeks !== null && <LookBack weeks={weeks} setWeeks={setWeeks} close={() => setWeeks(null)} />}
      <div className={`home-box${jobs.length ? ' aim' : ''}`} hidden={busy}><Composer key={session.id} session={session} to={to} /></div>
      <div className="home-gap" />
      <nav className={`home-places${jobs.length ? ' aim' : ''}`} aria-label={jobs.length ? 'Send it to' : 'Open'} style={{ '--n': places.length } as React.CSSProperties}>
        {places.map((p) => {
          const job = jobs.find((j) => j.place === p.id)
          return (
            <button key={p.id} type="button" data-place={p.id} className={`home-place ${job ? 'hit' : p.state ?? ''}${landed === p.id ? ' land' : ''}`} aria-pressed={jobs.length ? !!job : undefined} onClick={() => void point(p.id)}>
              <span>{p.icon ? <I n={p.icon} s={22} /> : <ProjectIcon projectId={p.id} size={26} />}</span>
              <b title={p.name}>{p.name}</b>
              <small>{job ? job.kind === 'ticket' && reading ? `Reading ${reading}` : verb(job, assistant) : p.line}</small>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
