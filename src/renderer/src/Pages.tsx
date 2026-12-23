import { Modal } from './Modal'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { DiaUsage } from './Dia'
import { I } from './icons'
import { ProviderCard } from './Providers'
import { Dropdown } from './Dropdown'
import { SearchField } from './SearchField'
import { modelOptions, EFFORT_OPTIONS } from './Settings'
import { api, getState, newChat, openProjectChat, openProject, openSession, safe, set, useStore } from './store'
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
  useEffect(() => void api.call('usage').then(setR), [])
  const total = r?.rows.reduce((a, x) => a + x.heavyEq, 0) ?? 0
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
      <Section title="By model">
        {!r?.rows.length && <div style={{ color: 'var(--tx3)', fontSize: 13 }}>No runs yet.</div>}
        {r?.rows.map((x) => (
          <div key={`${x.engine}-${x.model}`} className="row">
            <span className="dot" style={{ background: x.engine === 'claude' ? 'var(--cl)' : 'var(--cx)' }} />
            <span style={{ flexGrow: 1 }}>{catalog.find((m) => m.id === x.model)?.label ?? x.model} <span style={{ color: 'var(--tx3)', fontSize: 12 }}>· {x.tier}</span></span>
            <span style={{ fontSize: 12.5, color: 'var(--tx2)', width: 90, textAlign: 'right' }}>{x.runs} runs</span>
            <span style={{ fontSize: 12.5, color: 'var(--tx2)', width: 120, textAlign: 'right' }}>{Math.round(x.tokens / 1000)}k tokens</span>
            <span style={{ fontSize: 12.5, width: 80, textAlign: 'right' }}>{total ? Math.round((x.heavyEq / total) * 100) : 0}%</span>
          </div>
        ))}
      </Section>
    </Page>
  )
}

function NewProjectModal({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [instructions, setInstructions] = useState('')
  const [paths, setPaths] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const add = async () => {
    const picked = (await safe(api.call('pickProjectContext'))) ?? []
    setPaths((p) => [...new Set([...p, ...picked])])
    if (!name.trim() && picked[0]) setName(picked[0].split('/').filter(Boolean).pop() ?? '')
  }
  const create = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    const p = await safe(api.call('createProject', { name: name.trim(), instructions, paths }))
    setBusy(false)
    if (!p) return
    set((st) => ({ projects: [p, ...st.projects.filter((x) => x.id !== p.id)] }))
    close()
    void openProjectChat(p.id)
  }
  return (
    <Modal label="New project" close={close}>
      <form className="modal np-modal" onSubmit={(e) => { e.preventDefault(); void create() }}>
        <div className="np-head"><h2>New project</h2><button type="button" className="ib" aria-label="Close" onClick={close}><I n="x" /></button></div>
        <label className="np-field">
          <span>Name</span>
          <input className="inp" autoFocus required maxLength={80} placeholder="e.g. Checkout redesign" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="np-field">
          <span>Instructions <em>optional</em></span>
          <textarea className="inp" rows={4} placeholder="Goals, conventions or anything models should know in every chat of this project" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </label>
        <div className="np-field">
          <span>Context <em>folders and files</em></span>
          <div className="np-ctx">
            {paths.map((p, i) => (
              <div key={p} className="np-item">
                <I n={/\.[a-z0-9]{1,6}$/i.test(p) ? 'doc' : 'folder'} s={14} />
                <span className="mono" title={p}>{p.replace(/^\/Users\/[^/]+/, '~')}</span>
                {i === 0 && !/\.[a-z0-9]{1,6}$/i.test(p) && <small>working folder</small>}
                <button type="button" className="ib sm" aria-label={'Remove ' + p} onClick={() => setPaths(paths.filter((x) => x !== p))}><I n="x" s={12} /></button>
              </div>
            ))}
            <button type="button" className="btn gh sm" onClick={() => void add()}><I n="plus" />Add folders or files</button>
          </div>
          {!paths.length && <small className="np-hint">Without a folder, Thunder creates one in Documents › Thunder › Projects.</small>}
        </div>
        <div className="np-foot">
          <button type="button" className="btn gh" onClick={close}>Cancel</button>
          <button type="submit" className="btn pr" disabled={!name.trim() || busy}>{busy ? 'Creating…' : 'Create project'}</button>
        </div>
      </form>
    </Modal>
  )
}

export function ProjectsPage() {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const visible = projects.filter((p) => p.name.toLowerCase().includes(query) || p.path.toLowerCase().includes(query))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt)
  const chatCounts = new Map<string, number>()
  for (const session of sessions) {
    if (session.projectId) chatCounts.set(session.projectId, (chatCounts.get(session.projectId) ?? 0) + 1)
  }
  return (
    <Page title="Projects" action={<button type="button" className="btn pr" aria-label="New project" onClick={() => setCreating(true)}><I n="plus" />New</button>}>
      {creating && <NewProjectModal close={() => setCreating(false)} />}
      {projects.length === 0 && <div className="empty">No projects yet. Choose New to create one with its own instructions and context.</div>}
      {projects.length > 0 && <div className="project-catalog">
        <div className="project-catalog-tools">
          <SearchField label="Search projects" value={search} onChange={setSearch} />
          <span role="status">{query ? `${visible.length} of ${projects.length}` : `${projects.length} project${projects.length === 1 ? '' : 's'}`}</span>
        </div>
        {visible.length === 0 ? <div className="empty">No projects match your search.</div> : <div className="card project-list">
          {visible.map((p) => (
            <div key={p.id} className="project-list-row">
              <button type="button" className="project-list-open" title={p.path} onClick={() => void openProjectChat(p.id)}>
                <span className="bi" aria-hidden="true">{p.name.slice(0, 2).toUpperCase()}</span>
                <span className="project-list-name"><strong>{p.name}</strong><span className="mono">{p.path.replace(/^\/Users\/[^/]+/, '~')}</span></span>
              </button>
              <span className="project-list-count">{chatCounts.get(p.id) ?? 0} {chatCounts.get(p.id) === 1 ? 'chat' : 'chats'}</span>
              <div className="project-list-actions">
                <button type="button" className="ib" title={p.pinned ? 'Unpin project' : 'Pin project'} aria-label={`Pin ${p.name}`} aria-pressed={p.pinned} onClick={async (e) => {
                  const button = e.currentTarget
                  if (await safe(api.call('updateProject', p.id, { pinned: !p.pinned })) === null) return
                  const keepFocus = document.activeElement === button
                  set((st) => ({ projects: st.projects.map((x) => x.id === p.id ? { ...x, pinned: !p.pinned } : x) }))
                  if (keepFocus) requestAnimationFrame(() => { if (document.activeElement === document.body) button.focus() })
                }}><I n="pin" s={14} /></button>
                <button type="button" className="ib" title="New chat" aria-label="New chat" onClick={() => void newChat(p.id)}><I n="plus" s={14} /></button>
                <button type="button" className="ib" title="Remove from Thunder" aria-label="Remove from Thunder" onClick={() => { if (confirm(`Remove ${p.name} from Thunder? Files stay on disk.`)) void safe(api.call('removeProject', p.id)).then((result) => { if (result !== null) set((st) => ({ projects: st.projects.filter((x) => x.id !== p.id) })) }) }}><I n="trash" s={14} /></button>
              </div>
            </div>
          ))}
        </div>}
      </div>}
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
            <p role="status">{anyReady ? 'Ready to start your first chat.' : 'No subscription is required for local models.'}</p>
            <button type="button" className="btn" disabled={!!pending} onClick={() => void safe(start(true))}>Use Local Models</button>
            <button type="button" className="btn pr" disabled={!anyReady || !!pending} onClick={() => void start()}>{pending === 'start' ? 'Starting…' : 'Start'}<I n="chevr" s={16} /></button>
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
  const prompts = messages?.filter((m) => m.role === 'user' && !(current?.projectId && (m.meta?.steer || m.meta?.planId))) ?? []
  const updateQuery = (value: string) => {
    if (value.trim() !== query) setResult(null)
    setQ(value)
  }

  useEffect(() => {
    if (!query || outline) return
    let stale = false
    const t = setTimeout(() => {
      void api.call('sessions', { search: query }).then(
        (matches) => { if (!stale) setResult(matches) },
        () => { if (!stale) setResult('error') }
      )
    }, 120)
    return () => { stale = true; clearTimeout(t) }
  }, [query, outline, attempt])

  const hits = query ? Array.isArray(result) ? result.slice(0, 30) : [] : sessions.filter((s) => !s.parentId).slice(0, 20)
  const close = () => set({ palette: false })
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
    : hits.length === 0 ? 'No chats match your search.'
    : `${result.length > hits.length ? `First ${hits.length} of ${result.length}` : hits.length} ${result.length === 1 ? 'result' : 'results'}`

  return (
    <Modal label="Search chats" close={close} search>
      <div className="card rise chat-search" onKeyDown={navigate}>
        <div className="chat-search-input">
          <I n="search" />
          <input ref={input} autoFocus aria-label="Search chats" placeholder="Search chats and messages" value={q} onChange={(e) => updateQuery(e.target.value)} />
          {q && <button type="button" className="ib sm" aria-label="Clear search" title="Clear search" onClick={() => { updateQuery(''); input.current?.focus() }}><I n="x" s={14} /></button>}
        </div>
        <div ref={list} className="scroll chat-search-results">
          {!query && current && <button type="button" className="si" data-search-result onClick={() => { updateQuery('outline'); input.current?.focus() }}><I n="threads" /><span className="tx">Conversation outline</span><I n="chevr" s={14} /></button>}
          <div className="chat-search-status" role="status">{status}</div>
          {result === 'error' && !outline && <button type="button" className="btn gh" onClick={() => { setResult(null); setAttempt(attempt + 1); input.current?.focus() }}>Retry search</button>}
          {outline ? prompts.map((m) => (
            <button key={m.id} type="button" className="si" data-search-result onClick={() => set({ palette: false, messageJump: m.id })}>
              <I n="chevr" /><span className="tx">{m.content.replace(/\s+/g, ' ').trim() || 'Message'}</span><time dateTime={new Date(m.createdAt).toISOString()}>{new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
            </button>
          )) : hits.map((s) => {
            const project = projects.find((p) => p.id === s.projectId)
            return <button key={s.id} type="button" className="si" data-search-result data-chat-result onClick={() => { void openSession(s.id); close() }}>
              <I n={project ? 'folder' : 'threads'} /><span className="tx">{s.title}</span>{project && <span className="chat-search-project" title={project.name}>{project.name}</span>}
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

export function ScheduledTasks() {
  const schedules = useStore((s) => s.schedules)
  const projects = useStore((s) => s.projects)
  const catalog = useStore((s) => s.catalog)
  const blank = { title: '', prompt: '', projectId: null as string | null, model: catalog.find((m) => m.tier === 'light')?.id ?? 'haiku', effort: 'low' as Effort, every: 'daily' as const, time: '09:00', mode: 'auto' as OrchestratorMode }
  const [draft, setDraft] = useState<(Omit<typeof blank, 'every'> & { every: 'daily' | 'weekdays' | 'hourly'; id?: string }) | null>(null)
  return (
    <>
      <div className="taxila-tools">
        <span>Scheduled tasks run while Thunder is open.</span>
        <button type="button" className="btn" onClick={() => setDraft(blank)}><I n="plus" />New task</button>
      </div>
      {draft && (
        <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input className="inp" aria-label="Task name" placeholder="Name, e.g. Daily Slack digest" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea className="inp" style={{ height: 80, padding: 8 }} aria-label="Task instructions" placeholder="What should run, e.g. Summarise unread messages in #eng-updates" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Dropdown label="How often" value={draft.every} onChange={(every) => setDraft({ ...draft, every: every as any })} options={[{ value: 'hourly', label: 'Every hour' }, { value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Weekdays' }]} />
            <input className="inp" style={{ width: 100 }} type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} aria-label="Time" />
            <Dropdown label="Project" value={draft.projectId ?? ''} onChange={(v) => setDraft({ ...draft, projectId: v || null })} options={[{ value: '', label: 'No project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
            <Dropdown label="Model" value={draft.model} onChange={(model) => setDraft({ ...draft, model })} options={modelOptions(catalog)} />
            <Dropdown label="Effort" value={draft.effort} onChange={(effort) => setDraft({ ...draft, effort })} options={EFFORT_OPTIONS} />
            <div style={{ flexGrow: 1 }} />
            <button type="button" className="btn gh" onClick={() => setDraft(null)}>Cancel</button>
            <button type="button" className="btn pr" disabled={!draft.prompt.trim() || !draft.time} onClick={() => void safe(api.call('saveSchedule', { ...draft, title: draft.title || undefined })).then((r) => { if (r) setDraft(null) })}>Save</button>
          </div>
        </div>
      )}
      {schedules.length === 0 && !draft && <div className="empty">No scheduled tasks yet.</div>}
      {schedules.map((t) => (
        <div key={t.id} className="row">
          <I n="scheduled" s={18} style={{ color: t.enabled ? 'var(--ac)' : 'var(--tx3)' }} />
          <div style={{ flexGrow: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5 }}>{t.title}</div>
            <div style={{ fontSize: 12, color: 'var(--tx3)' }}>{t.every === 'hourly' ? `Hourly at :${t.time.split(':')[1]}` : `${t.every === 'weekdays' ? 'Weekdays' : 'Daily'} at ${t.time}`} · {catalog.find((m) => m.id === t.model)?.label ?? t.model}{t.nextRun ? ` · next ${new Date(t.nextRun).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}{t.lastRun ? ` · last ${new Date(t.lastRun).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}{t.lastOutcome === 'failed' || t.lastOutcome === 'skipped' ? <span style={{ color: t.lastOutcome === 'failed' ? 'var(--bd)' : 'var(--wn)' }} title={t.lastError ?? ''}> · {t.lastOutcome === 'failed' ? 'last run failed' : 'last run skipped'}</span> : null}{t.pausedReason ? <span style={{ color: 'var(--wn)' }}> · paused: {t.pausedReason}</span> : null}</div>
          </div>
          <button className="ib" title="Edit task" aria-label="Edit task" onClick={() => setDraft(t)}><I n="edit" /></button>
          <label className="sw" aria-label={`Enable ${t.title}`}><input type="checkbox" checked={t.enabled} onChange={(e) => void safe(api.call('saveSchedule', { ...t, enabled: e.target.checked }))} /><span className="tr"><span className="kn" /></span></label>
          <button type="button" className="ib" title="Run now" aria-label="Run now" onClick={() => void safe(api.call('runSchedule', t.id))}><I n="play" s={16} /></button>
          {t.sessionId && <button type="button" className="ib" title="Open chat" aria-label="Open chat" onClick={() => void openSession(t.sessionId)}><I n="chevr" s={16} /></button>}
          <button type="button" className="ib" title="Delete" aria-label="Delete" onClick={() => { if (confirm(`Delete “${t.title}”?`)) void safe(api.call('deleteSchedule', t.id)) }}><I n="trash" s={16} /></button>
        </div>
      ))}
    </>
  )
}
