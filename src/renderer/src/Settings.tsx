import { Modal } from './Modal'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { I, ConnectorIcon } from './icons'
import { DiaSettingsPage } from './Dia'
import { DiaAssistantSettings } from './DiaHome'
import { LocalDownloadMark, LocalModelsPage } from './LocalModels'
import { localModelInfo, type ChatModelInfo } from '../../shared/localModels'
import { ProviderCard } from './Providers'
import { PluginsBody } from './Plugins'
import { PERM_MODES } from './Composer'
import { Markdown } from './md'
import { Dropdown, type Option } from './Dropdown'
import { api, safe, set, toast, useStore } from './store'
import type { AccentColor, Effort, EngineId, OrchestratorMode, PermMode, Settings, SubtaskKind } from '../../shared/types'
import type { RoutingRule } from '../../core/router'

export const EFFORT_OPTIONS: Option<Effort>[] = [
  { value: 'low', label: 'Low', hint: 'Fastest, lightest on your limits' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max', hint: 'Slowest, heaviest on your limits' }
]

export function modelOptions(catalog: ChatModelInfo[]): Option<string>[] {
  return catalog.map((m) => ({ value: m.id, label: m.label, group: m.engine === 'ollama' ? 'Ollama' : m.engine === 'claude' ? 'Claude Code' : 'Codex', right: <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{m.engine === 'ollama' ? 'Local' : m.tier}</span>, icon: <span className="dot" style={{ background: m.engine === 'ollama' ? 'var(--ok)' : m.engine === 'claude' ? 'var(--cl)' : 'var(--cx)' }} /> }))
}

type Tab = 'dia' | 'dia-ai' | 'account' | 'accounts' | 'local-models' | 'usage' | 'appearance' | 'personal' | 'permissions' | 'orchestrator' | 'notifications' | 'connectors' | 'code' | 'shortcuts'

const NAV: { label: string; items: { id: Tab; label: string; icon: string; summary: string; keys: string }[] }[] = [
  { label: 'Accounts and usage', items: [
    { id: 'account', label: 'Account', icon: 'user', summary: 'Profile, device, security, and data', keys: 'photo name call greeting work delete data reset' },
    { id: 'accounts', label: 'Claude Code and Codex', icon: 'cpu', summary: 'Provider sign-in and GitHub account', keys: 'sign out log in login linked accounts plan subscription' },
    { id: 'local-models', label: 'Local Models', icon: 'cpu', summary: 'Models that run on this Mac, through Ollama', keys: 'download on-device offline coding models inference memory load unload remove' },
    { id: 'usage', label: 'Usage', icon: 'clock', summary: 'Provider limits and credits', keys: 'extra usage budget 5-hour weekly tokens by model' }
  ] },
  { label: 'Preferences', items: [
    { id: 'appearance', label: 'Appearance', icon: 'palette', summary: 'Theme, accent color, fonts, and accessibility', keys: 'color colour accent tint dark light system interface font response font transcript width motion contrast popups dynamic conversations scroll on send single-key shortcuts' },
    { id: 'personal', label: 'Your Thunder', icon: 'brain', summary: 'Instructions and memory', keys: 'search reference chats generate sensitive topics global import export' },
    { id: 'permissions', label: 'Permissions', icon: 'shield', summary: 'Approval rules and access', keys: 'ask auto-run read-only full access auto-approve review waves budget countdown failover always allowed' },
    { id: 'orchestrator', label: 'Orchestrator', icon: 'threads', summary: 'Models, effort, and routing rules', keys: 'default mode model workers near-limit planning concurrency' },
    { id: 'notifications', label: 'Notifications', icon: 'bell', summary: 'Task updates and approval alerts', keys: 'finished done macos background' }
  ] },
  { label: 'Tools', items: [
    { id: 'connectors', label: 'Plugins', icon: 'plug', summary: 'Connectors, skills, commands, and MCP servers', keys: 'github slack linear notion gmail drive calendar chrome installed library subagents' },
    { id: 'dia', label: 'Dia', icon: 'brain', summary: 'Voice, Hey Dia and permissions', keys: 'assistant microphone wake speak accessibility screen recording' },
    { id: 'dia-ai', label: 'Dia Daily', icon: 'sun', summary: 'Briefs, meetings, plans and digest', keys: 'news papers youtube transcript schedule feeds' },
    { id: 'code', label: 'Code', icon: 'code', summary: 'Code themes, fonts, and CLI paths', keys: 'font size claude program codex program binary monospace' },
    { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard', summary: 'Keyboard commands', keys: 'hotkeys keybindings enter escape' }
  ] }
]
const SETTINGS_ITEMS = NAV.flatMap(({ items }) => items)

export const CODE_THEMES: Record<string, { label: string; mode: 'light' | 'dark'; vars: Record<string, string> }> = {
  'relay-paper': { label: 'Thunder Paper', mode: 'light', vars: { bg: '#F6F5F2', fg: '#24292e', kw: '#b3261e', str: '#0b6b3a', fn: '#5b3fc4', cm: '#696660', num: '#1f5fbf', bi: '#a5520b' } },
  'relay-daylight': { label: 'Thunder Daylight', mode: 'light', vars: { bg: '#FFFFFF', fg: '#1d1c1a', kw: '#3f51d8', str: '#137257', fn: '#9b3fb5', cm: '#696863', num: '#b0532a', bi: '#8f5a00' } },
  'relay-night': { label: 'Thunder Night', mode: 'dark', vars: { bg: '#081216', fg: '#EDF4F5', kw: '#F49B9B', str: '#86D9A6', fn: '#A5B4FC', cm: '#8C9FA4', num: '#F0C27A', bi: '#E3A17A' } },
  'relay-ink': { label: 'Thunder Ink', mode: 'dark', vars: { bg: '#0f1117', fg: '#d8dee9', kw: '#c792ea', str: '#c3e88d', fn: '#82aaff', cm: '#929ac5', num: '#f78c6c', bi: '#ffcb6b' } }
}

export const FONTS: Record<string, string> = {
  system: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  inter: 'Inter, -apple-system, system-ui, sans-serif',
  serif: 'ui-serif, Georgia, "Iowan Old Style", serif',
  mono: 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace'
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="srow" role="group" aria-label={label}>
      <div style={{ flexGrow: 1, minWidth: 0 }}>
        <div className="srow-t">{label}</div>
        {hint && <div className="srow-d">{hint}</div>}
      </div>
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6 }}>{children}</div>
    </div>
  )
}

export function H({ children }: { children: ReactNode }) {
  return <h3 className="sh">{children}</h3>
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="snote">{children}</div>
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="sw" aria-label={label}>
      <input type="checkbox" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="tr"><span className="kn" /></span>
    </label>
  )
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  )
}

const SAMPLE = '```ts\nfunction greet(name: string) {\n  // say hello\n  return `Hello, ${name}!`\n}\nconst count = 42\n```'

function CodePreview({ theme }: { theme: string }) {
  const t = CODE_THEMES[theme]
  const style = Object.fromEntries(Object.entries(t.vars).map(([k, v]) => [`--h${k}`, v])) as React.CSSProperties
  return (
    <div className="codetheme" style={{ ...style, borderRadius: 10 }}>
      <Markdown text={SAMPLE} />
    </div>
  )
}

const ACCENT_OPTIONS: Option<AccentColor>[] = (['Indigo', 'Violet', 'Rose', 'Amber', 'Green', 'Teal', 'Graphite'] as const).map((label) => {
  const value = label.toLowerCase() as AccentColor
  return { value, label, icon: <span className={`dot accent-swatch accent-${value}`} /> }
})

function Appearance({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  return (
    <div>
      <Row label="Theme"><Seg value={s.theme} options={[{ v: 'light', l: 'Light' }, { v: 'dark', l: 'Dark' }, { v: 'system', l: 'System' }]} onChange={(theme) => save({ theme })} /></Row>
      <Row label="Accent color" hint="Applies across Thunder, including links, selections, and focus rings.">
        <Dropdown label="Accent color" align="right" value={s.accentColor} onChange={(accentColor) => save({ accentColor })} options={ACCENT_OPTIONS} />
      </Row>
      <Row label="Interface font" hint="Font for menus, sidebars and panels.">
        <Dropdown label="Interface font" align="right" value={s.interfaceFont} onChange={(interfaceFont) => save({ interfaceFont })} options={[{ value: 'system', label: 'System' }, { value: 'inter', label: 'Inter' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Monospace' }]} />
      </Row>
      <Row label="Response font" hint="Font for replies.">
        <Dropdown label="Response font" align="right" value={s.responseFont} onChange={(responseFont) => save({ responseFont })} options={[{ value: 'match', label: 'Match interface' }, { value: 'system', label: 'System' }, { value: 'inter', label: 'Inter' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Monospace' }]} />
      </Row>
      <Row label="Transcript width" hint="How wide the conversation and message box can get."><Seg value={s.transcriptWidth} options={[{ v: 'narrow', l: 'Narrow' }, { v: 'medium', l: 'Medium' }, { v: 'wide', l: 'Wide' }]} onChange={(transcriptWidth) => save({ transcriptWidth })} /></Row>
      <Row label="Zoom" hint="Size of everything in the window.">
        <Dropdown label="Zoom" align="right" value={s.zoom} onChange={(zoom) => save({ zoom })} options={[80, 90, 100, 110, 125, 150].map((z) => ({ value: z, label: `${z}%` }))} />
      </Row>
      <H>Accessibility</H>
      <Row label="Motion" hint="Reduce motion in the app, or follow your system setting."><Seg value={s.motion} options={[{ v: 'system', l: 'System' }, { v: 'reduce', l: 'Reduce' }, { v: 'full', l: 'Full' }]} onChange={(motion) => save({ motion })} /></Row>
      <Row label="Contrast" hint="Increase colour contrast for text and UI, or follow your system setting."><Seg value={s.contrast} options={[{ v: 'system', l: 'System' }, { v: 'more', l: 'More' }, { v: 'normal', l: 'Normal' }]} onChange={(contrast) => save({ contrast })} /></Row>
      <Row label="Popups" hint="Keep popups on screen until you close them, or dismiss them after a few seconds."><Seg value={s.popups} options={[{ v: 'auto', l: 'Auto-dismiss' }, { v: 'keep', l: 'Keep' }]} onChange={(popups) => save({ popups })} /></Row>
      <Row label="Dynamic conversations" hint="Load only the latest messages in long chats. Press ⌘K and type “outline” to jump anywhere."><Toggle label="Dynamic conversations" on={s.virtualization} onChange={(virtualization) => save({ virtualization })} /></Row>
      <Row label="Scroll to the bottom on send" hint="Turn off to stay where you are reading."><Toggle label="Scroll to the bottom on send" on={s.scrollOnSend} onChange={(scrollOnSend) => save({ scrollOnSend })} /></Row>
      <Row label="Single-key shortcuts" hint="Start typing anywhere to write a message, and press / to search."><Toggle label="Single-key shortcuts" on={s.singleKey} onChange={(singleKey) => save({ singleKey })} /></Row>
    </div>
  )
}

function Code({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(265px, 100%), 1fr))', gap: 12, margin: '8px 0 4px' }}>
        {(['light', 'dark'] as const).map((mode) => {
          const key = mode === 'light' ? 'codeThemeLight' : 'codeThemeDark'
          return (
            <div key={mode}>
              <div style={{ marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="srow-d" style={{ margin: 0 }}>{mode === 'light' ? 'Light mode' : 'Dark mode'}</span>
                <Dropdown label={`Code theme in ${mode} mode`} value={s[key]} onChange={(v) => save({ [key]: v } as Partial<Settings>)} options={Object.entries(CODE_THEMES).filter(([, t]) => t.mode === mode).map(([id, t]) => ({ value: id, label: t.label }))} />
              </div>
              <CodePreview theme={s[key]} />
            </div>
          )
        })}
      </div>
      <Row label="Code font" hint="Your own monospace font for code and command output. Empty uses the default.">
        <input className="inp" style={{ width: 200 }} aria-label="Code font" placeholder="e.g. Berkeley Mono" defaultValue={s.codeFont} onBlur={(e) => save({ codeFont: e.target.value.trim() })} />
      </Row>
      <Row label="Code font size" hint="Code blocks, diffs and command output.">
        <Dropdown label="Code font size" align="right" value={s.codeFontSize} onChange={(codeFontSize) => save({ codeFontSize })} options={[11, 12, 13, 14, 15, 16].map((n) => ({ value: n, label: `${n} px` }))} />
      </Row>
      <H>Programs</H>
      <Row label="claude program" hint="Empty: found on your PATH or inside the Claude app."><input aria-label="claude program" className="inp" style={{ width: 260 }} defaultValue={s.claudePathOverride ?? ''} onBlur={(e) => save({ claudePathOverride: e.target.value.trim() || null })} /></Row>
      <Row label="codex program" hint="Empty: found on your PATH."><input aria-label="codex program" className="inp" style={{ width: 260 }} defaultValue={s.codexPathOverride ?? ''} onBlur={(e) => save({ codexPathOverride: e.target.value.trim() || null })} /></Row>
    </div>
  )
}

const KINDS: SubtaskKind[] = ['connector_read', 'connector_write', 'search_code', 'summarize', 'extract', 'edit_small', 'edit_multi', 'refactor', 'debug_hard', 'test_write', 'docs', 'review', 'answer']

function Permissions({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  const projects = useStore((st) => st.projects)
  const [allow, setAllow] = useState<string[]>([])
  const load = () => void api.call('allowRules').then(setAllow)
  useEffect(load, [])
  return (
    <div>
      <Row label="Default permissions" hint="For new chats. Switch per chat in the composer with ⌘⇧P.">
        <Dropdown<PermMode> label="Default permissions" align="right" value={s.defaultPermMode === 'acceptEdits' ? 'auto' : s.defaultPermMode} onChange={(defaultPermMode) => save({ defaultPermMode })} options={PERM_MODES.map((m) => ({ value: m.id, label: m.label, hint: m.hint, icon: <I n={m.icon} s={14} /> }))} />
      </Row>
      <Row label="Start plans automatically" hint={`When a plan is ready and you don't act, it starts after ${s.autoApproveDelaySec} seconds. Cancel on the plan card to stop it. Plans over budget always wait for you.`}><Toggle label="Start plans automatically" on={s.autoApprove} onChange={(autoApprove) => save({ autoApprove })} /></Row>
      <Row label="Review between waves" hint="Approve each group of dependent steps before it starts. Multi-wave plans will wait for you even when automatic start is on."><Toggle label="Review between waves" on={!!s.reviewWaves} onChange={(reviewWaves) => save({ reviewWaves })} /></Row>
      <Row label="Wait before starting" hint="Seconds to wait before a ready plan starts on its own."><input className="inp" style={{ width: 64 }} type="number" min={3} max={60} value={s.autoApproveDelaySec} onChange={(e) => save({ autoApproveDelaySec: Math.max(3, Math.min(60, Number(e.target.value))) })} aria-label="Wait before starting" /></Row>
      <Row label="Budget per plan" hint="Highest share of a 5-hour window one plan may use before it asks (%)."><input aria-label="Budget per plan" className="inp" style={{ width: 64 }} type="number" min={1} max={100} value={s.budgetPercentPerPlan} onChange={(e) => save({ budgetPercentPerPlan: Number(e.target.value) })} /></Row>
      {allow.length > 0 && <H>Always allowed</H>}
      {allow.length > 0 && <Note>Saved when you press Always on a prompt. Destructive commands still ask.</Note>}
      {allow.map((k) => (
        <Row key={k} label={k.includes('|') ? k.split('|').slice(1).join('|') : k} hint={k.includes('|') ? (k.startsWith('*|') ? 'All chats' : (projects.find((p) => k.startsWith(p.id + '|'))?.name ?? 'A project')) : 'All chats'}>
          <button type="button" className="btn gh" onClick={() => void safe(api.call('removeAllowRule', k)).then(load)}>Remove</button>
        </Row>
      ))}
    </div>
  )
}

function Orchestrator({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  const catalog = useStore((st) => st.catalog)
  const localModels = useStore((st) => st.localModels)
  const [rules, setRules] = useState<RoutingRule[]>([])
  const [draft, setDraft] = useState<{ kind: SubtaskKind | ''; connector: string; model: string }>({ kind: '', connector: '', model: '' })
  const load = () => void api.call('rules').then(setRules)
  useEffect(load, [])
  return (
    <div>
      <Row label="Routing for new chats" hint="Direct uses the selected model. Auto plans only when splitting the work saves usage. Plan splits work into steps.">
        <Seg<OrchestratorMode> value={s.defaultMode} options={[{ v: 'off', l: 'Direct' }, { v: 'auto', l: 'Auto' }, { v: 'on', l: 'Plan' }]} onChange={(defaultMode) => save({ defaultMode })} />
      </Row>
      <Row label="Default model" hint="Model for new chats. Ollama models answer directly with text.">
        <Dropdown label="Default model" align="right" value={s.defaultModel} onChange={(v) => { const m = catalog.find((x) => x.id === v); save({ defaultModel: v, defaultEngine: m?.engine ?? s.defaultEngine }) }} options={modelOptions([...catalog, ...localModels.map((model) => localModelInfo(model.name))])} />
      </Row>
      <Row label="Default effort" hint="Plan steps pick their own effort.">
        <Dropdown label="Default effort" align="right" value={s.defaultEffort} onChange={(defaultEffort) => save({ defaultEffort })} options={EFFORT_OPTIONS} />
      </Row>
      <Row label="Failover" hint="When one plan hits its limit, continue on the other."><Toggle label="Failover" on={s.failover} onChange={(failover) => save({ failover })} /></Row>
      <Row label="Continue after a limit resets" hint="When every plan is used up, work waits and carries on by itself. It never uses credits."><Toggle label="Continue after a limit resets" on={s.waitForReset} onChange={(waitForReset) => save({ waitForReset })} /></Row>
      <Row label="Near-limit threshold" hint="Above this share of a window, routing moves work to the other plan (%)."><input aria-label="Near-limit threshold" className="inp" style={{ width: 64 }} type="number" min={10} max={99} value={s.nearLimitPercent} onChange={(e) => save({ nearLimitPercent: Number(e.target.value) })} /></Row>
      <Row label="Workers per tool" hint="Maximum concurrent workers across all plans."><input aria-label="Workers per tool" className="inp" style={{ width: 64 }} type="number" min={1} max={4} value={s.maxWorkersPerEngine} onChange={(e) => save({ maxWorkersPerEngine: Math.max(1, Math.min(4, Number(e.target.value))) })} /></Row>
      <H>Routing rules</H>
      <Note>Your rules come first, then the defaults: connector reads and summaries on a light model, routine edits on mid, hard work on heavy.</Note>
      {rules.map((r) => (
        <Row key={r.id} label={`${r.match.kind ? r.match.kind.replace('_', ' ') : ''}${r.match.connector ? ` ${r.match.connector}` : ''}`.trim() || 'Rule'} hint={`Runs on ${catalog.find((m) => m.id === r.modelId)?.label ?? r.tier}`}>
          <button type="button" className="btn gh" onClick={() => void safe(api.call('deleteRule', r.id)).then(load)}>Remove</button>
        </Row>
      ))}
      <Row label="Add a rule" hint="Pick a kind of step or a connector, and the model it should use.">
        <Dropdown<SubtaskKind | ''> label="Step kind" align="right" value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={[{ value: '', label: 'Any kind' }, ...KINDS.map((k) => ({ value: k, label: k.replace('_', ' ') }))]} />
        <input className="inp" style={{ width: 110 }} aria-label="Connector" placeholder="connector" value={draft.connector} onChange={(e) => setDraft({ ...draft, connector: e.target.value })} />
        <Dropdown label="Model" align="right" value={draft.model} onChange={(model) => setDraft({ ...draft, model })} options={[{ value: '', label: 'Model' }, ...modelOptions(catalog)]} />
        <button type="button" className="btn" disabled={!draft.model || (!draft.kind && !draft.connector)} onClick={() => { const m = catalog.find((x) => x.id === draft.model)!; void safe(api.call('saveRule', { id: crypto.randomUUID(), match: { kind: draft.kind || undefined, connector: draft.connector || undefined }, engine: m.engine, modelId: m.id, tier: m.tier, priority: 20 })).then(() => { setDraft({ kind: '', connector: '', model: '' }); load() }) }}>Add</button>
      </Row>
    </div>
  )
}

function MemoryDialog({ onClose }: { onClose: () => void }) {
  const memories = useStore((st) => st.memories)
  const [add, setAdd] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [q, setQ] = useState('')
  const shown = memories.filter((m) => !q || m.text.toLowerCase().includes(q.toLowerCase()))
  return (
    <Modal close={onClose} label="Thunder's memory">
    <div className="subdlg">
      <div className="subdlg-h"><span>Thunder's memory · {memories.length}</span><button type="button" className="ib" aria-label="Close memory" onClick={onClose}><I n="close" s={16} /></button></div>
      <div style={{ display: 'flex', gap: 6, padding: '10px 16px' }}>
        <input className="inp" aria-label="Add something to remember" placeholder="Add something to remember" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && add.trim()) { void safe(api.call('addMemory', add)).then((m) => m && set({ memories: m })); setAdd('') } }} />
        <button type="button" className="btn" disabled={!add.trim()} onClick={() => { void safe(api.call('addMemory', add)).then((m) => m && set({ memories: m })); setAdd('') }}>Add</button>
      </div>
      {memories.length > 8 && <div style={{ padding: '0 16px 6px' }}><input className="inp" aria-label="Search memory" placeholder="Search memory" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
      <div className="scroll" style={{ flexGrow: 1, padding: '0 16px 12px' }}>
        {shown.length === 0 && <div className="empty">{memories.length ? 'No match.' : 'Nothing remembered yet.'}</div>}
        {shown.map((m) => (
          <div key={m.id} className="srow" style={{ padding: '8px 0' }}>
            {editId === m.id ? (
              <input className="inp" autoFocus aria-label="Edit memory text" value={editText} onChange={(e) => setEditText(e.target.value)} onBlur={() => { void safe(api.call('editMemory', m.id, editText)).then((r) => r && set({ memories: r })); setEditId(null) }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            ) : (
              <div style={{ flexGrow: 1, minWidth: 0 }}><div className="srow-t" style={{ fontSize: 13.5 }}>{m.text}</div><div className="srow-d">{m.source === 'you' ? 'Added by you' : m.source === 'chat' ? 'From a chat' : 'Imported'} · {new Date(m.createdAt).toLocaleDateString()}</div></div>
            )}
            <button type="button" className="ib" title="Edit" aria-label="Edit memory" onClick={() => { setEditId(m.id); setEditText(m.text) }}><I n="edit" s={15} /></button>
            <button type="button" className="ib" title="Delete" aria-label="Delete memory" onClick={() => void safe(api.call('deleteMemory', m.id)).then((r) => r && set({ memories: r }))}><I n="trash" s={15} /></button>
          </div>
        ))}
      </div>
    </div>
    </Modal>
  )
}

const IMPORT_PROMPT = 'List everything you remember about me, one fact per line, as short plain sentences. Include my preferences, projects, tools and how I like answers. Do not add anything else.'

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <Modal close={onClose} label="Import memory">
    <div className="subdlg">
      <div className="subdlg-h"><span>Import memory</span><button type="button" className="ib" aria-label="Close import" onClick={onClose}><I n="close" s={16} /></button></div>
      <div className="scroll" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="srow-d" style={{ margin: 0 }}>1. Copy this prompt and send it to your other assistant (ChatGPT, Gemini, claude.ai).</div>
        <div className="card" style={{ padding: '10px 12px', fontSize: 13, color: 'var(--tx2)', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ flexGrow: 1 }}>{IMPORT_PROMPT}</span>
          <button type="button" className="btn gh" onClick={() => { void navigator.clipboard.writeText(IMPORT_PROMPT); toast('Prompt copied') }}>Copy</button>
        </div>
        <div className="srow-d" style={{ margin: 0 }}>2. Paste its answer here. Each line becomes one memory.</div>
        <textarea className="inp" style={{ height: 140, padding: 10, resize: 'vertical' }} value={text} onChange={(e) => setText(e.target.value)} aria-label="Memories to import" placeholder="Paste here" />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
          <button type="button" className="btn gh" title="Adds lines from your ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md" onClick={() => void safe(api.call('importMemoryFromTools')).then((n) => { if (n !== null) { toast(`Imported ${n} from Claude Code and Codex`); void api.call('memories').then((m) => set({ memories: m })) } })}>Import from Claude Code and Codex</button>
          <button type="button" className="btn pr" disabled={!text.trim()} onClick={() => void safe(api.call('importMemory', text)).then((n) => { if (n !== null) { toast(`Imported ${n} items`); void api.call('memories').then((m) => set({ memories: m })); onClose() } })}>Import</button>
        </div>
      </div>
    </div>
    </Modal>
  )
}

function Personal({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  const memories = useStore((st) => st.memories)
  const [instr, setInstr] = useState(s.globalInstructions)
  const [dlg, setDlg] = useState<'memory' | 'import' | null>(null)
  useEffect(() => void api.call('memories').then((m) => set({ memories: m })), [])
  const saveInstr = () => {
    if (instr === s.globalInstructions) return
    void safe(api.call('setGlobalInstructions', instr)).then((files) => files && toast(files.length ? `Saved for Claude Code and Codex` : 'Saved'))
  }
  return (
    <div>
      <H>Instructions</H>
      <Note>Claude Code and Codex keep these in mind in every chat, in Thunder and outside it. Thunder writes them to a marked block in ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md and leaves the rest of those files alone.</Note>
      <textarea className="inp" style={{ height: 110, padding: 12, resize: 'vertical', fontSize: 14, marginTop: 8 }} placeholder="e.g. keep explanations brief and to the point" value={instr} onChange={(e) => setInstr(e.target.value)} onBlur={saveInstr} aria-label="Instructions" />
      <H>Memory</H>
      <Row label="Search and reference chats" hint="Look up relevant details in your past Thunder chats and pass them to the model."><Toggle label="Search and reference chats" on={s.memorySearch} onChange={(memorySearch) => save({ memorySearch })} /></Row>
      <Row label="Generate memory from chats" hint="A light model saves notes for this chat or folder after some conversations. View them in chat under Memory. Uses a little of your plan."><Toggle label="Generate memory from chats" on={s.memoryGenerate} onChange={(memoryGenerate) => save({ memoryGenerate })} /></Row>
      <Row label="Include sensitive topics in memory" hint="Allow details such as health conditions or religious beliefs to be saved."><Toggle label="Include sensitive topics in memory" on={s.memorySensitive} onChange={(memorySensitive) => save({ memorySensitive })} /></Row>
      <Row label="Thunder's memory" hint={`Manage global notes shared across chats${memories.length ? ` (${memories.length} saved)` : ''}. Kept on this Mac only.`}><button type="button" className="btn" onClick={() => setDlg('memory')}>Open</button></Row>
      <Row label="Import memory from other AI providers" hint="Bring context from another assistant. Thunder gives you a prompt to fetch it."><button type="button" className="btn" onClick={() => setDlg('import')}>Import</button></Row>
      <Row label="Export memory" hint="Save global notes as a .zip of Markdown files."><button type="button" className="btn" onClick={() => void safe(api.call('exportMemory')).then((p) => p && toast('Exported'))}>Export</button></Row>
      {dlg === 'memory' && <MemoryDialog onClose={() => setDlg(null)} />}
      {dlg === 'import' && <ImportDialog onClose={() => setDlg(null)} />}
    </div>
  )
}

function GitHubCard() {
  const login = useStore((st) => st.login)
  const [st, setSt] = useState<{ installed: boolean; signedIn: boolean; user: string | null } | null>(null)
  const refresh = () => void api.call('githubStatus').then(setSt)
  useEffect(refresh, [])
  useEffect(() => {
    if (login?.engine === 'github' && login.done) refresh()
  }, [login?.done])
  const mine = login?.engine === 'github' ? (login as any) : null
  return (
    <div className="card" style={{ padding: '12px 14px', marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <ConnectorIcon name="github" />
        <div style={{ flexGrow: 1 }}>
          <div style={{ fontWeight: 600 }}>GitHub</div>
          <div style={{ fontSize: 12, color: 'var(--tx3)' }}>{!st ? 'Checking…' : !st.installed ? 'GitHub CLI not installed (brew install gh)' : st.signedIn ? `Signed in as ${st.user}` : 'Signed out'} · used to review pull requests you paste</div>
        </div>
        {st?.installed && !st.signedIn && !(mine && !mine.done) && <button type="button" className="btn pr" onClick={() => { set({ login: { engine: 'github' } }); void api.call('githubLogin') }}>Sign in</button>}
      </div>
      {mine && !mine.done && mine.code && (
        <div style={{ fontSize: 12.5, color: 'var(--tx2)' }}>
          Enter this code on GitHub's page: <span className="mono" style={{ fontSize: 18, letterSpacing: 2, color: 'var(--tx)', userSelect: 'all' }}>{mine.code}</span>
          <button type="button" className="btn gh" onClick={() => void api.call('openExternal', mine.url)}>Open github.com/login/device</button>
        </div>
      )}
      {mine?.done && !mine.ok && <div style={{ fontSize: 12.5, color: 'var(--bd)' }}>{mine.error ?? 'Sign-in did not finish.'}</div>}
    </div>
  )
}

const WORK = ['Engineering', 'Data science', 'Design', 'Product management', 'Research', 'Education', 'Writing', 'Operations', 'Other']

function Account() {
  const profile = useStore((st) => st.profile)
  const [device, setDevice] = useState<Awaited<ReturnType<typeof api.call<'device'>>> | null>(null)
  useEffect(() => void api.call('device').then(setDevice), [])
  if (!profile) return null
  const saveP = (p: Partial<typeof profile>) => void safe(api.call('saveProfile', p)).then((r) => r && set({ profile: r }))
  return (
    <div>
      <H>Profile</H>
      <Row label="Profile photo" hint="PNG, JPEG or WebP, up to 10 MB.">
        {profile.photo ? <img src={profile.photo} alt="" style={{ width: 32, height: 32, borderRadius: 99, objectFit: 'cover' }} /> : <span style={{ width: 32, height: 32, borderRadius: 99, background: '#6D5BD0', display: 'inline-block' }} />}
        <button type="button" className="btn" onClick={() => void safe(api.call('pickPhoto')).then((r) => r && set({ profile: r }))}>Choose</button>
        {profile.photo && <button type="button" className="btn gh" onClick={() => saveP({ photo: null })}>Remove</button>}
      </Row>
      <Row label="Full name"><input className="inp" style={{ width: 220 }} defaultValue={profile.name} onBlur={(e) => saveP({ name: e.target.value.trim() })} aria-label="Full name" /></Row>
      <Row label="What should the models call you?" hint="Added to your instructions for both tools."><input className="inp" style={{ width: 220 }} defaultValue={profile.callName} onBlur={(e) => saveP({ callName: e.target.value.trim() })} aria-label="What should the models call you" /></Row>
      <Row label="What best describes your work?" hint="Added to your instructions for both tools.">
        <Dropdown label="Work" align="right" value={profile.work} onChange={(work) => saveP({ work })} options={[{ value: '', label: 'Choose' }, ...WORK.map((w) => ({ value: w, label: w }))]} />
      </Row>
      <H>This device</H>
      {device && <Row label={device.name} hint={`${device.platform} · ${device.arch}`}><span className="srow-d" style={{ margin: 0 }}>This Mac</span></Row>}
      {device?.engines.map((e) => <Row key={e.engine} label={e.engine === 'claude' ? 'Claude Code' : 'Codex'} hint={e.path ? e.path.replace(/^\/Users\/[^/]+/, '~') : 'Not installed'}><span className="srow-d mono" style={{ margin: 0 }}>{e.version ?? '—'}</span></Row>)}
      <H>Security</H>
      <Row label="Claude account" hint="Two-step verification, signed-in devices and deleting your account are on Anthropic's site."><button type="button" className="btn" onClick={() => void api.call('openExternal', 'https://claude.ai/settings/account')}>Open</button></Row>
      <Row label="ChatGPT account" hint="Security and devices for your ChatGPT plan are on OpenAI's site."><button type="button" className="btn" onClick={() => void api.call('openExternal', 'https://chatgpt.com/#settings/Security')}>Open</button></Row>
      <H>Data</H>
      <Row label="Delete all Thunder data on this Mac" hint="Chats, plans, memory, rules, settings, files uploaded into Thunder projects and pasted images. Your original files and Claude Code and Codex session files stay.">
        <button type="button" className="btn dn" onClick={() => { if (confirm('Delete all of Thunder’s local data, including files uploaded into Thunder projects and pasted images? Originals on your Mac are not touched. This cannot be undone.')) void safe(api.call('deleteAllLocalData')).then(() => window.location.reload()) }}>Delete</button>
      </Row>
    </div>
  )
}

function Accounts() {
  const engines = useStore((st) => st.engines)
  return (
    <div>
      <Note>Thunder runs the official programs on this Mac. Each signs in on its maker's page and keeps its own tokens; Thunder never sees them. To switch accounts, sign out and sign in again.</Note>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(265px, 100%), 1fr))', gap: 12, marginTop: 10 }}>
        <ProviderCard e={engines.find((e) => e.engine === 'claude')} />
        <ProviderCard e={engines.find((e) => e.engine === 'codex')} />
      </div>
      <GitHubCard />
    </div>
  )
}

function UsageSettings() {
  const engines = useStore((st) => st.engines)
  return (
    <div>
      <Note>Codex reports its limits and credits. Claude Code reports its 5-hour and weekly use after each reply; Thunder keeps the last reading.</Note>
      {engines.map((e) => (
        <div key={e.engine}>
          {e.windows.map((w) => (
            <Row key={w.label} label={`${e.engine === 'claude' ? 'Claude' : 'Codex'} · ${w.label}`} hint={`${w.exact ? 'Reported' : 'Estimated'}${w.resetsAt ? ` · resets ${new Date(w.resetsAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}`}>
              <span className="meter-bar" style={{ width: 90 }}><i style={{ width: `${Math.min(100, w.usedPercent)}%`, background: w.usedPercent >= 90 ? 'var(--bd)' : w.usedPercent >= 75 ? 'var(--wn)' : e.engine === 'claude' ? 'var(--cl)' : 'var(--cx)' }} /></span>
              <span style={{ fontSize: 13, width: 70, textAlign: 'right' }}>{Math.round(w.usedPercent)}% used</span>
            </Row>
          ))}
          {e.credits && <Row label={`${e.engine === 'claude' ? 'Claude' : 'Codex'} · ${e.credits.label}`} hint="Reported"><span style={{ fontSize: 13 }}>{e.credits.detail}</span></Row>}
          {e.signedIn && !e.windows.length && <Row label={e.engine === 'claude' ? 'Claude' : 'Codex'} hint="No reading yet. It appears after the first reply."><span /></Row>}
        </div>
      ))}
      <Row label="Usage by model" hint="Last 7 days, by model and tier."><button type="button" className="btn" onClick={() => set({ settingsOpen: false, page: 'usage' })}>Open</button></Row>
    </div>
  )
}

function Notifications({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  return (
    <div>
      <Note>Shown by macOS when Thunder is in the background.</Note>
      <Row label="When a task finishes" hint="A plan or thread is done, or finished with problems."><Toggle label="When a task finishes" on={s.notifyDone} onChange={(notifyDone) => save({ notifyDone })} /></Row>
      <Row label="When Thunder needs your approval" hint="A command, edit or connector write is waiting for you."><Toggle label="When Thunder needs your approval" on={s.notifyApproval} onChange={(notifyApproval) => save({ notifyApproval })} /></Row>
    </div>
  )
}

const SHORTCUTS: [string, string][] = [
  ['⌘N', 'New chat'],
  ['⌘K', 'Search chats, or type “outline” for the conversation outline'],
  ['⌘,', 'Settings'],
  ['⌘\\', 'Show or hide the side panel'],
  ['⌘B', 'Show or hide the sidebar'],
  ['⌘[ / ⌘]', 'Back and forward'],
  ['⌘O', 'Open a project folder'],
  ['↵', 'Send'],
  ['⇧↵', 'New line'],
  ['⌘⇧P', 'Switch permissions mode'],
  ['⌘↵', 'Run the waiting plan'],
  ['/', 'Search (with single-key shortcuts on)'],
  ['Esc', 'Close dialogs']
]

export function SettingsModal() {
  const open = useStore((st) => st.settingsOpen)
  const s = useStore((st) => st.settings)
  const want = useStore((st) => st.settingsTab)
  const [tab, setTab] = useState<Tab>('appearance')
  const [q, setQ] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!open) setQ('')
    if (!open || !want) return
    const target = want === 'general' ? 'appearance' : want === 'profile' ? 'account' : want
    const item = SETTINGS_ITEMS.find((item) => item.id === target)
    if (item) setTab(item.id)
    setQ('')
    set({ settingsTab: null })
  }, [open, want])
  if (!open || !s) return null
  const save = (p: Partial<Settings>) => void safe(api.call('saveSettings', p))
  const query = q.trim().toLowerCase()
  const words = query.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const matches = SETTINGS_ITEMS.filter((item) => {
    const terms = `${item.label} ${item.summary} ${item.keys}`.toLowerCase().split(/[^\p{L}\p{N}]+/u)
    return words.length > 0 && words.every((word) => terms.some((term) => term.startsWith(word)))
  }).sort((a, b) => Number(b.label.toLowerCase().includes(query)) - Number(a.label.toLowerCase().includes(query)))
  const selected = SETTINGS_ITEMS.find((item) => item.id === tab)!
  const choose = (id: Tab, fromSearch = false) => {
    setTab(id)
    setQ('')
    if (fromSearch) requestAnimationFrame(() => heading.current?.focus())
  }
  const render = (t: Tab) => {
    switch (t) {
      case 'account': return <Account />
      case 'accounts': return <Accounts />
      case 'local-models': return <LocalModelsPage />
      case 'dia': return <DiaAssistantSettings />
      case 'dia-ai': return <DiaSettingsPage />
      case 'usage': return <UsageSettings />
      case 'appearance': return <Appearance s={s} save={save} />
      case 'personal': return <Personal s={s} save={save} />
      case 'permissions': return <Permissions s={s} save={save} />
      case 'orchestrator': return <Orchestrator s={s} save={save} />
      case 'notifications': return <Notifications s={s} save={save} />
      case 'connectors': return <PluginsBody />
      case 'code': return <Code s={s} save={save} />
      case 'shortcuts': return <Shortcuts />
    }
  }
  const close = () => set({ settingsOpen: false })
  return (
    <Modal label="Settings" close={close}>
      <div className="settings-dlg rise">
        <header className="settings-title">
          <span><I n="gear" s={18} />Settings</span>
          <button type="button" className="ib" aria-label="Close settings" title="Close (Esc)" onClick={close}><I n="close" s={18} /></button>
        </header>
        <div className="settings-layout">
          <div className="settings-sidebar">
            <div className="surface-search settings-search">
              <I n="search" s={16} />
              <input ref={search} placeholder="Search settings" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search settings" onKeyDown={(e) => {
                if (e.key === 'Enter' && matches[0]) choose(matches[0].id, true)
              }} />
              {q && <button type="button" className="ib" aria-label="Clear settings search" onClick={() => { setQ(''); search.current?.focus() }}><I n="x" s={14} /></button>}
            </div>
            <nav className="settings-nav scroll" aria-label="Settings categories">
              {NAV.map((group) => (
                <div key={group.label} className="settings-nav-group">
                  <div className="settings-group-label">{group.label}</div>
                  {group.items.map((item) => (
                    <button key={item.id} type="button" aria-current={!query && tab === item.id ? 'page' : undefined} className={`si ${!query && tab === item.id ? 'on' : ''}`} onClick={() => choose(item.id)}>
                      <I n={item.icon} s={16} /><span className="tx">{item.label}</span>{item.id === 'local-models' && <LocalDownloadMark />}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </div>
          <div className="scroll settings-body" tabIndex={0} role="region" aria-label={query ? "Settings results" : selected.label} key={query ? 'search' : tab}>
            {query ? (
              <>
                <header className="surface-heading settings-heading"><h2>Search results</h2></header>
                {matches.length ? <div className="settings-results">
                  {matches.map((item) => (
                    <button key={item.id} type="button" onClick={() => choose(item.id, true)}>
                      <span className="surface-icon"><I n={item.icon} s={18} /></span>
                      <span><strong>{item.label}</strong><small>{item.summary}</small></span>
                      <I n="chevr" s={16} />
                    </button>
                  ))}
                </div> : <p className="settings-no-results" role="status">No settings match “{q.trim()}”.</p>}
              </>
            ) : (
              <>
                <header className="surface-heading settings-heading">
                  <span className="surface-icon"><I n={selected.icon} s={21} /></span>
                  <h2 ref={heading} tabIndex={-1}>{selected.label}</h2>
                  <p>{selected.summary}</p>
                </header>
                {render(tab)}
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}

function Shortcuts() {
  return (
    <div>
      {SHORTCUTS.map(([k, l]) => (
        <Row key={k} label={l}><span className="pill mono" style={{ minWidth: 44, justifyContent: 'center' }}>{k}</span></Row>
      ))}
    </div>
  )
}
