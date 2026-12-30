import { Modal } from './Modal'
import { dollars, spendTip } from '../../shared/prices'
import { share } from './UsagePopover'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { DiaUsage } from './Dia'
import { reviewLinks } from '../../shared/reviewDiff'
import { I } from './icons'
import { ProviderCard } from './Providers'
import { TimeField } from './When'
import { Dropdown } from './Dropdown'
import { modelOptions, EFFORT_OPTIONS } from './Settings'
import { useOpener } from './useOpener'
import { api, getState, newChat, openProject, openSession, safe, set, useStore, useKept } from './store'
import type { Effort, OrchestratorMode, Session } from '../../shared/types'

function Page({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <header className="drag page-title" style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 16px 0 24px', gap: 8 }}>
        <span style={{ fontWeight: 600, flexGrow: 1 }}>{title}</span>
        <span className="nodrag">{action}</span>
      </header>
      <div className="scroll" style={{ flexGrow: 1, minHeight: 0, display: 'flex', justifyContent: 'center', padding: '8px 24px 40px' }}>
        <div style={{ width: '100%', maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 22 }}>{children}</div>
      </div>
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: 14.5 }}>{title}</div>
        {hint && <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>{hint}</div>}
      </div>
      {children}
    </section>
  )
}

export function UsagePage() {
  const [r, setR] = useState<Awaited<ReturnType<typeof api.call<'usage'>>> | null>(null)
  const [failed, setFailed] = useState(false)
  const load = () => { setFailed(false); void api.call('usage').then(setR, () => setFailed(true)) }
  useEffect(load, [])
  const total = Object.values(r?.spend ?? {}).reduce((a, x) => a + x.usd, 0)
  const catalog = useStore((s) => s.catalog)
  return (
    <Page title="Usage, last 7 days">
      <DiaUsage />
      {r && r.savedVsHeavy !== null && (
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 22, fontWeight: 650 }}>{Math.round(r.savedVsHeavy * 100)}% less</div>
          <div style={{ color: 'var(--tx3)', fontSize: 13 }}>than running the same steps on the heaviest model, in heavy-model token equivalents. An estimate from API price ratios, not a measurement of your plan limits.</div>
        </div>
      )}
      <Section title="By model" hint="At public API prices, not a bill">
        {!r?.rows.length && <div role="status" style={{ color: 'var(--tx3)', fontSize: 13 }}>{failed ? <>Could not read your usage. <button type="button" className="btn sm" onClick={load}>Try again</button></> : r ? <>No runs yet. <button type="button" className="btn sm" onClick={() => void newChat(null)}>Start a chat</button></> : 'Adding it up…'}</div>}
        {r?.rows.map((x) => (
          <div key={`${x.engine}-${x.model}`} className="row">
            <span className="dot" style={{ background: x.engine === 'claude' ? 'var(--cl)' : 'var(--cx)' }} />
            <span style={{ flexGrow: 1 }}>{catalog.find((m) => m.id === x.model)?.label ?? x.model} <span style={{ color: 'var(--tx3)', fontSize: 12 }}>· {x.tier}</span></span>
            <span style={{ fontSize: 12.5, color: 'var(--tx2)', width: 90, textAlign: 'right' }}>{x.runs} runs</span>
            <span style={{ fontSize: 12.5, color: 'var(--tx2)', width: 120, textAlign: 'right' }} title={r.spend[`${x.engine}-${x.model}`] && spendTip(r.spend[`${x.engine}-${x.model}`])}>{r.spend[`${x.engine}-${x.model}`] && dollars(r.spend[`${x.engine}-${x.model}`])}</span>
            <span style={{ fontSize: 12.5, width: 80, textAlign: 'right' }}>{share(r.spend[`${x.engine}-${x.model}`]?.usd ?? 0, total)}</span>
          </div>
        ))}
      </Section>
    </Page>
  )
}

export function Onboarding() {
  const engines = useStore((s) => s.engines)
  const project = useStore((s) => s.projects.find((p) => p.id === s.currentProjectId))
  const [pending, setPending] = useState<'check' | 'folder' | 'start' | null>(null)
  const claude = engines.find((e) => e.engine === 'claude')
  const codex = engines.find((e) => e.engine === 'codex')
  const anyReady = !!(claude?.signedIn || codex?.signedIn)
  const start = async (local = false) => {
    setPending('start')
    try {
      if (!local && !getState().currentSessionId) await safe(newChat(null))
      await api.call('saveSettings', { onboarded: true })
      if (local) set({ settingsOpen: true, settingsTab: 'local-models' })
    } finally {
      setPending(null)
    }
  }
  return (
    <main className="welcome">
      <div className="welcome-titlebar drag" />
      <div className="welcome-scroll scroll">
        <div className="welcome-content">
          <header className="welcome-heading">
            <I n="logo" s={68} />
            <h1>Welcome to Thunder</h1>
            <p>Work with Claude Code and Codex in one place using your existing Claude or ChatGPT plan.</p>
          </header>
          <section className="welcome-accounts" aria-labelledby="welcome-accounts-title">
            <div className="welcome-section-heading">
              <div>
                <h2 id="welcome-accounts-title">{anyReady ? 'Providers' : 'Connect a provider'}</h2>
                {!anyReady && <p>Sign in to either provider, or use local models without an account.</p>}
              </div>
              <button type="button" className="btn gh" disabled={!!pending} onClick={async () => {
                setPending('check')
                try { await safe(api.call('refreshEngines')) } finally { setPending(null) }
              }}><I n="refresh" />{pending === 'check' ? 'Checking…' : 'Check again'}</button>
            </div>
            <div className="welcome-providers" aria-busy={pending === 'check'}>
              <ProviderCard e={claude} setup />
              <ProviderCard e={codex} setup />
            </div>
          </section>
          <div className="welcome-project">
            <span className="surface-icon"><I n="folder" s={19} /></span>
            <div className="welcome-project-info">
              <strong>{project ? project.name : 'Open a project'}</strong>
              <p title={project?.path}>{project ? project.path.replace(/^\/Users\/[^/]+/, '~') : 'Optional. Choose a folder for your first chat.'}</p>
            </div>
            <button type="button" className="btn" disabled={!!pending} onClick={async () => {
              setPending('folder')
              try { await safe(openProject()) } finally { setPending(null) }
            }}>{project ? 'Change folder' : 'Choose folder'}</button>
          </div>
          <footer className="welcome-footer">
            <p role="status">{anyReady ? 'Ready to start your first chat.' : 'Sign in above to start, or use local models without an account.'}</p>
            <button type="button" className="btn" disabled={!!pending} onClick={() => void safe(api.call('backupOpen')).then((r) => { if (r) return safe(api.call('backupRestore', false)) })}>Restore a backup</button>
            <button type="button" className="btn" disabled={!!pending} onClick={() => void safe(start(true))}>Use Local Models</button>
            <button type="button" className="btn pr" disabled={!anyReady || !!pending} title={anyReady ? undefined : 'Sign in to Claude or ChatGPT first, or use local models'} onClick={() => void start()}>{pending === 'start' ? 'Starting…' : 'Start'}<I n="chevr" s={16} /></button>
          </footer>
        </div>
      </div>
    </main>
  )
}

export function Palette() {
  const open = useStore((s) => s.palette)
  return open ? <ChatSearch /> : null
}

function ChatSearch() {
  const sessions = useStore((s) => s.sessions)
  const projects = useStore((s) => s.projects)
  const currentId = useStore((s) => s.page === 'chat' ? s.currentSessionId : null)
  const current = sessions.find((s) => s.id === currentId)
  const messages = useStore((s) => currentId ? s.messages[currentId] : undefined)
  const [q, setQ] = useState('')
  const [result, setResult] = useState<Session[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const query = q.trim()
  const outline = !!current && /^(outline|conversation outline)$/i.test(query)
  const archive = !outline && /^archived( chats)?$/i.test(query)
  const prompts = messages?.filter((m) => m.role === 'user' && !(current?.projectId && (m.meta?.steer || m.meta?.planId))) ?? []
  const updateQuery = (value: string) => {
    if (value.trim() !== query) setResult(null)
    setQ(value)
  }

  useEffect(() => {
    if (!query || outline) return
    let stale = false
    const t = setTimeout(() => {
      const words = archive ? {} : { search: query }
      void Promise.all([archive ? [] : api.call('sessions', words), api.call('sessions', { ...words, archived: true })]).then((both) => both.flat()).then(
        (matches) => { if (!stale) setResult(matches) },
        () => { if (!stale) setResult('error') }
      )
    }, 120)
    return () => { stale = true; clearTimeout(t) }
  }, [query, outline, attempt])

  const hits = query ? Array.isArray(result) ? result.slice(0, 30) : [] : sessions.filter((s) => !s.parentId && !s.archived && (s.id !== getState().homeId || s.title !== 'New chat')).slice(0, 20)
  const close = () => set({ palette: false })
  const link = /pull\/\d+/.test(query) ? reviewLinks(query).urls : []
  const review = async () => {
    close()
    const started = await safe(link.length === 1 ? api.call('crStart', link[0]!) : api.call('crStartMany', link))
    if (started) set({ page: 'review', reviewId: started.id })
  }
  const navigate = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[data-search-result]') ?? [])]
    const fromInput = e.target === input.current
    const index = buttons.findIndex((button) => button === e.target)
    if (!fromInput && index < 0) return
    if (e.key === 'Enter' && fromInput) {
      const first = list.current?.querySelector<HTMLButtonElement>('[data-chat-result]') ?? buttons[0]
      if (first) { e.preventDefault(); first.click() }
      return
    }
    let next: HTMLElement | null | undefined
    if (e.key === 'ArrowDown') next = buttons[index + 1]
    if (e.key === 'ArrowUp') next = fromInput ? buttons.at(-1) : buttons[index - 1] ?? input.current
    if (!fromInput && e.key === 'Home') next = buttons[0]
    if (!fromInput && e.key === 'End') next = buttons.at(-1)
    if (next) { e.preventDefault(); next.focus() }
  }

  const status = outline ? (prompts.length ? '' : 'No messages to outline yet.')
    : !query ? (hits.length ? 'Recent chats' : 'No recent chats yet.')
    : result === null ? 'Searching chats…'
    : result === 'error' ? 'Couldn’t search chats.'
    : hits.length === 0 ? archive ? 'No archived chats.' : 'No chats match your search.'
    : `${result.length > hits.length ? `First ${hits.length} of ${result.length}` : hits.length} ${result.length === 1 ? 'result' : 'results'}`

  return (
    <Modal label="Search chats" close={close} search>
      <div className="card rise chat-search" onKeyDown={navigate}>
        <div className="chat-search-input">
          <I n="search" />
          <input ref={input} autoFocus aria-label="Search chats" placeholder="Search chats, or paste a pull request link" value={q} onChange={(e) => updateQuery(e.target.value)} />
          {q && <button type="button" className="ib sm" aria-label="Clear search" title="Clear search" onClick={() => { updateQuery(''); input.current?.focus() }}><I n="x" s={14} /></button>}
        </div>
        <div ref={list} className="scroll chat-search-results">
          {!query && current && <button type="button" className="si" data-search-result onClick={() => { updateQuery('outline'); input.current?.focus() }}><I n="threads" /><span className="tx">Conversation outline</span><I n="chevr" s={14} /></button>}
          {!query && <button type="button" className="si" data-search-result onClick={() => { updateQuery('archived'); input.current?.focus() }}><I n="archive" /><span className="tx">Archived chats</span><I n="chevr" s={14} /></button>}
          {link.length > 0 && <button type="button" className="si" data-search-result data-chat-result onClick={() => void review()}><I n="pr" /><span className="tx">Review {link.length === 1 ? 'this pull request' : `these ${link.length} pull requests`}</span><span className="chat-search-project">{link.map((u) => u.split('/').slice(4).join(' ').replace(' pull ', ' #')).join(', ')}</span></button>}
          {!link.length && <div className="chat-search-status" role="status">{status}</div>}
          {Array.isArray(result) && !hits.length && !link.length && !archive && !outline && query && <button type="button" className="si" data-search-result onClick={() => { close(); void newChat(null).then(() => { const id = getState().currentSessionId; if (id) set((s) => ({ drafts: { ...s.drafts, [id]: q.trim() } })) }) }}><I n="plus" /><span className="tx">Ask “{query}” in a new chat</span></button>}
          {result === 'error' && !outline && <button type="button" className="btn gh" onClick={() => { setResult(null); setAttempt(attempt + 1); input.current?.focus() }}>Retry search</button>}
          {outline ? prompts.map((m) => (
            <button key={m.id} type="button" className="si" data-search-result onClick={() => set({ palette: false, messageJump: m.id })}>
              <I n="chevr" /><span className="tx">{m.content.replace(/\s+/g, ' ').trim() || 'Message'}</span><time dateTime={new Date(m.createdAt).toISOString()}>{new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
            </button>
          )) : hits.map((s) => {
            const project = projects.find((p) => p.id === s.projectId)
            return <button key={s.id} type="button" className="si" data-search-result data-chat-result onClick={() => { void openSession(s.id); close() }}>
              <I n={s.archived ? 'archive' : project ? 'folder' : 'threads'} /><span className="tx">{s.title}</span>{s.archived && <span className="chat-search-project">Archived</span>}{project && <span className="chat-search-project" title={project.name}>{project.name}</span>}
            </button>
          })}
        </div>
        <div className="chat-search-keys">
          <span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> Open</span>
          <span className="chat-search-dismiss"><kbd>esc</kbd><button type="button" className="ib sm" onClick={close} aria-label="Close search" aria-keyshortcuts="Escape">Close</button></span>
        </div>
      </div>
    </Modal>
  )
}
