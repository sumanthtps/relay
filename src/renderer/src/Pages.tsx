import { useEffect, useState, type ReactNode } from 'react'
import { I, ConnectorIcon } from './icons'
import { ProviderCard } from './Providers'
import { Dropdown } from './Dropdown'
import { modelOptions, EFFORT_OPTIONS } from './Settings'
import { Markdown } from './md'
import { PathLabel } from './files'
import { api, getState, newChat, openProjectChat, openProject, openSession, safe, set, toast, useStore } from './store'
import type { Effort, EngineId, OrchestratorMode, Settings, SubtaskKind } from '../../shared/types'
import type { RoutingRule } from '../../core/router'

function Page({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <header className="drag" style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 16px 0 24px', gap: 8 }}>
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

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="row" style={{ padding: '10px 2px' }}>
      <div style={{ flexGrow: 1 }}>
        <div style={{ fontSize: 13.5 }}>{label}</div>
        {hint && <div style={{ fontSize: 12, color: 'var(--tx3)' }}>{hint}</div>}
      </div>
      {children}
    </div>
  )
}

const KINDS: SubtaskKind[] = ['connector_read', 'connector_write', 'search_code', 'summarize', 'extract', 'edit_small', 'edit_multi', 'refactor', 'debug_hard', 'test_write', 'docs', 'review', 'answer']
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export function ExtensionsPage() {
  return (
    <Page title="Plugins and connectors">
      <ExtensionsBody />
    </Page>
  )
}

export function ExtensionsBody() {
  const projectId = useStore((s) => s.currentProjectId)
  const engines = useStore((s) => s.engines)
  const [data, setData] = useState<Awaited<ReturnType<typeof api.call<'connectors'>>> | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [custom, setCustom] = useState({ name: '', url: '' })
  const load = () => void api.call('connectors', projectId).then(setData)
  useEffect(load, [projectId])
  const targets = { claude: !!engines.find((e) => e.engine === 'claude')?.cliPath, codex: !!engines.find((e) => e.engine === 'codex')?.cliPath }
  const installedNames = new Set((data?.installed ?? []).map((c) => c.name))
  const add = async (id: string) => {
    setBusy(id)
    const r = await safe(api.call('addConnector', id, targets))
    setBusy(null)
    if (r) toast(`Claude Code: ${r.claude ?? 'skipped'} · Codex: ${r.codex ?? 'skipped'}. Sign in to it from the first chat that uses it.`)
    load()
  }
  return (
    <>
      <Section title="Active" hint="MCP servers configured in Claude Code (CC) and Codex (CX). Relay reads and writes the tools' own config, so you set each up once.">
        {data?.installed.length === 0 && <div style={{ fontSize: 13, color: 'var(--tx3)' }}>No connectors yet.</div>}
        {data?.installed.map((c) => (
          <div key={c.name} className="row">
            <ConnectorIcon name={c.name} />
            <div style={{ flexGrow: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13.5 }}>{c.name}</div>
              <div className="mono" style={{ color: 'var(--tx3)', fontSize: 11.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.transport} · {c.target}</div>
            </div>
            <span className="pill" style={{ opacity: c.inClaude ? 1 : 0.35 }} title={c.inClaude ? 'In Claude Code' : 'Not in Claude Code'}>CC</span>
            <span className="pill" style={{ opacity: c.inCodex ? 1 : 0.35 }} title={c.inCodex ? 'In Codex' : 'Not in Codex'}>CX</span>
            {(!c.inClaude || !c.inCodex) && c.transport === 'http' && (
              <button type="button" className="btn gh" onClick={() => void safe(api.call('addCustomConnector', c.name, c.target, { claude: !c.inClaude && targets.claude, codex: !c.inCodex && targets.codex })).then(load)}>Add to {c.inClaude ? 'Codex' : 'Claude Code'}</button>
            )}
            <button type="button" className="ib" aria-label={`Remove ${c.name}`} title="Remove from both" onClick={() => { if (confirm(`Remove ${c.name} from Claude Code and Codex?`)) void safe(api.call('removeConnector', c.name, { claude: c.inClaude, codex: c.inCodex })).then(load) }}><I n="trash" s={13} /></button>
          </div>
        ))}
      </Section>
      <Section title="Not active">
        {data?.catalog
          .filter((c) => !installedNames.has(c.id))
          .map((c) => (
            <div key={c.id} className="row">
              <ConnectorIcon name={c.id} />
              <div style={{ flexGrow: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5 }}>{c.label} <span style={{ color: 'var(--tx3)', fontSize: 12 }}>· {c.tier} tier</span></div>
                <div style={{ color: c.needsSetup ? 'var(--wn)' : 'var(--tx3)', fontSize: 12 }}>{c.needsSetup ?? (c.url ?? c.command?.join(' '))}</div>
              </div>
              <button type="button" className="btn" disabled={busy === c.id} onClick={() => void add(c.id)}>{busy === c.id ? 'Adding…' : 'Connect'}</button>
            </div>
          ))}
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <input className="inp" style={{ width: 160 }} placeholder="Name" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
          <input className="inp" placeholder="https://… remote MCP URL" value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} />
          <button type="button" className="btn" disabled={!/^[a-z0-9_-]+$/i.test(custom.name) || !/^https:\/\//.test(custom.url)} onClick={() => void safe(api.call('addCustomConnector', custom.name, custom.url, targets)).then(() => { setCustom({ name: '', url: '' }); load() })}>Add</button>
        </div>
      </Section>
      <Section title="Skills, commands and hooks" hint="Both tools load their own skills, slash commands, hooks and subagents when Relay starts them. Manage them in each tool for now.">
        <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>A combined list with Copy to Claude Code and Copy to Codex is planned for the next phase.</div>
      </Section>
    </>
  )
}

export function UsagePage() {
  const [r, setR] = useState<Awaited<ReturnType<typeof api.call<'usage'>>> | null>(null)
  useEffect(() => void api.call('usage').then(setR), [])
  const total = r?.rows.reduce((a, x) => a + x.heavyEq, 0) ?? 0
  const catalog = useStore((s) => s.catalog)
  return (
    <Page title="Usage, last 7 days">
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

export function ProjectsPage() {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  return (
    <Page title="Projects" action={<button type="button" className="btn" onClick={() => void openProject()}><I n="plus" />Open folder</button>}>
      {projects.length === 0 && <div className="empty">Open a folder or repository to start. Chats in a project run with that folder as their working directory.</div>}
      {projects.map((p) => (
        <div key={p.id} className="row">
          <span className="bi" style={{ background: 'var(--acb)', color: 'var(--ac)' }}>{p.name.slice(0, 2).toUpperCase()}</span>
          <button type="button" style={{ all: 'unset', cursor: 'pointer', flexGrow: 1 }} onClick={() => { void openProjectChat(p.id) }}>
            <div style={{ fontSize: 13.5 }}>{p.name}</div>
            <div className="mono" style={{ color: 'var(--tx3)', fontSize: 11.5 }}>{p.path.replace(/^\/Users\/[^/]+/, '~')}</div>
          </button>
          <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{sessions.filter((s) => s.projectId === p.id).length} chats</span>
          <button type="button" className="ib" title={p.pinned ? 'Unpin' : 'Pin'} aria-label={p.pinned ? 'Unpin' : 'Pin'} onClick={() => void safe(api.call('updateProject', p.id, { pinned: !p.pinned })).then(() => set((st) => ({ projects: st.projects.map((x) => (x.id === p.id ? { ...x, pinned: !p.pinned } : x)) })))}><I n="pin" s={14} style={{ color: p.pinned ? 'var(--ac)' : undefined }} /></button>
          <button type="button" className="ib" title="New chat" aria-label="New chat" onClick={() => void newChat(p.id)}><I n="plus" s={14} /></button>
          <button type="button" className="ib" title="Remove from Relay" aria-label="Remove from Relay" onClick={() => { if (confirm(`Remove ${p.name} from Relay? Files stay on disk.`)) void safe(api.call('removeProject', p.id)).then(() => set((st) => ({ projects: st.projects.filter((x) => x.id !== p.id) }))) }}><I n="trash" s={14} /></button>
        </div>
      ))}
    </Page>
  )
}

export function Onboarding() {
  const engines = useStore((s) => s.engines)
  const projects = useStore((s) => s.projects)
  const claude = engines.find((e) => e.engine === 'claude')
  const codex = engines.find((e) => e.engine === 'codex')
  const anyReady = !!(claude?.signedIn || codex?.signedIn)
  return (
    <div className="scroll" style={{ flexGrow: 1, display: 'flex', justifyContent: 'center', padding: '60px 24px' }}>
      <div className="drag" style={{ position: 'fixed', top: 0, left: 0, right: 0, height: 40 }} />
      <div style={{ width: '100%', maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <I n="logo" s={30} color="var(--ac)" />
          <div>
            <div style={{ fontSize: 24, fontWeight: 650 }}>Welcome to Relay</div>
            <div style={{ color: 'var(--tx3)', fontSize: 13.5 }}>Claude Code and Codex in one window, on the Claude and ChatGPT plans you already pay for. No API keys.</div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <ProviderCard e={claude} />
          <ProviderCard e={codex} />
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>
          Sign-in happens on Anthropic's and OpenAI's own pages. The tools store their own tokens; Relay only asks whether they are signed in. You can skip either one: Relay then routes only to the tool that is ready.
        </div>
        <div className="card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <I n="folder" />
          <div style={{ flexGrow: 1 }}>
            <div style={{ fontWeight: 600 }}>Open a project</div>
            <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>{projects[0] ? projects[0].path : 'A repository or folder to work in. You can add more later.'}</div>
          </div>
          <button type="button" className="btn" onClick={() => void openProject()}>{projects.length ? 'Add another' : 'Choose folder'}</button>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn gh" onClick={() => void safe(api.call('refreshEngines'))}><I n="refresh" />Check again</button>
          <button type="button" className="btn pr" disabled={!anyReady} onClick={() => void safe(api.call('saveSettings', { onboarded: true })).then((saved) => { if (saved && !getState().currentSessionId) void newChat(null) })}>Start</button>
        </div>
      </div>
    </div>
  )
}

export function Palette() {
  const open = useStore((s) => s.palette)
  const sessions = useStore((s) => s.sessions)
  const projects = useStore((s) => s.projects)
  const currentId = useStore((s) => s.currentSessionId)
  const msgs = useStore((s) => (s.currentSessionId ? s.messages[s.currentSessionId] : null)) ?? []
  const [q, setQ] = useState('')
  const outline = /^(outline|conversation outline)/i.test(q.trim()) && !!currentId
  const userMsgs = msgs.filter((m) => m.role === 'user')
  const [hits, setHits] = useState(sessions)
  useEffect(() => {
    if (!open) return
    if (!q.trim()) {
      setHits(sessions.filter((x) => !x.parentId).slice(0, 20))
      return
    }
    if (/^outline/i.test(q.trim())) return
    const t = setTimeout(() => void api.call('sessions', { search: q }).then((r) => setHits(r.slice(0, 30))), 120)
    return () => clearTimeout(t)
  }, [q, open, sessions])
  if (!open) return null
  const close = () => {
    set({ palette: false })
    setQ('')
  }
  return (
    <div className="modal-bg" onClick={close}>
      <div className="card rise" style={{ width: 560, maxHeight: '60vh', display: 'flex', flexDirection: 'column', boxShadow: 'var(--sh)' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--ln)' }}>
          <I n="search" />
          <input autoFocus aria-label="Search chats" placeholder="Search chats and messages" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && hits[0]) { void openSession(hits[0].id); close() } }} style={{ flexGrow: 1, border: 0, outline: 'none', background: 'none', fontSize: 15 }} />
          <span className="kbd">esc</span>
        </div>
        <div className="scroll" style={{ padding: 6 }}>
          {!q && currentId && <button type="button" className="si" onClick={() => setQ('outline')}><I n="threads" /><span className="tx">Conversation outline</span></button>}
          {outline && userMsgs.map((m) => (
            <button key={m.id} type="button" className="si" onClick={() => { set({ settings: { ...getState().settings!, virtualization: false } }); close(); setTimeout(() => document.getElementById(`msg-${m.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80) }}>
              <I n="chevr" /><span className="tx">{m.content.slice(0, 90)}</span><span style={{ color: 'var(--tx3)', fontSize: 12 }}>{new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
            </button>
          ))}
          {!outline && hits.map((s) => (
            <button key={s.id} type="button" className="si" onClick={() => { void openSession(s.id); close() }}>
              <span className="tx">{s.title}</span>
              <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{projects.find((p) => p.id === s.projectId)?.name ?? ''}</span>
            </button>
          ))}
          {!outline && hits.length === 0 && <div className="empty">Nothing found</div>}
        </div>
      </div>
    </div>
  )
}

export function ArtifactsPage() {
  const [items, setItems] = useState<import('../../shared/types').ArtifactItem[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(80)
  const [progress, setProgress] = useState('Scanning local history…')
  const [status, setStatus] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    setProgress('Scanning local history…')
    const off = api.on(({ type, data }) => {
      if (type === 'artifact-progress') setProgress(`Scanning ${data.n} of ${data.total} sessions…`)
    })
    void api.call('artifacts').then(({ items, skipped, scanned }) => {
      if (!active) return
      setItems(items)
      setStatus(`${scanned} local sessions${skipped ? ` · ${skipped} unreadable` : ''}`)
    }).catch((e) => { if (active) setStatus(e.message) }).finally(() => { if (active) setProgress('') })
    return () => { active = false; off() }
  }, [refresh])
  const matches = items.filter((a) => (filter === 'all' || a.engine === filter) && (a.path + ' ' + a.sessionTitle).toLowerCase().includes(query.toLowerCase()))
  return (
    <Page title="Artifacts" action={<button className="btn" disabled={!!progress} onClick={() => setRefresh(refresh + 1)}><I n="refresh" />Refresh</button>}>
      <div style={{ fontSize: 12.5, color: 'var(--tx3)', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ flexGrow: 1 }}>Files that Claude Code and Codex created, changed or linked in local sessions.</span>
        <label className="sw" title="Also list files in ~/Documents/Codex. macOS asks once for access to Documents."><input type="checkbox" checked={!!getState().settings?.scanCodexOutputs} onChange={(e) => void safe(api.call('saveSettings', { scanCodexOutputs: e.target.checked })).then(() => setRefresh(refresh + 1))} /><span className="tr"><span className="kn" /></span><span style={{ whiteSpace: 'nowrap' }}>Include Codex outputs folder</span></label>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div className="seg">{['all', 'claude', 'codex'].map((id) => <button key={id} className={filter === id ? 'on' : ''} aria-pressed={filter === id} onClick={() => { setFilter(id); setLimit(80) }}>{id === 'all' ? 'All' : id === 'codex' ? 'Codex' : 'Claude'}</button>)}</div>
        <input className="inp" placeholder="Search files and folders" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(80) }} />
      </div>
      <div role="status" style={{ color: 'var(--tx3)', fontSize: 12 }}>{progress || `${matches.length} files · ${status}`}</div>
      {!progress && matches.length === 0 && <div className="empty">No matching files.</div>}
      <div>
        {matches.slice(0, limit).map((a) => (
          <div key={a.id}>
            <PathLabel path={a.path} right={<>
              <span style={{ fontSize: 12, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '38%' }}>{a.engine === 'claude' ? 'Claude' : 'Codex'} · {a.sessionTitle} · {new Date(a.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              {a.diff && <button type="button" className="ib" title="Show changes" aria-label="Show changes" onClick={(e) => { e.stopPropagation(); setOpen(open === a.id ? null : a.id) }}><I n="edit" s={15} /></button>}
              <button className="ib" aria-label="Reveal in Finder" onClick={(e) => { e.stopPropagation(); void api.call('reveal', a.path) }}><I n="folder" /></button>
              {!a.native && <button type="button" className="ib" title="Open chat" aria-label="Open chat" onClick={(e) => { e.stopPropagation(); void openSession(a.sessionId) }}><I n="chevr" s={15} /></button>}
            </>} />
            {open === a.id && a.diff && <div style={{ padding: '6px 0 10px' }}><Markdown text={'```diff\n' + a.diff.slice(0, 20000) + '\n```'} /></div>}
          </div>
        ))}
        {matches.length > limit && <button className="btn" onClick={() => setLimit(limit + 80)}>Show more</button>}
      </div>
    </Page>
  )
}

export function ScheduledPage() {
  const schedules = useStore((s) => s.schedules)
  const projects = useStore((s) => s.projects)
  const catalog = useStore((s) => s.catalog)
  const blank = { title: '', prompt: '', projectId: null as string | null, model: catalog.find((m) => m.tier === 'light')?.id ?? 'haiku', effort: 'low' as Effort, every: 'daily' as const, time: '09:00', mode: 'auto' as OrchestratorMode }
  const [draft, setDraft] = useState<(Omit<typeof blank, 'every'> & { every: 'daily' | 'weekdays' | 'hourly'; id?: string }) | null>(null)
  return (
    <Page title="Scheduled" action={<button type="button" className="btn" onClick={() => setDraft(blank)}><I n="plus" />New task</button>}>
      <div style={{ fontSize: 12.5, color: 'var(--tx3)' }}>Recurring tasks run while Relay is open, on the model you pick. Light models keep them cheap on your limits.</div>
      {draft && (
        <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input className="inp" placeholder="Name, e.g. Daily Slack digest" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea className="inp" style={{ height: 80, padding: 8 }} placeholder="What should run, e.g. Summarise unread messages in #eng-updates" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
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
            <div style={{ fontSize: 12, color: 'var(--tx3)' }}>{t.every === 'hourly' ? `Hourly at :${t.time.split(':')[1]}` : `${t.every === 'weekdays' ? 'Weekdays' : 'Daily'} at ${t.time}`} · {catalog.find((m) => m.id === t.model)?.label ?? t.model}{t.nextRun ? ` · next ${new Date(t.nextRun).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}{t.lastRun ? ` · last ${new Date(t.lastRun).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}</div>
          </div>
          <button className="ib" title="Edit task" aria-label="Edit task" onClick={() => setDraft(t)}><I n="edit" /></button>
          <label className="sw" aria-label={`Enable ${t.title}`}><input type="checkbox" checked={t.enabled} onChange={(e) => void safe(api.call('saveSchedule', { ...t, enabled: e.target.checked }))} /><span className="tr"><span className="kn" /></span></label>
          <button type="button" className="ib" title="Run now" aria-label="Run now" onClick={() => void safe(api.call('runSchedule', t.id))}><I n="play" s={16} /></button>
          {t.sessionId && <button type="button" className="ib" title="Open chat" aria-label="Open chat" onClick={() => void openSession(t.sessionId)}><I n="chevr" s={16} /></button>}
          <button type="button" className="ib" title="Delete" aria-label="Delete" onClick={() => { if (confirm(`Delete “${t.title}”?`)) void safe(api.call('deleteSchedule', t.id)) }}><I n="trash" s={16} /></button>
        </div>
      ))}
    </Page>
  )
}
