import { useEffect, useState } from 'react'
import { Sidebar } from './Sidebar'
import { ChatView, Home } from './Chat'
import { Pane } from './Pane'
import { ExtensionsPage, Onboarding, Palette, ProjectsPage, SettingsPage, UsagePage } from './Pages'
import { api, getState, handleEvent, loadState, useStore } from './store'

function useTheme(theme: string | undefined): string {
  const [sys, setSys] = useState(window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const fn = () => setSys(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [])
  if (theme === 'light') return 'lt'
  if (theme === 'system') return sys ? 'dk' : 'lt'
  return 'dk'
}

export function App() {
  const ready = useStore((s) => s.ready)
  const settings = useStore((s) => s.settings)
  const page = useStore((s) => s.page)
  const toast = useStore((s) => s.toast)
  const sessionId = useStore((s) => s.currentSessionId)
  const session = useStore((s) => s.sessions.find((x) => x.id === s.currentSessionId))
  const theme = useTheme(settings?.theme)

  useEffect(() => {
    const off = window.relay.on(handleEvent)
    void loadState()
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const st = getState()
        const plan = st.currentSessionId ? (st.plans[st.currentSessionId] ?? []).find((p) => p.status === 'draft') : null
        if (plan) void api.call('approvePlan', plan.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  useEffect(() => {
    document.documentElement.style.colorScheme = theme === 'lt' ? 'light' : 'dark'
  }, [theme])

  if (!ready || !settings) return <div className={`app ${theme}`} style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--tx3)' }}>Starting Relay…</div>

  if (!settings.onboarded)
    return (
      <div className={`app ${theme}`}>
        <Onboarding />
        {toast && <div className="toast rise">{toast}</div>}
      </div>
    )

  return (
    <div className={`app ${theme}`}>
      <Sidebar />
      <main style={{ flexGrow: 1, minWidth: 0, display: 'flex', borderLeft: '1px solid var(--ln)' }}>
        <div style={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {page === 'settings' && <SettingsPage />}
          {page === 'extensions' && <ExtensionsPage />}
          {page === 'usage' && <UsagePage />}
          {page === 'projects' && <ProjectsPage />}
          {page === 'chat' && (session ? <ChatView key={session.id} session={session} /> : sessionId ? null : <Home />)}
        </div>
        {page === 'chat' && session && <Pane session={session} />}
      </main>
      <Palette />
      {toast && <div className="toast rise" role="status">{toast}</div>}
    </div>
  )
}
