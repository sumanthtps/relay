import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { I, ConnectorIcon } from './icons'
import { ProviderCard } from './Providers'
import { ExtensionsBody } from './Pages'
import { PERM_MODES } from './Composer'
import { Markdown } from './md'
import { Dropdown, type Option } from './Dropdown'
import { api, safe, set, toast, useStore } from './store'
import type { Effort, EngineId, OrchestratorMode, PermMode, Settings, SubtaskKind } from '../../shared/types'
import type { RoutingRule } from '../../core/router'

export const EFFORT_OPTIONS: Option<Effort>[] = [
  { value: 'low', label: 'Low', hint: 'Fastest, lightest on your limits' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max', hint: 'Slowest, heaviest on your limits' }
]

export function modelOptions(catalog: import('../../shared/types').ModelInfo[]): Option<string>[] {
  return catalog.map((m) => ({ value: m.id, label: m.label, group: m.engine === 'claude' ? 'Claude Code' : 'Codex', right: <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{m.tier}</span>, icon: <span className="dot" style={{ background: m.engine === 'claude' ? 'var(--cl)' : 'var(--cx)' }} /> }))
}

type Tab = 'account' | 'accounts' | 'usage' | 'appearance' | 'personal' | 'permissions' | 'orchestrator' | 'notifications' | 'connectors' | 'code' | 'shortcuts'

const NAV: ({ id: Tab; label: string; icon: string; keys: string } | 'sep')[] = [
  { id: 'account', label: 'Account', icon: 'user', keys: 'profile photo name call greeting work device security delete data' },
  { id: 'accounts', label: 'Claude Code and Codex', icon: 'cpu', keys: 'sign in sign out linked accounts plan github' },
  { id: 'usage', label: 'Usage', icon: 'clock', keys: 'limits credits extra usage 5-hour weekly' },
  'sep',
  { id: 'appearance', label: 'Appearance', icon: 'palette', keys: 'theme dark light font width zoom motion contrast popups dynamic scroll shortcuts single-key' },
  { id: 'personal', label: 'Your Relay', icon: 'brain', keys: 'instructions memory search generate sensitive import export' },
  { id: 'permissions', label: 'Permissions', icon: 'shield', keys: 'permissions ask auto-run read-only full access auto-approve review waves budget countdown failover always allowed' },
  { id: 'orchestrator', label: 'Orchestrator', icon: 'threads', keys: 'orchestrator default model effort routing rules workers near-limit' },
  { id: 'notifications', label: 'Notifications', icon: 'bell', keys: 'notifications finished approval' },
  'sep',
  { id: 'connectors', label: 'Plugins', icon: 'plug', keys: 'plugins connectors skills commands mcp github slack linear notion gmail drive calendar chrome' },
  { id: 'code', label: 'Code', icon: 'code', keys: 'code theme font size claude program codex program' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard', keys: 'keyboard shortcuts' }
]

export const CODE_THEMES: Record<string, { label: string; mode: 'light' | 'dark'; vars: Record<string, string> }> = {
  'relay-paper': { label: 'Relay Paper', mode: 'light', vars: { bg: '#F6F5F2', fg: '#24292e', kw: '#b3261e', str: '#0b6b3a', fn: '#5b3fc4', cm: '#7a7770', num: '#1f5fbf', bi: '#a5520b' } },
  'relay-daylight': { label: 'Relay Daylight', mode: 'light', vars: { bg: '#FFFFFF', fg: '#1d1c1a', kw: '#3f51d8', str: '#137257', fn: '#9b3fb5', cm: '#8f8d87', num: '#b0532a', bi: '#8f5a00' } },
  'relay-night': { label: 'Relay Night', mode: 'dark', vars: { bg: '#161615', fg: '#EDECE9', kw: '#F49B9B', str: '#86D9A6', fn: '#A5B4FC', cm: '#7f7d77', num: '#F0C27A', bi: '#E3A17A' } },
  'relay-ink': { label: 'Relay Ink', mode: 'dark', vars: { bg: '#0f1117', fg: '#d8dee9', kw: '#c792ea', str: '#c3e88d', fn: '#82aaff', cm: '#697098', num: '#f78c6c', bi: '#ffcb6b' } }
}

export const FONTS: Record<string, string> = {
  system: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  inter: 'Inter, -apple-system, system-ui, sans-serif',
  serif: 'ui-serif, Georgia, "Iowan Old Style", serif',
  mono: 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace'
}

const SearchCtx = createContext('')

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const q = useContext(SearchCtx).toLowerCase()
  if (q && !`${label} ${hint ?? ''}`.toLowerCase().includes(q)) return null
  return (
    <div className="srow">
      <div style={{ flexGrow: 1, minWidth: 0 }}>
        <div className="srow-t">{label}</div>
        {hint && <div className="srow-d">{hint}</div>}
      </div>
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6 }}>{children}</div>
    </div>
  )
}

export function H({ children }: { children: ReactNode }) {
  const q = useContext(SearchCtx)
  if (q) return null
  return <div className="sh">{children}</div>
}

export function Note({ children }: { children: ReactNode }) {
  const q = useContext(SearchCtx)
  if (q) return null
  return <div className="snote">{children}</div>
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="sw" aria-label={label}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="tr"><span className="kn" /></span>
    </label>
  )
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.v} type="button" className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>{o.l}</button>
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

function Appearance({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  return (
    <div>
      <H>Appearance</H>
      <Row label="Theme"><Seg value={s.theme} options={[{ v: 'light', l: 'Light' }, { v: 'dark', l: 'Dark' }, { v: 'system', l: 'System' }]} onChange={(theme) => save({ theme })} /></Row>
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
  const q = useContext(SearchCtx)
  return (
    <div>
      <H>Code</H>
      {!q && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '8px 0 4px' }}>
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
      )}
      <Row label="Code font" hint="Your own monospace font for code and command output. Empty uses the default.">
        <input className="inp" style={{ width: 200 }} placeholder="e.g. Berkeley Mono" defaultValue={s.codeFont} onBlur={(e) => save({ codeFont: e.target.value.trim() })} />
      </Row>
      <Row label="Code font size" hint="Code blocks, diffs and command output.">
        <Dropdown label="Code font size" align="right" value={s.codeFontSize} onChange={(codeFontSize) => save({ codeFontSize })} options={[11, 12, 13, 14, 15, 16].map((n) => ({ value: n, label: `${n} px` }))} />
      </Row>
      <H>Programs</H>
      <Row label="claude program" hint="Empty: found on your PATH or inside the Claude app."><input className="inp" style={{ width: 260 }} defaultValue={s.claudePathOverride ?? ''} onBlur={(e) => save({ claudePathOverride: e.target.value.trim() || null })} /></Row>
      <Row label="codex program" hint="Empty: found on your PATH."><input className="inp" style={{ width: 260 }} defaultValue={s.codexPathOverride ?? ''} onBlur={(e) => save({ codexPathOverride: e.target.value.trim() || null })} /></Row>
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
      <H>Permissions</H>
      <Row label="Default permissions" hint="For new chats. Switch per chat in the composer with ⇧⇥.">
        <Dropdown<PermMode> label="Default permissions" align="right" value={s.defaultPermMode === 'acceptEdits' ? 'auto' : s.defaultPermMode} onChange={(defaultPermMode) => save({ defaultPermMode })} options={PERM_MODES.map((m) => ({ value: m.id, label: m.label, hint: m.hint, icon: <I n={m.icon} s={14} /> }))} />
      </Row>
      <Row label="Start plans automatically" hint={`When a plan is ready and you don't act, it starts after ${s.autoApproveDelaySec} seconds. Cancel on the plan card to stop it. Plans over budget always wait for you.`}><Toggle label="Start plans automatically" on={s.autoApprove} onChange={(autoApprove) => save({ autoApprove })} /></Row>
      <Row label="Review between waves" hint="Approve each group of dependent steps before it starts. Multi-wave plans will wait for you even when automatic start is on."><Toggle label="Review between waves" on={!!s.reviewWaves} onChange={(reviewWaves) => save({ reviewWaves })} /></Row>
      <Row label="Wait before starting" hint="Seconds to wait before a ready plan starts on its own."><input className="inp" style={{ width: 64 }} type="number" min={3} max={60} value={s.autoApproveDelaySec} onChange={(e) => save({ autoApproveDelaySec: Math.max(3, Math.min(60, Number(e.target.value))) })} aria-label="Wait before starting" /></Row>
      <Row label="Budget per plan" hint="Highest share of a 5-hour window one plan may use before it asks (%)."><input className="inp" style={{ width: 64 }} type="number" min={1} max={100} value={s.budgetPercentPerPlan} onChange={(e) => save({ budgetPercentPerPlan: Number(e.target.value) })} /></Row>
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
  const [rules, setRules] = useState<RoutingRule[]>([])
  const [draft, setDraft] = useState<{ kind: SubtaskKind | ''; connector: string; model: string }>({ kind: '', connector: '', model: '' })
  const load = () => void api.call('rules').then(setRules)
  useEffect(load, [])
  return (
    <div>
      <H>Orchestrator</H>
      <Row label="Routing for new chats" hint="Direct uses one model. Auto plans only when splitting the work saves usage. Plan always splits.">
        <Seg<OrchestratorMode> value={s.defaultMode} options={[{ v: 'off', l: 'Direct' }, { v: 'auto', l: 'Auto' }, { v: 'on', l: 'Plan' }]} onChange={(defaultMode) => save({ defaultMode })} />
      </Row>
      <Row label="Default model" hint="Chat model, and the planner when a plan is made.">
        <Dropdown label="Default model" align="right" value={s.defaultModel} onChange={(v) => { const m = catalog.find((x) => x.id === v); save({ defaultModel: v, defaultEngine: (m?.engine ?? s.defaultEngine) as EngineId }) }} options={modelOptions(catalog)} />
      </Row>
      <Row label="Default effort" hint="Plan steps pick their own effort.">
        <Dropdown label="Default effort" align="right" value={s.defaultEffort} onChange={(defaultEffort) => save({ defaultEffort })} options={EFFORT_OPTIONS} />
      </Row>
      <Row label="Failover" hint="When one plan hits its limit, continue on the other."><Toggle label="Failover" on={s.failover} onChange={(failover) => save({ failover })} /></Row>
      <Row label="Near-limit threshold" hint="Above this share of a window, routing moves work to the other plan (%)."><input className="inp" style={{ width: 64 }} type="number" min={10} max={99} value={s.nearLimitPercent} onChange={(e) => save({ nearLimitPercent: Number(e.target.value) })} /></Row>
      <Row label="Workers per tool" hint="Maximum concurrent workers across all plans."><input className="inp" style={{ width: 64 }} type="number" min={1} max={4} value={s.maxWorkersPerEngine} onChange={(e) => save({ maxWorkersPerEngine: Math.max(1, Math.min(4, Number(e.target.value))) })} /></Row>
      <H>Routing rules</H>
      <Note>Your rules come first, then the defaults: connector reads and summaries on a light model, routine edits on mid, hard work on heavy.</Note>
      {rules.map((r) => (
        <Row key={r.id} label={`${r.match.kind ? r.match.kind.replace('_', ' ') : ''}${r.match.connector ? ` ${r.match.connector}` : ''}`.trim() || 'Rule'} hint={`Runs on ${catalog.find((m) => m.id === r.modelId)?.label ?? r.tier}`}>
          <button type="button" className="btn gh" onClick={() => void safe(api.call('deleteRule', r.id)).then(load)}>Remove</button>
        </Row>
      ))}
      <Row label="Add a rule" hint="Pick a kind of step or a connector, and the model it should use.">
        <Dropdown<SubtaskKind | ''> label="Step kind" align="right" value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={[{ value: '', label: 'Any kind' }, ...KINDS.map((k) => ({ value: k, label: k.replace('_', ' ') }))]} />
        <input className="inp" style={{ width: 110 }} placeholder="connector" value={draft.connector} onChange={(e) => setDraft({ ...draft, connector: e.target.value })} />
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
    <div className="subdlg" role="dialog" aria-label="Relay's memory">
      <div className="subdlg-h"><span>Relay's memory · {memories.length}</span><button type="button" className="ib" aria-label="Close memory" onClick={onClose}><I n="close" s={16} /></button></div>
      <div style={{ display: 'flex', gap: 6, padding: '10px 16px' }}>
        <input className="inp" placeholder="Add something to remember" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && add.trim()) { void safe(api.call('addMemory', add)).then((m) => m && set({ memories: m })); setAdd('') } }} />
        <button type="button" className="btn" disabled={!add.trim()} onClick={() => { void safe(api.call('addMemory', add)).then((m) => m && set({ memories: m })); setAdd('') }}>Add</button>
      </div>
      {memories.length > 8 && <div style={{ padding: '0 16px 6px' }}><input className="inp" placeholder="Search memory" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
      <div className="scroll" style={{ flexGrow: 1, padding: '0 16px 12px' }}>
        {shown.length === 0 && <div className="empty">{memories.length ? 'No match.' : 'Nothing remembered yet.'}</div>}
        {shown.map((m) => (
          <div key={m.id} className="srow" style={{ padding: '8px 0' }}>
            {editId === m.id ? (
              <input className="inp" autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} onBlur={() => { void safe(api.call('editMemory', m.id, editText)).then((r) => r && set({ memories: r })); setEditId(null) }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            ) : (
              <div style={{ flexGrow: 1, minWidth: 0 }}><div className="srow-t" style={{ fontSize: 13.5 }}>{m.text}</div><div className="srow-d">{m.source === 'you' ? 'Added by you' : m.source === 'chat' ? 'From a chat' : 'Imported'} · {new Date(m.createdAt).toLocaleDateString()}</div></div>
            )}
            <button type="button" className="ib" title="Edit" aria-label="Edit memory" onClick={() => { setEditId(m.id); setEditText(m.text) }}><I n="edit" s={15} /></button>
            <button type="button" className="ib" title="Delete" aria-label="Delete memory" onClick={() => void safe(api.call('deleteMemory', m.id)).then((r) => r && set({ memories: r }))}><I n="trash" s={15} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}

const IMPORT_PROMPT = 'List everything you remember about me, one fact per line, as short plain sentences. Include my preferences, projects, tools and how I like answers. Do not add anything else.'

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <div className="subdlg" role="dialog" aria-label="Import memory">
      <div className="subdlg-h"><span>Import memory</span><button type="button" className="ib" aria-label="Close import" onClick={onClose}><I n="close" s={16} /></button></div>
      <div className="scroll" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="srow-d" style={{ margin: 0 }}>1. Copy this prompt and send it to your other assistant (ChatGPT, Gemini, claude.ai).</div>
        <div className="card" style={{ padding: '10px 12px', fontSize: 13, color: 'var(--tx2)', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ flexGrow: 1 }}>{IMPORT_PROMPT}</span>
          <button type="button" className="btn gh" onClick={() => { void navigator.clipboard.writeText(IMPORT_PROMPT); toast('Prompt copied') }}>Copy</button>
        </div>
        <div className="srow-d" style={{ margin: 0 }}>2. Paste its answer here. Each line becomes one memory.</div>
        <textarea className="inp" style={{ height: 140, padding: 10, resize: 'vertical' }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste here" />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
          <button type="button" className="btn gh" title="Adds lines from your ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md" onClick={() => void safe(api.call('importMemoryFromTools')).then((n) => { if (n !== null) { toast(`Imported ${n} from Claude Code and Codex`); void api.call('memories').then((m) => set({ memories: m })) } })}>Import from Claude Code and Codex</button>
          <button type="button" className="btn pr" disabled={!text.trim()} onClick={() => void safe(api.call('importMemory', text)).then((n) => { if (n !== null) { toast(`Imported ${n} items`); void api.call('memories').then((m) => set({ memories: m })); onClose() } })}>Import</button>
        </div>
      </div>
    </div>
  )
}

function Personal({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  const memories = useStore((st) => st.memories)
  const [instr, setInstr] = useState(s.globalInstructions)
  const [dlg, setDlg] = useState<'memory' | 'import' | null>(null)
  const q = useContext(SearchCtx)
  useEffect(() => void api.call('memories').then((m) => set({ memories: m })), [])
  const saveInstr = () => {
    if (instr === s.globalInstructions) return
    void safe(api.call('setGlobalInstructions', instr)).then((files) => files && toast(files.length ? `Saved for Claude Code and Codex` : 'Saved'))
  }
  return (
    <div>
      {!q && (
        <>
          <H>Instructions</H>
          <Note>Claude Code and Codex keep these in mind in every chat, in Relay and outside it. Relay writes them to a marked block in ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md and leaves the rest of those files alone.</Note>
          <textarea className="inp" style={{ height: 110, padding: 12, resize: 'vertical', fontSize: 14, marginTop: 8 }} placeholder="e.g. keep explanations brief and to the point" value={instr} onChange={(e) => setInstr(e.target.value)} onBlur={saveInstr} aria-label="Instructions" />
        </>
      )}
      <H>Memory</H>
      <Row label="Search and reference chats" hint="Look up relevant details in your past Relay chats and pass them to the model."><Toggle label="Search and reference chats" on={s.memorySearch} onChange={(memorySearch) => save({ memorySearch })} /></Row>
      <Row label="Generate memory from chats" hint="A light model saves notes for this chat or folder after some conversations. View them in chat under Memory. Uses a little of your plan."><Toggle label="Generate memory from chats" on={s.memoryGenerate} onChange={(memoryGenerate) => save({ memoryGenerate })} /></Row>
      <Row label="Include sensitive topics in memory" hint="Allow details such as health conditions or religious beliefs to be saved."><Toggle label="Include sensitive topics in memory" on={s.memorySensitive} onChange={(memorySensitive) => save({ memorySensitive })} /></Row>
      <Row label="Relay's memory" hint={`Manage global notes shared across chats${memories.length ? ` (${memories.length} saved)` : ''}. Kept on this Mac only.`}><button type="button" className="btn" onClick={() => setDlg('memory')}>Open</button></Row>
      <Row label="Import memory from other AI providers" hint="Bring context from another assistant. Relay gives you a prompt to fetch it."><button type="button" className="btn" onClick={() => setDlg('import')}>Import</button></Row>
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
      <Row label="Delete all Relay data on this Mac" hint="Chats, plans, memory, rules, settings, files uploaded into Relay projects and pasted images. Your original files and Claude Code and Codex session files stay.">
        <button type="button" className="btn dn" onClick={() => { if (confirm('Delete all of Relay’s local data, including files uploaded into Relay projects and pasted images? Originals on your Mac are not touched. This cannot be undone.')) void safe(api.call('deleteAllLocalData')).then(() => window.location.reload()) }}>Delete</button>
      </Row>
    </div>
  )
}

function Accounts() {
  const engines = useStore((st) => st.engines)
  const q = useContext(SearchCtx)
  if (q) return null
  return (
    <div>
      <H>Claude Code and Codex</H>
      <Note>Relay runs the official programs on this Mac. Each signs in on its maker's page and keeps its own tokens; Relay never sees them. To switch accounts, sign out and sign in again.</Note>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 10 }}>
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
      <H>Plan usage</H>
      <Note>Codex reports its limits and credits. Claude Code reports its 5-hour and weekly use after each reply; Relay keeps the last reading.</Note>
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
      <H>Notifications</H>
      <Note>Shown by macOS when Relay is in the background.</Note>
      <Row label="When a task finishes" hint="A plan or thread is done, or finished with problems."><Toggle label="When a task finishes" on={s.notifyDone} onChange={(notifyDone) => save({ notifyDone })} /></Row>
      <Row label="When Relay needs your approval" hint="A command, edit or connector write is waiting for you."><Toggle label="When Relay needs your approval" on={s.notifyApproval} onChange={(notifyApproval) => save({ notifyApproval })} /></Row>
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
  ['⇧⇥', 'Switch permissions mode'],
  ['⌘↵', 'Run the waiting plan'],
  ['/', 'Search (with single-key shortcuts on)'],
  ['Esc', 'Close dialogs']
]

export function SettingsModal() {
  const open = useStore((st) => st.settingsOpen)
  const s = useStore((st) => st.settings)
  const want = useStore((st) => st.settingsTab)
  const [tab, setTab] = useState<Tab>('personal')
  const [q, setQ] = useState('')
  useEffect(() => {
    if (open && want) {
      setTab((want === 'general' ? 'appearance' : want === 'profile' ? 'account' : want) as Tab)
      set({ settingsTab: null })
    }
  }, [open, want])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.subdlg') && !document.querySelector('.pop')) set({ settingsOpen: false })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open || !s) return null
  const save = (p: Partial<Settings>) => void safe(api.call('saveSettings', p))
  const items = NAV.filter((n): n is Exclude<typeof n, 'sep'> => n !== 'sep')
  const ql = q.trim().toLowerCase()
  const matches = ql ? items.filter((n) => `${n.label} ${n.keys}`.toLowerCase().includes(ql)) : []
  const render = (t: Tab) => {
    switch (t) {
      case 'account': return <Account />
      case 'accounts': return <Accounts />
      case 'usage': return <UsageSettings />
      case 'appearance': return <Appearance s={s} save={save} />
      case 'personal': return <Personal s={s} save={save} />
      case 'permissions': return <Permissions s={s} save={save} />
      case 'orchestrator': return <Orchestrator s={s} save={save} />
      case 'notifications': return <Notifications s={s} save={save} />
      case 'connectors': return <ExtensionsBody />
      case 'code': return <Code s={s} save={save} />
      case 'shortcuts': return <Shortcuts />
    }
  }
  return (
    <div className="modal-bg" style={{ padding: 24, alignItems: 'stretch' }} onClick={() => set({ settingsOpen: false })}>
      <div role="dialog" aria-modal="true" aria-label="Settings" className="settings-dlg rise" onClick={(e) => e.stopPropagation()}>
        <div className="settings-title">
          <span>Settings</span>
          <button type="button" className="ib" aria-label="Close settings" title="Close (Esc)" onClick={() => set({ settingsOpen: false })}><I n="close" s={18} /></button>
        </div>
        <div style={{ flexGrow: 1, minHeight: 0, display: 'flex' }}>
          <nav className="settings-nav">
            <label className="settings-search">
              <I n="search" s={16} />
              <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search settings" />
            </label>
            {NAV.map((n, i) =>
              n === 'sep' ? (
                <div key={`sep${i}`} className="settings-sep" />
              ) : (
                <button key={n.id} type="button" className={`si ${!ql && tab === n.id ? 'on' : ''}`} style={{ opacity: ql && !matches.includes(n) ? 0.4 : 1 }} onClick={() => { setTab(n.id); setQ('') }}>
                  <I n={n.icon} s={17} /><span className="tx">{n.label}</span>
                </button>
              )
            )}
          </nav>
          <div className="scroll settings-body">
            <SearchCtx.Provider value={ql}>
              {ql ? (matches.length ? matches.map((m) => <div key={m.id}>{render(m.id)}</div>) : <div className="empty">No settings match “{q}”.</div>) : render(tab)}
            </SearchCtx.Provider>
          </div>
        </div>
      </div>
    </div>
  )
}

function Shortcuts() {
  return (
    <div>
      <H>Keyboard shortcuts</H>
      {SHORTCUTS.map(([k, l]) => (
        <Row key={k} label={l}><span className="pill mono" style={{ minWidth: 44, justifyContent: 'center' }}>{k}</span></Row>
      ))}
    </div>
  )
}
