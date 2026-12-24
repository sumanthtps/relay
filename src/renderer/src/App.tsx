import { SkillCreator } from './SkillCreator'
import { SharedMemory } from './SharedMemory'
import { useEffect, useState } from 'react'
import { FilesPane } from './FilesPane'
import { TermPane } from './TermPane'
import { BrowserPane } from './Browser'
import { Contain } from './Contain'
import { openPage, PAGES, Sidebar } from './Sidebar'
import { ChatNotice } from './ChatNotice'
import { useNeeds } from './needs'
import { MenuBarPanel } from './MenuBar'
import { ProjectSettings } from './ProjectSettings'
import { DiaPage } from './Dia'
import { CodeReviewPage } from './CodeReview'
import { ThreadView } from './Thread'
import { ChatView } from './Chat'
import { Home } from './home/Home'
import { Pane } from './Pane'
import { TaxilaPage } from './Taxila'
import { Toast } from './Toast'
import { CheckupNote, ConnectorsPage } from './Connectors'
import { Onboarding, Palette, UsagePage } from './Pages'
import { RiverPage } from './river/RiverPage'
import { SettingsModal, CODE_THEMES, FONTS } from './Settings'
import { I } from './icons'
import { FileViewer } from './files'
import { api, approveDraft, getState, goBack, goForward, handleEvent, isTaxilaTab, loadDetachedThread, loadState, newChat, noteSeen, orderedThreads, readStored, safe, set, toast as toastFn, useStore, syncMenuState } from './store'
import type { Settings } from '../../shared/types'

function useSystem(query: string): boolean {
  const [v, setV] = useState(window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const fn = () => setV(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [query])
  return v
}

function appearance(s: Settings | null, sysDark: boolean, sysReduce: boolean, sysContrast: boolean): { cls: string; style: React.CSSProperties } {
  const dark = !s || s.theme === 'dark' || (s.theme === 'system' && sysDark)
  const cls = [dark ? 'dk' : 'lt']
  if (s?.accentColor) cls.push(`accent-${s.accentColor}`)
  if (s?.motion === 'reduce' || (s?.motion !== 'full' && sysReduce)) cls.push('reduce-motion')
  if (s?.contrast === 'more' || (s?.contrast !== 'normal' && sysContrast)) cls.push('hc')
  const code = CODE_THEMES[dark ? (s?.codeThemeDark ?? 'relay-night') : (s?.codeThemeLight ?? 'relay-paper')] ?? CODE_THEMES['relay-night']
  const vars: Record<string, string> = {
    '--font': FONTS[s?.interfaceFont ?? 'system'],
    '--rfont': s && s.responseFont !== 'match' ? FONTS[s.responseFont] : FONTS[s?.interfaceFont ?? 'system'],
    '--tw': s?.transcriptWidth === 'narrow' ? '640px' : s?.transcriptWidth === 'wide' ? '980px' : '780px',
    '--cfont': s?.codeFont ? `"${s.codeFont}", ui-monospace, Menlo, monospace` : 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace',
    '--cfs': `${s?.codeFontSize ?? 13}px`
  }
  for (const [k, v] of Object.entries(code.vars)) vars[`--h${k}`] = v
  return { cls: cls.join(' '), style: vars as React.CSSProperties }
}

function ShowSidebar() {
  const n = useNeeds().length
  const text = n ? `${n} need${n === 1 ? 's' : ''} you` : 'Show sidebar'
  return <button type="button" className={`ib nav-show${n ? ' need' : ''}`} title="Show sidebar ⌘B" aria-label={n ? `Show sidebar, ${text}` : text} aria-expanded={false} onClick={() => set({ sidebarHidden: false })}><I n="sidebar" s={16} />{text}</button>
}

function TitleNav() {
  const canBack = useStore((s) => s.canBack)
  const canForward = useStore((s) => s.canForward)
  const hidden = useStore((s) => s.sidebarHidden)
  return (
    <div className="titlenav nodrag">
      {hidden ? <ShowSidebar /> : <button type="button" className="ib" title="Hide sidebar ⌘B" aria-label="Toggle sidebar" aria-expanded onClick={() => set({ sidebarHidden: true })}><I n="sidebar" s={17} /></button>}
      <button type="button" className="ib" title="Back ⌘[" aria-label="Back" disabled={!canBack} onClick={goBack}><I n="back" s={18} /></button>
      <button type="button" className="ib" title="Forward ⌘]" aria-label="Forward" disabled={!canForward} onClick={goForward}><I n="chevr" s={18} /></button>
    </div>
  )
}

// A press that fails anywhere says why, even where the button itself does not wait for an answer.
function useFailures() {
  useEffect(() => {
    const said = (e: PromiseRejectionEvent) => { if (navigator.userActivation.isActive && e.reason instanceof Error) toastFn(e.reason.message) }
    window.addEventListener('unhandledrejection', said)
    return () => window.removeEventListener('unhandledrejection', said)
  }, [])
}

function ThreadWindow({ planId }: { planId: string }) {
  const ready = useStore((s) => s.ready)
  const settings = useStore((s) => s.settings)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [threadError, setThreadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useFailures()
  const plan = useStore((s) => (sessionId ? (s.plans[sessionId] ?? []).find((p) => p.id === planId) : undefined))
  const session = useStore((s) => s.sessions.find((x) => x.id === sessionId))
  const sysDark = useSystem('(prefers-color-scheme: dark)')
  const sysReduce = useSystem('(prefers-reduced-motion: reduce)')
  const sysContrast = useSystem('(prefers-contrast: more)')
  const { cls, style } = appearance(settings, sysDark, sysReduce, sysContrast)
  useEffect(() => { document.body.style.zoom = String((settings?.zoom ?? 100) / 100) }, [settings?.zoom])
  useEffect(() => {
    const off = window.relay.on((event) => {
      if (event.type !== 'open-session' && event.type !== 'open-thread') handleEvent(event)
    })
    let cancelled = false
    setThreadError('')
    setSessionId(null)
    void (async () => {
      try {
        const p = await loadDetachedThread(planId)
        if (cancelled) return
        if (!p) {
          setThreadError('This thread is no longer available.')
          return
        }
        setSessionId(p.sessionId)
        document.title = p.title
      } catch {
        if (!cancelled) setThreadError('Could not open this thread.')
      }
    })()
    return () => { cancelled = true; off() }
  }, [planId, attempt])
  return (
    <div className={`app ${cls}`} style={{ ...style, flexDirection: 'column' }}>
      <div className="drag" style={{ height: 30, flexShrink: 0 }} />
      {ready && session && plan ? <ThreadView session={session} plan={plan} inWindow /> : <div className="empty" role="status" style={{ margin: 'auto' }}>
        {threadError || (sessionId ? 'This thread is no longer available.' : 'Loading…')}
        {(threadError || sessionId) && <div className="empty-acts"><button type="button" className="btn" onClick={() => setAttempt(attempt + 1)}>Try again</button><button type="button" className="btn pr" onClick={() => void safe(api.call('menuBarOpen', { to: 'app' })).then(() => window.close())}>Open Thunder</button></div>}
      </div>}
      <Toast />
    </div>
  )
}

function MenuBarWindow() {
  const settings = useStore((s) => s.settings)
  const { cls, style } = appearance(settings, useSystem('(prefers-color-scheme: dark)'), useSystem('(prefers-reduced-motion: reduce)'), useSystem('(prefers-contrast: more)'))
  return <div className={`app mb-app ${cls}`} style={style}><MenuBarPanel /></div>
}

const lost = () => toastFn('Part of the window could not be shown.')
export function App() {
  if (window.location.hash === '#menubar') return <MenuBarWindow />
  const threadHash = /^#thread=([\w-]+)/.exec(window.location.hash)?.[1]
  if (threadHash) return <ThreadWindow planId={threadHash} />
  const chatId = /^#chat=([\w-]+)$/.exec(window.location.hash)?.[1]
  return <MainApp initialChatId={chatId} />
}

// With no chat to show, Home opens as soon as Thunder has looked for the last one.
function ToHome() {
  const landed = useStore((s) => s.landed)
  const [stuck, setStuck] = useState(false)
  const open = () => { setStuck(false); void newChat(null).then(() => setStuck(!getState().currentSessionId)) }
  useEffect(() => { if (landed) open() }, [landed])
  return <><div className="welcome-titlebar drag" />{stuck && <div className="empty" role="alert" style={{ margin: 'auto' }}>Could not open a new chat.<div className="empty-acts"><button type="button" className="btn pr" onClick={open}>Try again</button></div></div>}</>
}

function MainApp({ initialChatId }: { initialChatId?: string }) {
  const viewer = useStore((s) => s.viewer)
  const browsing = useStore((s) => s.browsing)
  const filing = useStore((s) => s.filing)
  const terming = useStore((s) => s.terming)
  const ready = useStore((s) => s.ready)
  const settings = useStore((s) => s.settings)
  const page = useStore((s) => s.page)
  const sidebarHidden = useStore((s) => s.sidebarHidden)
  const startError = useStore((s) => s.startError)
  const session = useStore((s) => s.sessions.find((x) => x.id === s.currentSessionId))
  const messages = useStore((s) => session ? s.messages[session.id] : undefined)
  const asked = useStore((s) => s.approvals.some((a) => a.sessionId === session?.id))
  const isHome = !!session && !session.projectId && !session.parentId && session.title === 'New chat' && session.status === 'idle' && !messages?.length && !asked
  const sysDark = useSystem('(prefers-color-scheme: dark)')
  const sysReduce = useSystem('(prefers-reduced-motion: reduce)')
  const sysContrast = useSystem('(prefers-contrast: more)')
  const { cls, style } = appearance(settings, sysDark, sysReduce, sysContrast)

  useFailures()
  useEffect(() => {
    const off = window.relay.on(handleEvent)
    void loadState(initialChatId).catch((e) => { if (!getState().ready) set({ startError: (e as Error).message }) })
    const onKey = (e: KeyboardEvent) => {
      const st = getState()
      if (!st.settings?.onboarded && !(e.metaKey && e.key === ',')) return
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open], .pop') || st.settingsOpen || st.palette || st.projectSettings) return
      if (e.metaKey && st.openPlanId && st.currentSessionId) {
        const plans = st.plans[st.currentSessionId] ?? []
        const plan = plans.find((p) => p.id === st.openPlanId)
        if (plan && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault()
          const list = orderedThreads(plans)
          const i = list.findIndex((p) => p.id === plan.id)
          const next = list[i + (e.key === 'ArrowUp' ? -1 : 1)]
          if (next) set({ openPlanId: next.id })
          return
        }
        if (plan && e.altKey && e.key === 'Enter') {
          e.preventDefault()
          void api.call('updateThread', plan.id, { resolved: !plan.resolvedAt }).then(() => toastFn(plan.resolvedAt ? 'Thread reopened' : 'Thread resolved'))
          return
        }
        if (plan && !e.altKey && e.key.toLowerCase() === 'l') {
          e.preventDefault()
          void api.call('threadLink', plan.id).then((l) => api.call('copyText', l)).then(() => toastFn('Link copied'))
          return
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && st.page === 'chat') {
        const plan = st.currentSessionId ? (st.plans[st.currentSessionId] ?? []).find((p) => p.status === 'draft' && p.id === st.openPlanId) : null
        if (plan) approveDraft(plan.id)
        return
      }
      if (e.metaKey && e.key === '[') {
        e.preventDefault()
        goBack()
        return
      }
      if (e.metaKey && e.key === ']') {
        e.preventDefault()
        goForward()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault()
        set({ settingsOpen: true })
        return
      }
      const jump = e.metaKey && !e.altKey && !e.shiftKey && !e.ctrlKey ? PAGES[Number(e.key) - 1] : undefined
      if (jump) {
        e.preventDefault()
        // Fields that save when you leave them get the chance to.
        if (jump.id !== getState().page) (document.activeElement as HTMLElement | null)?.blur()
        openPage(jump.id)
        return
      }
      if (e.metaKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        set({ sidebarHidden: !getState().sidebarHidden })
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        set({ palette: true })
        return
      }
      if ((e.target as HTMLElement)?.closest('button, [role="grid"]') || !st.settings?.singleKey || e.metaKey || e.ctrlKey || e.altKey || st.palette || st.settingsOpen) return
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.tagName === 'SELECT')) return
      if (e.key === '/') {
        e.preventDefault()
        set({ palette: true })
        return
      }
      if (e.key.length === 1 && /\S/.test(e.key)) {
        const box = document.getElementById('composer') as HTMLTextAreaElement | null
        if (box) box.focus()
      }
    }
    const seen = () => { if (document.hasFocus()) noteSeen() }
    const seenTimer = setInterval(seen, 60_000)
    window.addEventListener('blur', noteSeen)
    window.addEventListener('pagehide', seen)
    const onStorage = (e: StorageEvent) => readStored(e.key)
    window.addEventListener('storage', onStorage)
    window.addEventListener('keydown', onKey)
    let wide = window.innerWidth >= 1180
    const layout = new ResizeObserver(([entry]) => {
      const now = entry.contentRect.width >= 1180
      if (wide && !now) set({ pane: null })
      wide = now
    })
    layout.observe(document.body)
    return () => {
      off()
      clearInterval(seenTimer)
      window.removeEventListener('blur', noteSeen)
      window.removeEventListener('pagehide', seen)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('keydown', onKey)
      layout.disconnect()
    }
  }, [])

  const curId = useStore((s) => s.currentSessionId)
  const settingsOpen = useStore((s) => s.settingsOpen)
  const planIdNow = useStore((s) => s.openPlanId)
  const cb = useStore((s) => s.canBack)
  const cf = useStore((s) => s.canForward)
  useEffect(() => { syncMenuState() }, [curId, planIdNow, cb, cf, isHome])

  useEffect(() => {
    document.documentElement.style.colorScheme = cls.startsWith('lt') ? 'light' : 'dark'
    ;(document.body.style as any).zoom = settings ? String(settings.zoom / 100) : '1'
  }, [cls, settings?.zoom])

  if (!ready || !settings) return (
    <div className={`app ${cls}`} style={{ ...style, alignItems: 'center', justifyContent: 'center', color: 'var(--tx3)' }}>
      {startError ? <div className="empty" role="alert">Thunder could not start. {startError}<div className="empty-acts"><button type="button" className="btn pr" onClick={() => location.reload()}>Try again</button></div></div> : 'Starting Thunder…'}
    </div>
  )

  if (!settings.onboarded)
    return (
      <div className={`app ${cls}`} style={style}>
        <Onboarding />
        <SettingsModal />
        <Toast />
        <CheckupNote />
      </div>
    )

  return (
    <div className={`app ${cls}`} style={style}>
      {!sidebarHidden && <Contain name="The sidebar" at={`${page}:${curId}`}><Sidebar /></Contain>}
      <main className={sidebarHidden ? 'without-sidebar' : ''} style={{ flexGrow: 1, minWidth: 0, display: 'flex', borderLeft: '1px solid var(--ln)' }}>
        <div style={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <Contain name="This page" at={`${page}:${curId}`}>
          {page === 'extensions' && <ConnectorsPage />}
          {page === 'usage' && <UsagePage />}
          {page === 'projects' && <RiverPage />}
          {(page === 'dia' || page === 'dia-ai') && <DiaPage key={page} daily={page === 'dia-ai'} />}
          {page === 'review' && <CodeReviewPage />}
          {isTaxilaTab(page) && <TaxilaPage tab={page} />}
          {page === 'chat' && (session ? isHome ? <Home key={session.id} session={session} /> : <ChatView key={session.id} session={session} /> : (
            <ToHome />
          ))}
          {page === 'chat' && session && !isHome && <ChatNotice id={session.id} archived={session.archived} />}
          </Contain>
        </div>
        <Contain name="This panel" at={`${page}:${curId}:${!!viewer}:${terming}:${filing}:${browsing}`}>{viewer ? <FileViewer /> : page === 'chat' && (terming && session && !isHome ? <TermPane key={session.id} session={session} /> : filing && session && !session.projectId ? <FilesPane key={session.id} session={session} /> : browsing ? <BrowserPane /> : session && !isHome && <Pane key={session.id} session={session} />)}</Contain>
      </main>
      <Contain name="" at={page} quiet={lost}><SharedMemory /></Contain>
      <Contain name="" at={page} quiet={lost}><SkillCreator /></Contain>
      <Contain name="" at={page} quiet={lost}><Palette /></Contain>
      <Contain name="" at={settingsOpen} quiet={() => { lost(); set({ settingsOpen: false }) }}><SettingsModal /></Contain>
      <Contain name="" at={page} quiet={lost}><ProjectSettings /></Contain>
      <Contain name="" at={page} quiet={lost}><TitleNav /></Contain>
      <Contain name="" at={page} quiet={lost}><Toast /></Contain>
    </div>
  )
}
