import { useEffect, useState, type ReactNode } from 'react'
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

type Tab = 'general' | 'orchestrator' | 'personal' | 'profile' | 'connectors' | 'shortcuts'

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'general', label: 'General', icon: 'palette' },
  { id: 'orchestrator', label: 'Orchestrator', icon: 'cpu' },
  { id: 'personal', label: 'Instructions and memory', icon: 'brain' },
  { id: 'profile', label: 'Profile and accounts', icon: 'user' },
  { id: 'connectors', label: 'Connectors', icon: 'plug' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard' }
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

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="row" style={{ padding: '11px 2px', alignItems: 'center' }}>
      <div style={{ flexGrow: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5 }}>{label}</div>
        {hint && <div style={{ fontSize: 12, color: 'var(--tx3)' }}>{hint}</div>}
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  )
}

function H({ children }: { children: ReactNode }) {
  return <div style={{ fontWeight: 650, fontSize: 14.5, margin: '18px 0 4px' }}>{children}</div>
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="sw" aria-label={label}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="tr"><span className="kn" /></span>
    </label>
  )
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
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

function General({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  return (
    <div>
      <Row label="Theme"><Seg value={s.theme} options={[{ v: 'light', l: 'Light' }, { v: 'dark', l: 'Dark' }, { v: 'system', l: 'System' }]} onChange={(theme) => save({ theme })} /></Row>
      <Row label="Interface font" hint="Font for the whole interface: menus, sidebars and panels.">
        <Dropdown label="Interface font" align="right" value={s.interfaceFont} onChange={(interfaceFont) => save({ interfaceFont })} options={[{ value: 'system', label: 'Default · System' }, { value: 'inter', label: 'Inter' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Monospace' }]} />
      </Row>
      <Row label="Response font">
        <Dropdown label="Response font" align="right" value={s.responseFont} onChange={(responseFont) => save({ responseFont })} options={[{ value: 'match', label: 'Match interface' }, { value: 'system', label: 'System' }, { value: 'inter', label: 'Inter' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Monospace' }]} />
      </Row>
      <Row label="Transcript width" hint="How wide the conversation and message box can get."><Seg value={s.transcriptWidth} options={[{ v: 'narrow', l: 'Narrow' }, { v: 'medium', l: 'Medium' }, { v: 'wide', l: 'Wide' }]} onChange={(transcriptWidth) => save({ transcriptWidth })} /></Row>
      <Row label="Zoom">
        <Dropdown label="Zoom" align="right" value={s.zoom} onChange={(zoom) => save({ zoom })} options={[80, 90, 100, 110, 125, 150].map((z) => ({ value: z, label: `${z}%` }))} />
      </Row>
      <H>Accessibility</H>
      <Row label="Motion" hint="Reduce motion in the app, or follow your system setting."><Seg value={s.motion} options={[{ v: 'system', l: 'System' }, { v: 'reduce', l: 'Reduce' }, { v: 'full', l: 'Full' }]} onChange={(motion) => save({ motion })} /></Row>
      <Row label="Contrast" hint="Increase colour contrast for text and UI, or follow your system setting."><Seg value={s.contrast} options={[{ v: 'system', l: 'System' }, { v: 'more', l: 'More' }, { v: 'normal', l: 'Normal' }]} onChange={(contrast) => save({ contrast })} /></Row>
      <Row label="Popups" hint="Keep popups on screen until you close them, or dismiss them after a few seconds."><Seg value={s.popups} options={[{ v: 'auto', l: 'Auto-dismiss' }, { v: 'keep', l: 'Keep' }]} onChange={(popups) => save({ popups })} /></Row>
      <Row label="Dynamic conversations" hint="Load only the latest messages in long chats. Screen readers cannot reach the unloaded ones. Press ⌘K and type “outline” for the conversation outline."><Toggle label="Dynamic conversations" on={s.virtualization} onChange={(virtualization) => save({ virtualization })} /></Row>
      <Row label="Scroll to the bottom on send" hint="Turn off to stay where you are reading."><Toggle label="Scroll to the bottom on send" on={s.scrollOnSend} onChange={(scrollOnSend) => save({ scrollOnSend })} /></Row>
      <Row label="Single-key shortcuts" hint="Start typing anywhere to write a message, and press / to search."><Toggle label="Single-key shortcuts" on={s.singleKey} onChange={(singleKey) => save({ singleKey })} /></Row>
      <H>Code</H>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '8px 0' }}>
        {(['light', 'dark'] as const).map((mode) => {
          const key = mode === 'light' ? 'codeThemeLight' : 'codeThemeDark'
          return (
            <div key={mode}>
              <div style={{ marginBottom: 4 }}><Dropdown label={`Code theme in ${mode} mode`} value={s[key]} onChange={(v) => save({ [key]: v } as Partial<Settings>)} options={Object.entries(CODE_THEMES).filter(([, t]) => t.mode === mode).map(([id, t]) => ({ value: id, label: t.label, hint: mode === 'light' ? 'Used in light mode' : 'Used in dark mode' }))} /></div>
              <CodePreview theme={s[key]} />
            </div>
          )
        })}
      </div>
      <Row label="Code font" hint="Use your own monospace font for code and command output. Leave empty for the default.">
        <input className="inp" style={{ width: 200 }} placeholder="e.g. Berkeley Mono" defaultValue={s.codeFont} onBlur={(e) => save({ codeFont: e.target.value.trim() })} />
      </Row>
      <Row label="Code font size" hint="Applies to code blocks, diffs and command output.">
        <Dropdown label="Code font size" align="right" value={s.codeFontSize} onChange={(codeFontSize) => save({ codeFontSize })} options={[11, 12, 13, 14, 15, 16].map((n) => ({ value: n, label: n === 13 ? 'Default · 13 px' : `${n} px` }))} />
      </Row>
    </div>
  )
}

const KINDS: SubtaskKind[] = ['connector_read', 'connector_write', 'search_code', 'summarize', 'extract', 'edit_small', 'edit_multi', 'refactor', 'debug_hard', 'test_write', 'docs', 'review', 'answer']

function Orchestrator({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  const catalog = useStore((st) => st.catalog)
  const projects = useStore((st) => st.projects)
  const [rules, setRules] = useState<RoutingRule[]>([])
  const [allow, setAllow] = useState<string[]>([])
  const [draft, setDraft] = useState<{ kind: SubtaskKind | ''; connector: string; model: string }>({ kind: '', connector: '', model: '' })
  const load = () => {
    void api.call('rules').then(setRules)
    void api.call('allowRules').then(setAllow)
  }
  useEffect(load, [])
  return (
    <div>
      <Row label="Orchestrator for new chats" hint="Auto plans only when a plan is likely to save usage.">
        <Seg<OrchestratorMode> value={s.defaultMode} options={[{ v: 'off', l: 'Off' }, { v: 'auto', l: 'Auto' }, { v: 'on', l: 'Plan' }]} onChange={(defaultMode) => save({ defaultMode })} />
      </Row>
      <Row label="Default model" hint="Chat model, and the planner when a plan is made.">
        <Dropdown label="Default model" align="right" value={s.defaultModel} onChange={(v) => { const m = catalog.find((x) => x.id === v); save({ defaultModel: v, defaultEngine: (m?.engine ?? s.defaultEngine) as EngineId }) }} options={modelOptions(catalog)} />
      </Row>
      <Row label="Default effort">
        <Dropdown label="Default effort" align="right" value={s.defaultEffort} onChange={(defaultEffort) => save({ defaultEffort })} options={EFFORT_OPTIONS} />
      </Row>
      <Row label="Default permissions" hint="For new chats. Switch per chat in the composer with ⇧⇥.">
        <Dropdown<PermMode> label="Default permissions" align="right" width={300} value={s.defaultPermMode} onChange={(defaultPermMode) => save({ defaultPermMode })} options={PERM_MODES.map((m) => ({ value: m.id, label: m.label, hint: m.hint, icon: <I n={m.icon} s={14} /> }))} />
      </Row>
      <Row label="Auto-approve plans within budget" hint="Writes to outside systems and destructive commands still ask."><Toggle label="Auto-approve" on={s.autoApprove} onChange={(autoApprove) => save({ autoApprove })} /></Row>
      <Row label="Countdown before an auto-approved plan starts" hint="Seconds"><input className="inp" style={{ width: 70 }} type="number" min={0} max={30} value={s.autoApproveDelaySec} onChange={(e) => save({ autoApproveDelaySec: Number(e.target.value) })} /></Row>
      <Row label="Budget per plan" hint="Highest share of a 5-hour window one plan may use before it asks."><input className="inp" style={{ width: 70 }} type="number" min={1} max={100} value={s.budgetPercentPerPlan} onChange={(e) => save({ budgetPercentPerPlan: Number(e.target.value) })} /></Row>
      <Row label="Failover" hint="When one plan hits its limit, continue on the other."><Toggle label="Failover" on={s.failover} onChange={(failover) => save({ failover })} /></Row>
      <Row label="Near-limit threshold" hint="Above this, routing moves work to the other plan."><input className="inp" style={{ width: 70 }} type="number" min={10} max={99} value={s.nearLimitPercent} onChange={(e) => save({ nearLimitPercent: Number(e.target.value) })} /></Row>
      <Row label="Workers per tool" hint="Parallel steps per plan. Keep it low to stay human-paced."><input className="inp" style={{ width: 70 }} type="number" min={1} max={4} value={s.maxWorkersPerEngine} onChange={(e) => save({ maxWorkersPerEngine: Math.max(1, Math.min(4, Number(e.target.value))) })} /></Row>
      <H>Routing rules</H>
      <div style={{ fontSize: 12.5, color: 'var(--tx3)', marginBottom: 6 }}>Your rules come first, then the defaults: connector reads and summaries on a light model, routine edits on mid, hard work on heavy.</div>
      {rules.map((r) => (
        <div key={r.id} className="row" style={{ padding: '6px 2px' }}>
          <span style={{ flexGrow: 1, fontSize: 13 }}>{r.match.kind ?? ''}{r.match.connector ? ` ${r.match.connector}` : ''} → {catalog.find((m) => m.id === r.modelId)?.label ?? r.tier}</span>
          <button type="button" className="ib" aria-label="Delete rule" onClick={() => void safe(api.call('deleteRule', r.id)).then(load)}><I n="trash" s={13} /></button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
        <Dropdown<SubtaskKind | ''> label="Step kind" value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={[{ value: '', label: 'Any kind' }, ...KINDS.map((k) => ({ value: k, label: k.replace('_', ' ') }))]} />
        <input className="inp" style={{ width: 150 }} placeholder="Connector, e.g. linear" value={draft.connector} onChange={(e) => setDraft({ ...draft, connector: e.target.value })} />
        <Dropdown label="Model" value={draft.model} onChange={(model) => setDraft({ ...draft, model })} options={[{ value: '', label: 'Pick a model' }, ...modelOptions(catalog)]} />
        <button type="button" className="btn" disabled={!draft.model || (!draft.kind && !draft.connector)} onClick={() => { const m = catalog.find((x) => x.id === draft.model)!; void safe(api.call('saveRule', { id: crypto.randomUUID(), match: { kind: draft.kind || undefined, connector: draft.connector || undefined }, engine: m.engine, modelId: m.id, tier: m.tier, priority: 20 })).then(() => { setDraft({ kind: '', connector: '', model: '' }); load() }) }}>Add rule</button>
      </div>
      {allow.length > 0 && (
        <>
          <H>Always allowed</H>
          <div style={{ fontSize: 12.5, color: 'var(--tx3)', marginBottom: 4 }}>Saved when you press Always on a prompt. Destructive commands always ask.</div>
          {allow.map((k) => (
            <div key={k} className="row" style={{ padding: '6px 2px' }}>
              <span className="mono" style={{ flexGrow: 1 }}>{k.includes('|') ? k.split('|').slice(1).join('|') : k}</span>
              <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{k.includes('|') ? (k.startsWith('*|') ? 'all chats' : (projects.find((p) => k.startsWith(p.id + '|'))?.name ?? 'project')) : 'all chats'}</span>
              <button type="button" className="ib" aria-label={`Remove ${k}`} onClick={() => void safe(api.call('removeAllowRule', k)).then(load)}><I n="trash" s={13} /></button>
            </div>
          ))}
        </>
      )}
      <H>Programs</H>
      <Row label="claude program" hint="Empty: found on your PATH or inside the Claude app."><input className="inp" style={{ width: 280 }} defaultValue={s.claudePathOverride ?? ''} onBlur={(e) => save({ claudePathOverride: e.target.value.trim() || null })} /></Row>
      <Row label="codex program"><input className="inp" style={{ width: 280 }} defaultValue={s.codexPathOverride ?? ''} onBlur={(e) => save({ codexPathOverride: e.target.value.trim() || null })} /></Row>
    </div>
  )
}

function Personal({ s, save }: { s: Settings; save: (p: Partial<Settings>) => void }) {
  const memories = useStore((st) => st.memories)
  const [instr, setInstr] = useState(s.globalInstructions)
  const [add, setAdd] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [importText, setImportText] = useState('')
  const [showImport, setShowImport] = useState(false)
  useEffect(() => void api.call('memories').then((m) => set({ memories: m })), [])
  return (
    <div>
      <H>Instructions</H>
      <div style={{ fontSize: 12.5, color: 'var(--tx3)', marginBottom: 6 }}>Both Claude Code and Codex follow these in every chat. Relay writes them into a marked block in ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md; the rest of those files is left alone.</div>
      <textarea className="inp" style={{ height: 96, padding: 10, resize: 'vertical' }} placeholder="e.g. keep explanations brief and to the point" value={instr} onChange={(e) => setInstr(e.target.value)} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
        <button type="button" className="btn" disabled={instr === s.globalInstructions} onClick={() => void safe(api.call('setGlobalInstructions', instr)).then((files) => files && toast(files.length ? `Saved to ${files.map((f) => f.replace(/^\/Users\/[^/]+/, '~')).join(' and ')}` : 'Saved'))}>Save</button>
      </div>
      <H>Memory</H>
      <div style={{ fontSize: 12.5, color: 'var(--tx3)', marginBottom: 4 }}>Relay keeps its own memory on this Mac. It cannot read or change your claude.ai or ChatGPT memory.</div>
      <Row label="Search and reference chats" hint="Look up relevant details in your past Relay chats and pass them along."><Toggle label="Search and reference chats" on={s.memorySearch} onChange={(memorySearch) => save({ memorySearch })} /></Row>
      <Row label="Generate memory from chats" hint="A light model notes lasting facts after some chats. Uses a little plan usage."><Toggle label="Generate memory from chats" on={s.memoryGenerate} onChange={(memoryGenerate) => save({ memoryGenerate })} /></Row>
      <Row label="Include sensitive topics in memory" hint="Allow details such as health or religious beliefs to be saved."><Toggle label="Include sensitive topics" on={s.memorySensitive} onChange={(memorySensitive) => save({ memorySensitive })} /></Row>
      <H>Relay's memory · {memories.length}</H>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <input className="inp" placeholder="Add something to remember" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && add.trim()) { void safe(api.call('addMemory', add)); setAdd('') } }} />
        <button type="button" className="btn" disabled={!add.trim()} onClick={() => { void safe(api.call('addMemory', add)); setAdd('') }}>Add</button>
      </div>
      <div style={{ maxHeight: 220, overflow: 'auto' }}>
        {memories.map((m) => (
          <div key={m.id} className="row" style={{ padding: '6px 2px' }}>
            {editId === m.id ? (
              <input className="inp" autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} onBlur={() => { void safe(api.call('editMemory', m.id, editText)); setEditId(null) }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            ) : (
              <span style={{ flexGrow: 1, fontSize: 13 }}>{m.text} <span style={{ color: 'var(--tx3)', fontSize: 11.5 }}>· {m.source}</span></span>
            )}
            <button type="button" className="ib" aria-label="Edit memory" onClick={() => { setEditId(m.id); setEditText(m.text) }}><I n="edit" s={13} /></button>
            <button type="button" className="ib" aria-label="Delete memory" onClick={() => void safe(api.call('deleteMemory', m.id))}><I n="trash" s={13} /></button>
          </div>
        ))}
      </div>
      <Row label="Import memory" hint="Paste memory exported from another AI assistant, or pull from your user-level CLAUDE.md and AGENTS.md.">
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn gh" onClick={() => void safe(api.call('importMemoryFromTools')).then((n) => n !== null && toast(`Imported ${n} items`))}>From Claude Code and Codex</button>
          <button type="button" className="btn gh" onClick={() => setShowImport(!showImport)}>Paste</button>
        </div>
      </Row>
      {showImport && (
        <div style={{ margin: '6px 0' }}>
          <div style={{ fontSize: 12, color: 'var(--tx3)', marginBottom: 4 }}>In the other assistant, ask: “List everything you remember about me, one fact per line.” Paste the answer here.</div>
          <textarea className="inp" style={{ height: 90, padding: 8 }} value={importText} onChange={(e) => setImportText(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
            <button type="button" className="btn" disabled={!importText.trim()} onClick={() => void safe(api.call('importMemory', importText)).then((n) => { if (n !== null) { toast(`Imported ${n} items`); setImportText(''); setShowImport(false) } })}>Import</button>
          </div>
        </div>
      )}
      <Row label="Export memory" hint="Download your memory as a .zip of Markdown files."><button type="button" className="btn gh" onClick={() => void safe(api.call('exportMemory'))}>Export</button></Row>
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

function Profile() {
  const profile = useStore((st) => st.profile)
  const engines = useStore((st) => st.engines)
  const [device, setDevice] = useState<Awaited<ReturnType<typeof api.call<'device'>>> | null>(null)
  useEffect(() => void api.call('device').then(setDevice), [])
  if (!profile) return null
  const saveP = (p: Partial<typeof profile>) => void safe(api.call('saveProfile', p)).then((r) => r && set({ profile: r }))
  return (
    <div>
      <H>Profile</H>
      <Row label="Profile photo" hint="PNG, JPEG or WebP, up to 10 MB.">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {profile.photo ? <img src={profile.photo} alt="" style={{ width: 36, height: 36, borderRadius: 99, objectFit: 'cover' }} /> : <span style={{ width: 36, height: 36, borderRadius: 99, background: '#6D5BD0', display: 'inline-block' }} />}
          <button type="button" className="btn gh" onClick={() => void safe(api.call('pickPhoto')).then((r) => r && set({ profile: r }))}>Choose</button>
          {profile.photo && <button type="button" className="btn gh" onClick={() => saveP({ photo: null })}>Remove</button>}
        </div>
      </Row>
      <Row label="Full name"><input className="inp" style={{ width: 220 }} defaultValue={profile.name} onBlur={(e) => saveP({ name: e.target.value.trim() })} /></Row>
      <Row label="What should the models call you?" hint="Added to your instructions for both tools."><input className="inp" style={{ width: 220 }} defaultValue={profile.callName} onBlur={(e) => saveP({ callName: e.target.value.trim() })} /></Row>
      <Row label="Personalized greetings" hint="Greet you by name in new chats."><Toggle label="Personalized greetings" on={profile.greeting} onChange={(greeting) => saveP({ greeting })} /></Row>
      <Row label="What best describes your work?">
        <Dropdown label="Work" align="right" value={profile.work} onChange={(work) => saveP({ work })} options={[{ value: '', label: 'Choose' }, ...WORK.map((w) => ({ value: w, label: w }))]} />
      </Row>
      <H>Linked accounts</H>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <ProviderCard e={engines.find((e) => e.engine === 'claude')} />
        <ProviderCard e={engines.find((e) => e.engine === 'codex')} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--tx3)', marginTop: 6 }}>To switch accounts, sign out and sign in again with the other account.</div>
      <GitHubCard />
      <H>This device</H>
      {device && (
        <div className="card" style={{ padding: '10px 14px', fontSize: 13 }}>
          <div style={{ display: 'flex', gap: 8 }}><I n="cpu" /> <b>{device.name}</b> <span style={{ color: 'var(--tx3)' }}>{device.platform} · {device.arch}</span></div>
          {device.engines.map((e) => (
            <div key={e.engine} className="mono" style={{ color: 'var(--tx3)', fontSize: 11.5, marginTop: 4 }}>{e.engine} {e.version ?? 'not installed'} · {e.path ? e.path.replace(/^\/Users\/[^/]+/, '~') : ''}</div>
          ))}
        </div>
      )}
      <H>Security and account</H>
      <div style={{ fontSize: 12.5, color: 'var(--tx3)', marginBottom: 6 }}>Two-step verification, signed-in devices and deleting an account are managed on Anthropic's and OpenAI's own pages. Relay cannot see or change them.</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn gh" onClick={() => void api.call('openExternal', 'https://claude.ai/settings/account')}><I n="link" s={13} />Claude account</button>
        <button type="button" className="btn gh" onClick={() => void api.call('openExternal', 'https://chatgpt.com/#settings/Security')}><I n="link" s={13} />ChatGPT security</button>
      </div>
      <H>Local data</H>
      <Row label="Delete all Relay data on this Mac" hint="Chats, plans, memory, rules and settings. Claude Code and Codex session files stay.">
        <button type="button" className="btn dn" onClick={() => { if (confirm('Delete all of Relay’s local data? This cannot be undone.')) void safe(api.call('deleteAllLocalData')).then(() => window.location.reload()) }}>Delete</button>
      </Row>
    </div>
  )
}

const SHORTCUTS: [string, string][] = [
  ['⌘N', 'New chat'],
  ['⌘K', 'Search chats, or type “outline” for the conversation outline'],
  ['⌘,', 'Settings'],
  ['⌘\\', 'Show or hide the workspace panel'],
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
  const [tab, setTab] = useState<Tab>('general')
  useEffect(() => {
    if (open && want) {
      setTab(want as Tab)
      set({ settingsTab: null })
    }
  }, [open, want])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && set({ settingsOpen: false })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open || !s) return null
  const save = (p: Partial<Settings>) => void safe(api.call('saveSettings', p))
  return (
    <div className="modal-bg" style={{ paddingTop: '6vh' }} onClick={() => set({ settingsOpen: false })}>
      <div role="dialog" aria-modal="true" aria-label="Settings" className="card rise" style={{ width: 'min(920px, 92vw)', height: 'min(720px, 86vh)', display: 'flex', overflow: 'hidden', boxShadow: 'var(--sh)' }} onClick={(e) => e.stopPropagation()}>
        <nav style={{ width: 210, flexShrink: 0, background: 'var(--sb)', padding: 10, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ fontWeight: 650, padding: '6px 10px 10px' }}>Settings</div>
          {TABS.map((t) => (
            <button key={t.id} type="button" className={`si ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)}><I n={t.icon} /><span className="tx">{t.label}</span></button>
          ))}
        </nav>
        <div style={{ flexGrow: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '12px 14px 4px 24px' }}>
            <span style={{ fontWeight: 650, fontSize: 16, flexGrow: 1 }}>{TABS.find((t) => t.id === tab)?.label}</span>
            <button type="button" className="ib" aria-label="Close settings" title="Close (Esc)" onClick={() => set({ settingsOpen: false })}><I n="close" /></button>
          </div>
          <div className="scroll" style={{ flexGrow: 1, padding: '0 24px 24px' }}>
            {tab === 'general' && <General s={s} save={save} />}
            {tab === 'orchestrator' && <Orchestrator s={s} save={save} />}
            {tab === 'personal' && <Personal s={s} save={save} />}
            {tab === 'profile' && <Profile />}
            {tab === 'connectors' && <ExtensionsBody />}
            {tab === 'shortcuts' && SHORTCUTS.map(([k, l]) => (
              <div key={k} className="row"><span className="pill mono" style={{ minWidth: 48, justifyContent: 'center' }}>{k}</span><span style={{ fontSize: 13.5 }}>{l}</span></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
