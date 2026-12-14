import { useEffect, useState, type ReactNode } from 'react'
import { I } from './icons'
import { ProviderCard } from './Providers'
import { api, newChat, openProject, openSession, safe, set, toast, useStore } from './store'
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

export function SettingsPage() {
  const s = useStore((st) => st.settings)
  const engines = useStore((st) => st.engines)
  const catalog = useStore((st) => st.catalog)
  const [rules, setRules] = useState<RoutingRule[]>([])
  const [allow, setAllow] = useState<string[]>([])
  const [draft, setDraft] = useState<{ kind: SubtaskKind | ''; connector: string; model: string }>({ kind: '', connector: '', model: '' })
  const load = () => {
    void api.call('rules').then(setRules)
    void api.call('allowRules').then(setAllow)
  }
  useEffect(load, [])
  if (!s) return null
  const save = (patch: Partial<Settings>) => void safe(api.call('saveSettings', patch))
  return (
    <Page title="Settings" action={<button type="button" className="btn gh" onClick={() => void safe(api.call('refreshEngines'))}><I n="refresh" />Recheck tools</button>}>
      <Section title="Providers" hint="Relay drives the official Claude Code and Codex programs on this Mac. Each signs in on its maker's page and keeps its own tokens; Relay never sees them.">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <ProviderCard e={engines.find((e) => e.engine === 'claude')} />
          <ProviderCard e={engines.find((e) => e.engine === 'codex')} />
        </div>
      </Section>

      <Section title="Defaults for new chats">
        <div>
          <Field label="Orchestrator" hint="Auto plans only when a plan is likely to save usage">
            <div className="seg">
              {(['off', 'auto', 'on'] as OrchestratorMode[]).map((m) => (
                <button key={m} type="button" className={s.defaultMode === m ? 'on' : ''} onClick={() => save({ defaultMode: m })}>{m === 'off' ? 'Off' : m === 'auto' ? 'Auto' : 'Plan'}</button>
              ))}
            </div>
          </Field>
          <Field label="Model" hint="Chat model, and the planner when a plan is made">
            <select className="ms" value={s.defaultModel} onChange={(e) => { const m = catalog.find((x) => x.id === e.target.value); save({ defaultModel: e.target.value, defaultEngine: (m?.engine ?? s.defaultEngine) as EngineId }) }}>
              {catalog.map((m) => <option key={m.id} value={m.id}>{m.label} · {m.engine === 'claude' ? 'Claude Code' : 'Codex'}</option>)}
            </select>
          </Field>
          <Field label="Effort">
            <select className="ms" value={s.defaultEffort} onChange={(e) => save({ defaultEffort: e.target.value as Effort })}>
              {EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </Field>
        </div>
      </Section>

      <Section title="Approvals and budgets" hint="Plans within budget can start on their own. Writes to outside systems, destructive commands and files outside the project always ask.">
        <div>
          <Field label="Auto-approve plans within budget">
            <label className="sw"><input type="checkbox" checked={s.autoApprove} onChange={(e) => save({ autoApprove: e.target.checked })} /><span className="tr"><span className="kn" /></span></label>
          </Field>
          <Field label="Countdown before an auto-approved plan starts" hint="Seconds">
            <input className="inp" style={{ width: 80 }} type="number" min={0} max={30} value={s.autoApproveDelaySec} onChange={(e) => save({ autoApproveDelaySec: Number(e.target.value) })} />
          </Field>
          <Field label="Budget per plan" hint="Highest share of a 5-hour window one plan may use before it asks">
            <input className="inp" style={{ width: 80 }} type="number" min={1} max={100} value={s.budgetPercentPerPlan} onChange={(e) => save({ budgetPercentPerPlan: Number(e.target.value) })} />
          </Field>
          <Field label="Near-limit threshold" hint="Above this, routing moves work to the other plan">
            <input className="inp" style={{ width: 80 }} type="number" min={10} max={99} value={s.nearLimitPercent} onChange={(e) => save({ nearLimitPercent: Number(e.target.value) })} />
          </Field>
          <Field label="Workers per tool" hint="Parallel steps on one plan. Keep it low to stay human-paced.">
            <input className="inp" style={{ width: 80 }} type="number" min={1} max={4} value={s.maxWorkersPerEngine} onChange={(e) => save({ maxWorkersPerEngine: Math.max(1, Math.min(4, Number(e.target.value))) })} />
          </Field>
        </div>
        {allow.length > 0 && (
          <div>
            <div className="lbl" style={{ margin: '6px 0' }}>Always allowed</div>
            {allow.map((k) => (
              <div key={k} className="row" style={{ padding: '6px 2px' }}>
                <span className="mono" style={{ flexGrow: 1 }}>{k}</span>
                <button type="button" className="ib" aria-label={`Remove ${k}`} onClick={() => void safe(api.call('removeAllowRule', k)).then(load)}><I n="trash" s={13} /></button>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Routing rules" hint="Your rules come first, then the defaults by kind of step: connector reads and summaries on a light model, routine edits on mid, hard work on heavy.">
        {rules.map((r) => (
          <div key={r.id} className="row" style={{ padding: '6px 2px' }}>
            <span style={{ flexGrow: 1, fontSize: 13 }}>
              {r.match.kind ? `Kind ${r.match.kind}` : ''}{r.match.connector ? `Connector ${r.match.connector}` : ''}{r.match.keyword ? `Words “${r.match.keyword}”` : ''} → {catalog.find((m) => m.id === r.modelId)?.label ?? r.tier ?? r.engine}
            </span>
            <button type="button" className="ib" aria-label="Delete rule" onClick={() => void safe(api.call('deleteRule', r.id)).then(load)}><I n="trash" s={13} /></button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <select className="ms" style={{ maxWidth: 200 }} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as SubtaskKind })} aria-label="Step kind">
            <option value="">Any kind</option>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <input className="inp" style={{ width: 160 }} placeholder="Connector, e.g. linear" value={draft.connector} onChange={(e) => setDraft({ ...draft, connector: e.target.value })} />
          <select className="ms" style={{ maxWidth: 200 }} value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} aria-label="Model">
            <option value="">Pick a model</option>
            {catalog.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <button
            type="button"
            className="btn"
            disabled={!draft.model || (!draft.kind && !draft.connector)}
            onClick={() => {
              const m = catalog.find((x) => x.id === draft.model)!
              void safe(api.call('saveRule', { id: crypto.randomUUID(), match: { kind: draft.kind || undefined, connector: draft.connector || undefined }, engine: m.engine, modelId: m.id, tier: m.tier, priority: 20 })).then(() => {
                setDraft({ kind: '', connector: '', model: '' })
                load()
              })
            }}
          >
            Add rule
          </button>
        </div>
      </Section>

      <Section title="Advanced">
        <div>
          <Field label="claude program" hint="Leave empty to find it on your PATH or in the Claude app">
            <input className="inp" style={{ width: 320 }} placeholder={engines.find((e) => e.engine === 'claude')?.cliPath ?? 'claude'} defaultValue={s.claudePathOverride ?? ''} onBlur={(e) => save({ claudePathOverride: e.target.value.trim() || null })} />
          </Field>
          <Field label="codex program">
            <input className="inp" style={{ width: 320 }} placeholder={engines.find((e) => e.engine === 'codex')?.cliPath ?? 'codex'} defaultValue={s.codexPathOverride ?? ''} onBlur={(e) => save({ codexPathOverride: e.target.value.trim() || null })} />
          </Field>
          <Field label="Theme">
            <div className="seg">
              {(['dark', 'light', 'system'] as const).map((t) => <button key={t} type="button" className={s.theme === t ? 'on' : ''} onClick={() => save({ theme: t })}>{t}</button>)}
            </div>
          </Field>
          <Field label="Show onboarding again">
            <button type="button" className="btn gh" onClick={() => save({ onboarded: false })}>Open</button>
          </Field>
        </div>
      </Section>
    </Page>
  )
}

export function ExtensionsPage() {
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
    <Page title="Plugins and connectors" action={<button type="button" className="btn gh" onClick={load}><I n="refresh" />Reload</button>}>
      <Section title="Active" hint="MCP servers configured in Claude Code (CC) and Codex (CX). Relay reads and writes the tools' own config, so you set each up once.">
        {data?.installed.length === 0 && <div style={{ fontSize: 13, color: 'var(--tx3)' }}>No connectors yet.</div>}
        {data?.installed.map((c) => (
          <div key={c.name} className="row">
            <span className="bi" style={{ background: 'var(--hv2)' }}>{c.name.slice(0, 2).toUpperCase()}</span>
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
              <span className="bi" style={{ background: 'var(--hv2)' }}>{c.label.slice(0, 2).toUpperCase()}</span>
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
    </Page>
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
          <button type="button" style={{ all: 'unset', cursor: 'pointer', flexGrow: 1 }} onClick={() => { set({ currentProjectId: p.id, page: 'chat', currentSessionId: null }) }}>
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
          <button type="button" className="btn pr" disabled={!anyReady} onClick={() => void safe(api.call('saveSettings', { onboarded: true })).then(() => newChat(projects[0]?.id ?? null))}>Start</button>
        </div>
      </div>
    </div>
  )
}

export function Palette() {
  const open = useStore((s) => s.palette)
  const sessions = useStore((s) => s.sessions)
  const projects = useStore((s) => s.projects)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState(sessions)
  useEffect(() => {
    if (!open) return
    if (!q.trim()) {
      setHits(sessions.slice(0, 20))
      return
    }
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
          {hits.map((s) => (
            <button key={s.id} type="button" className="si" onClick={() => { void openSession(s.id); close() }}>
              <span className="tx">{s.title}</span>
              <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{projects.find((p) => p.id === s.projectId)?.name ?? ''}</span>
            </button>
          ))}
          {hits.length === 0 && <div className="empty">Nothing found</div>}
        </div>
      </div>
    </div>
  )
}
