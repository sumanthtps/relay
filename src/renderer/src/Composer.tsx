import { wantsPicture } from '../../shared/pictures'
import { ChatFull, GoalButton, GoalCard, RewoundStrip, WaitCards } from './Keep'
import type { GoalDraft } from '../../shared/types'
import { UsageMenu } from './UsagePopover'
import { HandoverCard, QueueList, Behind, Speak } from './ChatBits'
import { ApprovalCard } from './Chat'
import { joinQuotes, splitQuote } from '../../shared/quotes'
import { QuoteList } from './ChatBits'
import { SignedOut, SignInButton, useSignedOut } from './SignIn'
import { TabPicker } from './Browser'
import { FILE_DRAG } from './FilesPane'
import { RepeatCard } from './Skills'
import { LearnCard } from './LearnCard'
import { navigateGroup } from './navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { folderFailure, isFolderError } from '../../shared/folder'
import { I, ProviderLogo } from './icons'
import { useAway, usePopover } from './popover'
import { openFile } from './files'
import { api, getState, modelInfo, refreshLocalModels, safe, set, takeWindow, toast, useKept, useStore } from './store'
import { usePromptHistory } from './usePromptHistory'
import { localModelInfo, localModelName, type ChatModelInfo } from '../../shared/localModels'
import type { Effort, EngineId, OrchestratorMode, PermMode, Session } from '../../shared/types'

export const EFFORT_LABEL: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
export const EFFORT_COLOR: Record<Effort, string> = { low: 'var(--tx3)', medium: 'var(--ac)', high: '#E2A33B', xhigh: '#E0664F', max: '#A46BE0' }

export function EffortIcon({ effort, size = 14 }: { effort: string; size?: number }) {
  const e = (effort in EFFORT_COLOR ? effort : 'medium') as Effort
  return <span className="effort-ic" title={`${EFFORT_LABEL[e]} effort`} aria-label={`${EFFORT_LABEL[e]} effort`} role="img" style={{ color: EFFORT_COLOR[e] }}><I n="bolt" s={size} /></span>
}
const TIER_LABEL = { light: 'Light', mid: 'Mid', heavy: 'Heavy' }

export function engineColor(engine: string): string {
  return engine === 'ollama' ? 'var(--ok)' : engine === 'claude' ? 'var(--cl)' : 'var(--cx)'
}

function Ring({ used = 0, danger }: { danger: boolean; used?: number }) {
  const color = danger || used >= 90 ? 'var(--bd)' : used >= 75 ? 'var(--wn)' : 'var(--ok)'
  return (
    <span className="meter" aria-hidden="true">
      <span className="meter-bar"><i style={{ width: `${Math.max(3, Math.min(100, used))}%`, background: color }} /></span>
      <span style={{ color: used >= 75 ? color : 'var(--tx3)' }}>{Math.round(used)}%</span>
    </span>
  )
}

const MODES: { id: OrchestratorMode; label: string; hint: string }[] = [
  { id: 'off', label: 'Direct', hint: 'One model answers, no plan' },
  { id: 'auto', label: 'Auto', hint: 'Plans only when splitting the work saves usage' },
  { id: 'on', label: 'Plan', hint: 'Always splits into steps, each on the lightest model that can do it' }
]

function ModePicker({ session, onPick }: { session: Session; onPick: (m: OrchestratorMode) => void }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const cur = MODES.find((m) => m.id === session.mode) ?? MODES[1]!
  return <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
    <button type="button" className="ib word" title={`${cur.label}: ${cur.hint}`} aria-label={`Steps: ${cur.label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="split" s={16} /><span>{cur.label}</span></button>
    {open && <div className="pop rise mode-pop" role="menu" aria-label="Steps" style={{ bottom: 36, left: 0 }}>
      {MODES.map((m) => <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === cur.id} aria-label={m.label} className={m.id === cur.id ? 'ck' : ''} onClick={() => { onPick(m.id); setOpen(false) }}>
        <span><b>{m.label}</b><small>{m.hint}</small></span><span className="pop-check">{m.id === cur.id && <I n="check" s={13} />}</span>
      </button>)}
    </div>}
  </span>
}

// How much of the plan is used, as the ring in the message box.
function UsedRing({ used, danger }: { used: number; danger: boolean }) {
  const color = danger || used >= 90 ? 'var(--bd)' : used >= 75 ? 'var(--wn)' : 'var(--cl-act)'
  return <svg className="used-ring" width="22" height="22" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="10" stroke="var(--ln2)" /><circle cx="13" cy="13" r="10" stroke={color} pathLength="100" strokeDasharray={`${Math.max(2, Math.min(100, used))} 100`} /></svg>
}

export function ModelPicker({ session, onPick, label, includeLocal, look, effort }: { look?: boolean; effort?: { value: Effort; efforts: Effort[]; onPick: (e: Effort) => void }; session: Pick<Session, 'model' | 'engine'>; onPick: (m: ChatModelInfo) => void; label?: string; includeLocal?: boolean }) {
  const catalog = useStore((s) => s.catalog)
  const engines = useStore((s) => s.engines)
  const localModels = useStore((s) => s.localModels)
  const [open, setOpen] = useState(false)
  const pref = usePopover(open, setOpen)
  const current = modelInfo(session.model)
  const groups: { engine: ChatModelInfo['engine']; name: string }[] = [
    { engine: 'claude', name: 'Claude Code' },
    { engine: 'codex', name: 'Codex' }
  ]
  const models = includeLocal ? [...catalog, ...localModels.map((m) => localModelInfo(m.name))] : catalog
  if (includeLocal) groups.unshift({ engine: 'ollama', name: 'Ollama' })
  return (
    <span ref={pref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ color: 'var(--tx2)', fontSize: 13 }} aria-haspopup="menu" aria-expanded={open} title={label ?? 'Model'} onClick={() => {
        if (!open && includeLocal) void refreshLocalModels()
        setOpen(!open)
      }}>
        {look ? (current?.engine ?? session.engine) === 'ollama' ? <I n="cpu" s={15} /> : <ProviderLogo engine={(current?.engine ?? session.engine) === 'codex' ? 'codex' : 'claude'} size={15} /> : <span className="dot" style={{ background: engineColor(current?.engine ?? session.engine) }} />}
        {current?.label ?? session.model}{effort && ` · ${EFFORT_LABEL[effort.value]}`}
        {!look && <I n="chev" s={11} w={2.4} />}
      </button>
      {open && (
        <div className="pop rise" role="menu" aria-label={label ?? 'Model'} style={{ bottom: 36, left: 0 }}>
          {groups.map((g) => {
            const st = engines.find((e) => e.engine === g.engine)
            const ok = st && (st.state === 'available' || st.state === 'near_limit')
            return (
              <div key={g.engine}>
                <div className="ph" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className="dot" style={{ background: engineColor(g.engine) }} />
                  {g.name}
                  {g.engine !== 'ollama' && !ok && <span style={{ color: 'var(--wn)', fontWeight: 500 }}>· {!st ? 'unknown' : st.state === 'missing' ? 'not installed' : st.state === 'exhausted' ? 'used up' : 'signed out'}</span>}
                  {st && (st.state === 'signed_out' || st.state === 'missing') && <span className="ph-act"><SignInButton engine={g.engine} /></span>}
                </div>
                {models
                  .filter((m) => m.engine === g.engine)
                  .map((m) => (
                    <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === session.model} className={m.id === session.model ? 'ck' : ''} onClick={() => { onPick(m); setOpen(false) }}>
                      <span className="dd-option-label">{m.label}</span>
                      <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{m.engine === 'ollama' ? 'Local' : TIER_LABEL[m.tier]}</span>
                      <span className="pop-check">{m.id === session.model && <I n="check" s={13} />}</span>
                    </button>
                  ))}
                {g.engine === 'ollama' && <button type="button" role="menuitem" onClick={() => {
                  setOpen(false)
                  set({ settingsOpen: true, settingsTab: 'local-models' })
                }}>{localModels.length ? 'Load, check or get models' : 'Get a local model'}</button>}
              </div>
            )
          })}
          {effort && effort.efforts.length > 1 && <div className="effort-row"><div className="ph">Effort</div><div role="group" aria-label="Effort">{effort.efforts.map((e) => <button key={e} type="button" role="menuitemradio" aria-checked={e === effort.value} className={e === effort.value ? 'ck' : ''} onClick={() => effort.onPick(e)}>{EFFORT_LABEL[e]}</button>)}</div></div>}
        </div>
      )}
    </span>
  )
}

export function EffortPicker({ value, efforts, onPick, compact, look }: { look?: boolean; value: Effort; efforts: Effort[]; onPick: (e: Effort) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const pref = usePopover(open, setOpen)
  return (
    <span ref={pref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ color: look ? undefined : EFFORT_COLOR[value], height: compact ? 24 : 30, minWidth: compact ? 24 : 30 }} aria-haspopup="menu" aria-expanded={open} title={`${EFFORT_LABEL[value]} effort`} aria-label={`Effort: ${EFFORT_LABEL[value]}`} onClick={() => setOpen(!open)}>
        {compact ? <I n="bolt" s={14} /> : <span style={{ fontSize: 13 }}>{EFFORT_LABEL[value]}</span>}
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: compact ? 28 : 36, left: 0 }}>
          <div className="ph">Effort</div>
          {efforts.map((e) => (
            <button key={e} type="button" role="menuitemradio" aria-checked={e === value} className={e === value ? 'ck' : ''} onClick={() => { onPick(e); setOpen(false) }}>
              <span style={{ color: EFFORT_COLOR[e], display: 'inline-flex' }}><I n="bolt" s={13} /></span><span style={{ flexGrow: 1 }}>{EFFORT_LABEL[e]}</span>
              {e === value && <I n="check" s={13} />}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

export const PERM_MODES: { id: PermMode; label: string; icon: string; hint: string }[] = [
  { id: 'manual', label: 'Ask', icon: 'hand', hint: 'Asks before edits and commands. Reads and searches run freely.' },
  { id: 'auto', label: 'Auto-run', icon: 'accept', hint: 'Works by itself. Asks before it deletes, posts to connectors, touches files outside its folder or pushes a secret. In a chat it asks before any push too, and no answer in 30 seconds counts as a yes, except for secrets.' },
  { id: 'plan', label: 'Read-only', icon: 'map', hint: 'Read-only. Looks around and proposes a plan; changes nothing.' },
  { id: 'full', label: 'Full access', icon: 'rocket', hint: 'Doesn’t ask, except for apps you set to ask. Commands, edits, pushes and connector writes all run without approval or a check for secrets, outside the sandbox.' }
]

export function PermPicker({ session, look }: { session: Session; look?: boolean }) {
  const [open, setOpen] = useState(false)
  const pref = usePopover(open, setOpen)
  const cur = PERM_MODES.find((m) => m.id === (session.permMode === 'acceptEdits' ? 'auto' : session.permMode)) ?? PERM_MODES[1]
  const danger = cur.id === 'full'
  return (
    <span ref={pref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className={look ? 'ib word' : 'ib'} style={{ fontSize: 13, color: danger ? 'var(--wn)' : look ? undefined : 'var(--tx3)' }} aria-haspopup="menu" aria-expanded={open} title={`${cur.label}: ${cur.hint} (⌘⇧P to switch)`} aria-label={`Permissions: ${cur.label}`} onClick={() => setOpen(!open)}>
        <I n={look && cur.id === 'auto' ? 'shield' : cur.icon} s={16} />{look && <span>{cur.label}</span>}
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: 36, left: 0 }}>
          <div className="ph">Permissions · ⌘⇧P</div>
          {PERM_MODES.map((m) => (
            <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === cur.id} className={m.id === cur.id ? 'ck' : ''} title={m.hint} onClick={() => { void safe(api.call('updateSession', session.id, { permMode: m.id })); setOpen(false) }}>
              <I n={m.icon} s={16} style={{ color: m.id === 'full' ? 'var(--wn)' : undefined }} />
              <span style={{ flexGrow: 1 }}>{m.label}</span>
              {m.id === cur.id && <I n="check" s={14} />}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

function LimitBanner({ session, isProject }: { session: Session; isProject: boolean }) {
  const engines = useStore((s) => s.engines)
  const catalog = useStore((s) => s.catalog)
  const relevant = engines.filter((e) => e.signedIn && (isProject || e.engine === session.engine))
  const localModels = useStore((s) => s.localModels)
  const useOther = useStore((s) => s.settings?.failover)
  const out = relevant.some((e) => e.state === 'exhausted')
  useEffect(() => { if (out) void refreshLocalModels() }, [out])
  const onMac = [...localModels].sort((a, b) => b.size - a.size)[0]
  const t = (ms: number | null) => (ms ? new Date(ms).toLocaleString([], ms - Date.now() > 20 * 3600_000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' }) : 'later')
  const name = (e: string) => (e === 'claude' ? 'Claude' : 'Codex')
  for (const e of relevant) {
    if (e.state === 'exhausted') {
      const other = engines.find((x) => x.engine !== e.engine && (x.state === 'available' || x.state === 'near_limit'))
      const tier = catalog.find((m) => m.id === session.model)?.tier ?? 'mid'
      const goes = useOther && other
      const alt = other ? catalog.find((m) => m.engine === other.engine && m.tier === tier) : null
      return (
        <div className="limitbar bad" role="alert">
          <I n="shield" s={15} />
          <span style={{ flexGrow: 1 }}>{name(e.engine)} has reached its limit. Resets {t(e.resetsAt)}.{alt && goes ? ` New messages go to ${alt.label} on ${name(alt.engine)}.` : ''}</span>
          {alt && session.engine === e.engine && <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('updateSession', session.id, { model: alt.id }))}>Switch now</button>}
          {onMac && session.engine === e.engine && <button type="button" className="btn gh" style={{ height: 26 }} title="Runs on this Mac and uses no plan. It answers in text only, without tools." onClick={() => void safe(api.call('updateSession', session.id, { model: localModelInfo(onMac.name).id, effort: 'low' }))}>Carry on with {localModelInfo(onMac.name).label} on this Mac</button>}
        </div>
      )
    }
  }
  let worst: { e: string; w: { label: string; usedPercent: number; resetsAt: number | null; exact: boolean } } | null = null
  for (const e of relevant) for (const w of e.windows) if (w.usedPercent >= 75 && (!worst || w.usedPercent > worst.w.usedPercent)) worst = { e: e.engine, w }
  if (!worst) return null
  const bad = worst.w.usedPercent >= 90
  return (
    <div className={`limitbar ${bad ? 'bad' : 'warn'}`} role="status">
      <I n="clock" s={15} />
      <span>{name(worst.e)} {worst.w.label.toLowerCase()} limit {worst.w.exact ? '' : '≈'}{Math.round(worst.w.usedPercent)}% used · resets {t(worst.w.resetsAt)}{bad ? '. Heavy steps will move to the other plan.' : ''}</span>
    </div>
  )
}

const DIRECT_ESTIMATE: Record<string, [number, number]> = { light: [0.05, 0.4], mid: [0.3, 2], heavy: [1, 6] }

function FolderRecovery({ session, onReady }: { session: Session; onReady: () => void }) {
  const [path, setPath] = useState('')
  const [pending, setPending] = useState(false)
  const version = useStore((s) => s.contextVersion)
  useEffect(() => {
    let mounted = true
    void safe(api.call('chatFolder', session.id)).then((p) => { if (mounted && p) setPath(p) })
    return () => { mounted = false }
  }, [session.id, version])

  const change = async (workspace: boolean) => {
    setPending(true)
    const next = await safe(workspace ? api.call('useRelayFolder', session.id) : api.call('pickChatFolder', session.id))
    setPending(false)
    if (next) onReady()
  }
  return <section className="folder-recovery" role="alert">
    <div><I n="folder" s={17} color="var(--wn)" /><strong>Folder access needed</strong></div>
    <p title={path}>{path.replace(/^\/Users\/[^/]+/, '~')}</p>
    <p>{session.projectId
      ? 'Select this project folder again to restore access.'
      : 'Select the folder again to grant access, or use a separate workspace for this chat. Your files stay where they are.'}</p>
    <div>
      {!session.projectId && <button type="button" className="btn pr" disabled={pending} onClick={() => void change(true)}>Use Thunder workspace</button>}
      <button type="button" className="btn" disabled={pending} onClick={() => void change(false)}>{session.projectId ? 'Select project folder' : 'Choose folder…'}</button>
    </div>
  </section>
}

const NONE: string[] = []

export interface Delivery { text: string; images: string[]; files: string[]; goal: GoalDraft | null }
export interface Destination { home?: boolean; deliver?: (m: Delivery) => Promise<'here' | 'done' | 'kept'>; under?: React.ReactNode; chip: React.ReactNode; race: React.ReactNode; placeholder: string; mode: () => OrchestratorMode | undefined; extra: () => { newThread?: boolean; threadId?: string | null; after?: string | null; race?: boolean }; text: (value: string) => string; onText: (value: string) => void; sent: () => void }

type LocalReady = 'ready' | 'waiting' | 'loading' | 'off'
// Loads the chat's local model once you start to write, unless it is set to load only on a press.
function useLocalReady(name: string | undefined, writing: boolean): [LocalReady, () => void] {
  const [state, setState] = useState<LocalReady>('ready')
  const settingsOpen = useStore((s) => s.settingsOpen)
  const current = useRef(name)
  current.current = name
  const load = async (model: string, loud: boolean) => {
    setState('loading')
    const ok = await api.call('localLoad', model).then(() => true, (e: Error) => { if (loud) toast(e.message); return false })
    if (current.current === model) setState(ok ? 'ready' : loud ? 'off' : 'ready')
  }
  useEffect(() => {
    if (!name || settingsOpen) return
    let live = true
    void api.call('localReady', name).then(({ loaded, auto }) => {
      if (!live) return
      if (loaded) setState('ready')
      else if (!auto) setState('off')
      else if (writing) void load(name, false)
      else setState('waiting')
    }).catch(() => { if (live) setState('ready') })
    return () => { live = false }
  }, [name, writing, settingsOpen])
  return [name ? state : 'ready', () => { if (name) void load(name, true) }]
}

export function Composer({ session, compact, to }: { session: Session; compact?: boolean; to?: Destination }) {
  const quotes = useStore((s) => s.quote[session.id])
  const cloudModel = useStore((s) => s.catalog.find((m) => m.id === session.model))
  const engines = useStore((s) => s.engines)
  const localModels = useStore((s) => s.localModels)
  const localName = localModelName(session.model)
  const local = !!localName
  const model = localName ? localModelInfo(localName, localModels.find((m) => m.name === localName)?.images) : cloudModel
  const project = useStore((s) => s.projects.find((p) => p.id === session.projectId))
  const isProject = !!project && !session.parentId
  const replyingLocally = useStore((s) => (s.messages[session.id] ?? []).some((m) => m.meta?.engine === 'ollama' && m.meta.streaming))
  const busy = replyingLocally || (!isProject && session.status !== 'idle' && session.status !== 'awaiting_approval')
  const draft = useStore((s) => s.drafts[session.id] ?? '')
  const { text, recalling, finishRecall, setText, navigateHistory } = usePromptHistory(
    draft,
    (value) => set((s) => ({ drafts: { ...s.drafts, [session.id]: value } })),
    () => (getState().messages[session.id] ?? [])
      .filter((m) => m.role === 'user' && (!session.projectId || !m.meta?.planId) && m.content.trim())
      .map((m) => m.content)
  )
  useEffect(() => { to?.onText(text) }, [text])
  const loadButton = useRef<HTMLButtonElement>(null)
  const signedOut = useSignedOut(local ? null : session.engine as EngineId)
  const [ready, loadNow] = useLocalReady(localName, !!text.trim())
  const composerId = compact ? 'side-composer' : 'composer'
  const sending = useRef(false)
  const [images, setImages] = useKept(`images:${session.id}`, NONE)
  const [files, setFiles] = useKept(`files:${session.id}`, NONE)
  const [gone, setGone] = useKept(`gone:${session.id}`, NONE)
  // Files can be moved or deleted while a message waits. They come off, and the box says which.
  const dropGone = async (): Promise<boolean> => {
    const paths = [...images, ...files]
    const lost = paths.length ? await api.call('gonePaths', paths).catch(() => NONE) : NONE
    if (!lost.length) return false
    setImages((now) => now.filter((p) => !lost.includes(p)))
    setFiles((now) => now.filter((p) => !lost.includes(p)))
    setGone((now) => [...new Set([...now, ...lost])])
    return true
  }
  useEffect(() => void dropGone(), [])
  const [exts, setExts] = useState<Awaited<ReturnType<typeof api.call<'extensions'>>>>([])
  const [slashIdx, setSlashIdx] = useState(0)
  const [dismissedSlash, setDismissedSlash] = useState<string | null>(null)
  const slashId = useId()
  const extVersion = useStore((s) => s.extVersion)
  const contextVersion = useStore((s) => s.contextVersion)
  useEffect(() => {
    let current = true
    void api.call('extensions', session.id, false).then((items) => {
      if (current) setExts(items)
    }).catch(() => { if (current) setExts([]) })
    return () => { current = false }
  }, [session.id, contextVersion, extVersion])
  const chores = useStore((s) => s.chores)
  const slashQ = recalling ? undefined : /^[/$]([\w:.-]*)$/.exec(text)?.[1]
  const slashList = slashQ !== undefined && dismissedSlash !== text ? [...(isProject ? [] : chores.filter((c) => c.kind === 'steps' && `/${c.name}` !== text).map((c): (typeof exts)[number] => ({ id: c.id, kind: 'command', engine: session.engine, name: c.name, description: 'Repeats what you showed in the browser', invoke: `/${c.name}`, source: 'Thunder', plugin: null } as unknown as (typeof exts)[number]))), ...exts].filter((e) => e.kind !== 'plugin' && (e.invoke.startsWith(text[0]!) || text[0] === '/') && (e.name.toLowerCase().includes(slashQ.toLowerCase()) || e.description.toLowerCase().includes(slashQ.toLowerCase()))).slice(0, 40) : []
  const slashPop = useRef<HTMLDivElement>(null)
  useAway(slashList.length > 0, { el: () => slashPop.current, holds: (n) => !!slashPop.current?.contains(n) || !!ta.current?.contains(n), close: () => setDismissedSlash(text) })
  const activeSlash = Math.min(slashIdx, slashList.length - 1)
  const activeSlashId = activeSlash >= 0 ? `${slashId}-${activeSlash}` : undefined
  const pickSlash = (i: number) => { const e = slashList[i]; if (!e) return; setText(e.invoke.endsWith(' ') ? e.invoke : `${e.invoke} `); setSlashIdx(0); ta.current?.focus() }
  const IMG = /\.(png|jpe?g|gif|webp)$/i
  const attach = (paths: string[]) => {
    const imgs = paths.filter((p) => IMG.test(p))
    const rest = paths.filter((p) => !IMG.test(p))
    if (imgs.length && local && !model?.images) toast('This local model reads text only.')
    else if (imgs.length) {
      if (model && !model.images) toast(`${model.label} does not read images; they go only to models that do.`)
      setImages((cur) => [...cur, ...imgs.filter((p) => !cur.includes(p))])
    }
    if (rest.length) setFiles((cur) => [...cur, ...rest.filter((p) => !cur.includes(p))])
  }
  const given = useStore((s) => compact ? undefined : s.attach)
  useEffect(() => {
    if (given?.sessionId !== session.id) return
    attach(given.paths)
    set({ attach: undefined })
  }, [given, session.id])
  const fill = useStore((s) => compact ? undefined : s.fill)
  useEffect(() => {
    if (fill?.sessionId !== session.id) return
    setText(fill.text + text)
    set({ fill: undefined })
    ta.current?.focus()
  }, [fill, session.id])
  const onPaste = async (e: React.ClipboardEvent) => {
    const items = [...e.clipboardData.files]
    const withPath = items.map((f) => window.relay.pathForFile(f)).filter(Boolean)
    const pasted = e.clipboardData.getData('text/plain')
    const hasText = !!pasted
    const uris = e.clipboardData.getData('text/uri-list').split(/\r?\n/).filter((l) => l.startsWith('file://')).map((l) => { try { return decodeURIComponent(new URL(l).pathname).replace(/\/$/, '') } catch { return '' } }).filter(Boolean)
    if (withPath.length || uris.length) e.preventDefault()
    const viaApi = await api.call('clipboardFiles').catch(() => [] as string[])
    const finder = [...new Set([...uris, ...viaApi.map((p) => p.replace(/\/$/, ''))])]
    if (withPath.length || (finder.length && items.length)) { attach([...new Set([...withPath, ...finder])]); return }
    // Finder also puts the names on the clipboard as text.
    const names = new Set(finder.map((p) => p.split('/').pop()))
    const onlyNames = hasText && pasted.split(/[\r\n]+/).filter(Boolean).every((l) => names.has(l) || finder.includes(l))
    if (finder.length && onlyNames) {
      { const now = ta.current?.value ?? ''; if (now.endsWith(pasted)) setText(now.slice(0, now.length - pasted.length)) }
      attach(finder)
      return
    }
    if (finder.length && !hasText) { attach(finder); return }
    const imgs = items.filter((f) => f.type.startsWith('image/'))
    if (!imgs.length) return
    const saved: string[] = []
    for (const f of imgs) {
      const buf = new Uint8Array(await f.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      saved.push(await api.call('savePastedImage', btoa(bin), f.type))
    }
    attach(saved)
  }
  const [plus, setPlus] = useState(false)
  const [pictureFor, setPictureFor] = useState<string | null>(null)
  const plusRef = usePopover(plus, setPlus)
  const [dropping, setDropping] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null)
  const st = local ? undefined : engines.find((e) => e.engine === session.engine)
  const windowLimit = st?.windows.reduce((max, w) => max.usedPercent >= w.usedPercent ? max : w, st.windows[0])
  const used = windowLimit?.usedPercent ?? 0
  const est = DIRECT_ESTIMATE[model?.tier ?? 'mid']
  const left = Math.max(0, 100 - used)
  const ringTip = `${Math.round(used)}% of the ${windowLimit?.label ?? '5-hour'} window used${windowLimit && !windowLimit.exact ? ' (estimated)' : ''} · ${session.mode === 'off' ? 'Direct' : session.mode === 'on' ? 'Planned' : 'Auto'} · about ${est[0]}–${est[1]}% of the ${windowLimit?.label ?? '5-hour'} window per message · ${Math.round(left)}% left${windowLimit && !windowLimit.exact ? ' (estimated)' : ''}`

  useEffect(() => {
    ta.current?.focus()
  }, [session.id, quotes?.length])

  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(220, el.scrollHeight)}px`
  }, [text])

  const last = useStore((s) => s.messages[session.id]?.at(-1))
  const [blocked, setBlocked] = useState(false)
  const [resolved, setResolved] = useState<string>()
  const failed = last && folderFailure(last) && resolved !== last.id
  const folderReady = () => {
    setBlocked(false)
    setResolved(last?.id)
    const state = getState()
    const previous = state.messages[session.id]?.findLast((m) => m.role === 'user')
    if (failed && previous && !state.drafts[session.id] && !state.quote[session.id]?.length && !images.length) {
      setText(previous.content)
      if (typeof previous.meta?.quote === 'string') {
        const values = previous.meta.quote.split('\n\n…\n\n')
        set((s) => ({ quote: { ...s.quote, [session.id]: values } }))
      }
      if (previous.meta?.images) toast('Reattach your images before sending.')
    }
    ta.current?.focus()
  }

  const goal = useStore((s) => local ? null : s.goalDrafts[session.id] ?? null)
  const setGoal = (g: GoalDraft | null) => { set((s) => ({ goalDrafts: { ...s.goalDrafts, [session.id]: g } })); ta.current?.focus() }
  const asking = !!quotes?.some((q) => splitQuote(q).ask.trim())
  const message = text.trim() || (asking ? 'Answer my question on each quote.' : images.length || files.length ? 'See the attached files.' : goal ? `Work on this until it is true: ${goal.text}` : '')
  const asks = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id && !a.subtaskId)
  const send = async (when: 'now' | 'after' = 'now') => {
    if (!message || (busy && isProject) || sending.current) return
    if (ready === 'off') return loadButton.current?.focus()
    sending.current = true
    try {
      if (await dropGone()) return
      const place = to?.deliver ? await to.deliver({ text: message, images, files, goal }) : 'here'
      if (place === 'kept') return
      const how = place === 'done' ? 'sent' : await api.call('send', session.id, to ? to.text(message) : message, images, to?.mode(), joinQuotes(quotes), files, { ...to?.extra(), ...(pictureFor === session.id ? { picture: true } : { ...(goal ? { goal } : {}), ...(isProject || local ? {} : { when }) }) })
      if (how === 'lined' && when === 'now') toast('It goes next, right after this step.')
      if (place === 'here') to?.sent()
      setPictureFor(null)
      if (goal) set((s) => ({ goalDrafts: { ...s.goalDrafts, [session.id]: null } }))
      setBlocked(false)
    } catch (error) {
      const message = (error as Error).message
      if (isFolderError(message)) setBlocked(true)
      else toast(message)
      return
    } finally { sending.current = false }
    if (recalling) finishRecall()
    else if (getState().drafts[session.id] === draft) setText('')
    setImages(undefined)
    setFiles(undefined)
    setGone(undefined)
    if (getState().quote[session.id] === quotes) set((s) => ({ quote: { ...s.quote, [session.id]: [] } }))
  }

  const canAside = !isProject && !local && !compact && !to && !session.parentId && !session.title.startsWith('Dia · ')
  const aside = async () => {
    if (!message || await dropGone()) return
    const sent = await safe(api.call('askBehind', session.id, message, { images, files, quote: joinQuotes(quotes) }).then(() => true))
    if (!sent) return
    setText('')
    setImages(undefined)
    setFiles(undefined)
    setGone(undefined)
    if (getState().quote[session.id] === quotes) set((s) => ({ quote: { ...s.quote, [session.id]: [] } }))
  }

  // The message box of a chat, and of its side chat. Home, projects and the river keep theirs.
  const look = !to && !isProject
  // Home asks for the words and the model. The rest waits in the + menu, and still applies.
  const home = !!to?.home
  const [plusPerm, setPlusPerm] = useState(false)
  const perm = PERM_MODES.find((m) => m.id === (session.permMode === 'acceptEdits' ? 'auto' : session.permMode)) ?? PERM_MODES[1]!
  const [goalAsk, setGoalAsk] = useState(0)
  const canPicture = look && !local && !compact && session.permMode !== 'plan' && !session.title.startsWith('Dia · ')
  const codexIn = engines.some((e) => e.engine === 'codex' && e.signedIn)
  const picture = pictureFor === session.id && canPicture
  const setPicture = (on: boolean) => { setPictureFor(on ? session.id : null); ta.current?.focus() }
  const setMode = (mode: OrchestratorMode) => void safe(api.call('updateSession', session.id, { mode }))

  return (
    <div style={{ padding: compact ? '0 12px 12px' : to ? '0 16px 8px' : '0 24px 18px', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 'var(--tw)', minWidth: 0 }}>
        {(blocked || failed) && <FolderRecovery session={session} onReady={folderReady} />}
        {!compact && !local && <LimitBanner session={session} isProject={isProject} />}
        {!compact && <TabPicker />}
        {!compact && !busy && <LearnCard sessionId={session.id} />}
        {!compact && !isProject && !busy && <RepeatCard key={`repeat${session.id}`} session={session} />}
        <HandoverCard key={session.model} session={session} />
        <WaitCards session={session} />
        {!isProject && <GoalCard id={session.id} />}
        <RewoundStrip session={session} />
        <Behind session={session} />
        <QueueList session={session} busy={busy} />
        <QuoteList session={session} onDone={() => ta.current?.focus()} />
        {gone.length > 0 && <div className="gone-line" role="status">
          <I n="warn" s={14} /><span title={gone.join('\n')}>{gone.map((p) => p.split('/').pop()).join(', ')} {gone.length === 1 ? 'was' : 'were'} moved or deleted, so {gone.length === 1 ? 'it is' : 'they are'} no longer attached.</span>
          <button type="button" className="ib sm" title="Close" aria-label="Close" onClick={() => setGone(undefined)}><I n="x" s={13} /></button>
        </div>}
        {picture ? <div className="picture-line" role="status"><I n="palette" s={14} /><span><b>Making a picture.</b> It uses your ChatGPT plan 3 to 5 times faster than a usual message.</span><button type="button" className="ib sm" title="Not a picture" aria-label="Not a picture" onClick={() => setPicture(false)}><I n="x" s={13} /></button></div>
          : canPicture && codexIn && !busy && wantsPicture(text) && <div className="picture-line"><I n="palette" s={14} /><span>Is this a picture?</span><button type="button" className="btn sm" onClick={() => setPicture(true)}>Make a picture</button></div>}
        {(images.length > 0 || files.length > 0) && (
          <div className="attachments" aria-label="Attachments">
            {images.map((p) => <AttachmentChip key={p} path={p} image onRemove={() => setImages(images.filter((x) => x !== p))} />)}
            {files.map((p) => <AttachmentChip key={p} path={p} onRemove={() => setFiles(files.filter((x) => x !== p))} />)}
          </div>
        )}
        <div
          className={`card composer-card${asks.length ? ' asking' : ''}${look ? ' look' : ''}`}
          style={{ position: 'relative', borderRadius: 18, padding: '10px 10px 8px 14px', boxShadow: 'var(--sh)', outline: dropping ? '2px dashed var(--ac)' : 'none' }}
          onDragOver={(e) => { e.preventDefault(); setDropping(true) }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDropping(false)
            const own = e.dataTransfer.getData(FILE_DRAG)
            attach(own ? [own] : [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean))
          }}
        >
          {asks.length > 0 && <div className="asks">{asks.map((a) => <ApprovalCard key={a.id} a={a} />)}</div>}
          {slashList.length > 0 && (
            <div ref={slashPop} id={slashId} className="slash-pop" role="listbox" aria-label="Skills and commands">
              {slashList.map((e, i) => (
                <button key={`${e.engine}:${e.kind}:${e.name}`} id={`${slashId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === activeSlash} className={i === activeSlash ? 'on' : ''} onMouseEnter={() => setSlashIdx(i)} onMouseDown={(ev) => ev.preventDefault()} onClick={() => pickSlash(i)}>
                  <span className="dot" style={{ background: engineColor(e.engine), width: 7, height: 7 }} title={e.engine === 'claude' ? 'Claude Code' : 'Codex'} />
                  <span className="slash-name">{e.invoke.trim()}</span>
                  <span className="slash-kind">{e.kind}</span>
                  <span className="slash-desc">{e.description}</span>
                </button>
              ))}
            </div>
          )}
          <label htmlFor={composerId} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Message</label>
          <div className={to?.under ? 'under' : undefined}>
          {to?.under}
          <textarea
            id={composerId}
            ref={ta}
            rows={1}
            value={text}
            aria-autocomplete="list"
            aria-controls={activeSlashId ? slashId : undefined}
            aria-activedescendant={activeSlashId}
            placeholder={to ? to.placeholder : picture ? 'Describe the picture' : asks.length ? 'Answer above, or add something…' : look && !compact ? busy ? 'Correct it, or line up the next thing' : 'Ask, or start something' : look ? 'Ask about this' : busy ? 'Add to this, or line up what’s next…' : compact ? 'Ask in this side chat…' : isProject ? `Ask or start a task in ${project!.name}…` : 'Ask Thunder a question or start a task…'}
            onChange={(e) => { setText(e.target.value); setSlashIdx(0); setDismissedSlash(null) }}
            onPaste={(e) => void onPaste(e)}
            onKeyDown={(e) => {
              if (slashList.length && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  const direction = e.key === 'ArrowDown' ? 1 : -1
                  const next = (activeSlash + direction + slashList.length) % slashList.length
                  setSlashIdx(next)
                  document.getElementById(`${slashId}-${next}`)?.scrollIntoView({ block: 'nearest' })
                  return
                }
                if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { e.preventDefault(); pickSlash(activeSlash); return }
              }
              if (navigateHistory(e)) return
              if (e.key.toLowerCase() === 'p' && e.shiftKey && e.metaKey && !e.repeat) {
                e.preventDefault()
                const i = PERM_MODES.findIndex((m) => m.id === session.permMode)
                const next = PERM_MODES[(i + 1) % PERM_MODES.length]
                void safe(api.call('updateSession', session.id, { permMode: next.id }))
                toast(`${next.label}: ${next.hint}`)
                return
              }
              if (e.key === 'Enter' && e.metaKey && !e.shiftKey && !e.nativeEvent.isComposing && canAside) { e.preventDefault(); void aside(); return }
              if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send(e.altKey ? 'after' : 'now')
              }
            }}
            style={{ width: '100%', resize: 'none', border: 0, outline: 'none', background: 'none', fontSize: 14.5, lineHeight: 1.5, minHeight: 24, maxHeight: 220, padding: '2px 0' }}
          />
          </div>
          <div className="ctl-row">
            <span ref={plusRef as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
              <button type="button" className="ib" title="Add" aria-label="Add images" aria-haspopup="menu" aria-expanded={plus} onClick={() => { setPlus(!plus); setPlusPerm(false) }}><I n="plus" s={16} /></button>
              {plus && (
                <div className="pop rise" role="menu" style={{ bottom: 36, left: 0 }}>
                  {plusPerm ? <><div className="ph">Permissions · ⌘⇧P</div>{PERM_MODES.map((m) => <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === perm.id} className={m.id === perm.id ? 'ck' : ''} title={m.hint} onClick={() => { setPlus(false); void safe(api.call('updateSession', session.id, { permMode: m.id })) }}><I n={m.icon} s={16} style={{ color: m.id === 'full' ? 'var(--wn)' : undefined }} /><span style={{ flexGrow: 1 }}>{m.label}</span>{m.id === perm.id && <I n="check" s={14} />}</button>)}</> : local ? <button type="button" role="menuitem" onClick={async () => { setPlus(false); const picked = await safe(api.call('pickLocalAttachments')); if (picked?.length) attach(picked) }}><I n="doc" />Attach {model?.images ? 'images or text files' : 'text files'}</button> : <>
                    <button type="button" role="menuitem" onClick={async () => { setPlus(false); const picked = await safe(api.call('pickImages')); if (picked?.length) attach(picked) }}><I n="image" />Images</button>
                    {canPicture && <button type="button" role="menuitem" disabled={!codexIn || busy} title={!codexIn ? 'Needs ChatGPT. Sign in under Plans in Settings.' : busy ? 'Wait for this reply first.' : undefined} onClick={() => { setPlus(false); setPicture(true) }}><I n="palette" />Make a picture</button>}
                    <button type="button" role="menuitem" onClick={async () => { setPlus(false); const r = await safe(api.call('addContext', session.projectId ?? `chat:${session.parentId ?? session.id}`)); if (r) toast('Context updated') }}><I n="folder" />Files and folders</button>
                    <button type="button" role="menuitem" onClick={() => { setPlus(false); set({ settingsOpen: true, settingsTab: 'connectors' }) }}><I n="plug" />Connectors</button>
                    <button type="button" role="menuitem" title="The window behind Thunder. ⌃⌥W does this from any app." onClick={async () => { setPlus(false); const shot = await safe(api.call('frontWindow')); if (shot && 'path' in shot) attach([shot.path]); else if (shot) void takeWindow(shot) }}><I n="pane" />The window behind this</button>
                    {(look || home) && session.permMode !== 'plan' && !session.title.startsWith('Dia · ') && <button type="button" role="menuitem" onClick={() => { setPlus(false); setGoalAsk(goalAsk + 1) }}><I n="goal" />Work until it’s done</button>}
                    {home && <button type="button" role="menuitem" title={perm.hint} onClick={() => setPlusPerm(true)}><I n={perm.icon} />Permissions: {perm.label}</button>}
                    {!isProject && <button type="button" role="menuitem" onClick={() => { setPlus(false); set({ tabPicker: true }) }}><I n="browser" />A tab from Chrome or Safari</button>}
                  </>}
                </div>
              )}
            </span>
            {to?.chip}
            {to?.race}
            {!local && session.permMode !== 'plan' && !session.title.startsWith('Dia · ') && <GoalButton value={goal} onSet={setGoal} ask={look || home ? goalAsk : undefined} />}
            {look && !compact && !local && <ModePicker session={session} onPick={setMode} />}
            {!look && !home && !compact && !local && (!to || to.deliver) && <div className="seg" role="radiogroup" onKeyDown={navigateGroup} aria-label="Orchestrator">
              {(['off', 'auto', 'on'] as OrchestratorMode[]).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={session.mode === m} tabIndex={session.mode === m ? 0 : -1} className={session.mode === m ? 'on' : ''} onClick={() => setMode(m)} title={m === 'off' ? 'Direct: one model answers, no plan' : m === 'auto' ? 'Auto: plans only when splitting the work saves usage' : 'Plan: always split into steps and route each to the lightest model'}>
                  {m === 'off' ? 'Off' : m === 'auto' ? 'Auto' : 'On'}
                </button>
              ))}
            </div>}
            {!local && (!home || perm.id === 'full') && <PermPicker session={session} look={look} />}
            {look && <div style={{ flexGrow: 1 }} />}
            <span className="model-effort">
            <ModelPicker look={look} effort={home && !local ? { value: session.effort, efforts: model?.efforts ?? [], onPick: (effort) => void safe(api.call('updateSession', session.id, { effort })) } : undefined} session={session} includeLocal label={isProject ? 'Coordinator model' : local || session.mode === 'off' ? 'Chat model' : 'Planner and chat model'} onPick={(m) => void safe(api.call('updateSession', session.id, { model: m.id, effort: m.efforts.includes(session.effort) ? session.effort : m.defaultEffort }))} />
            {!local && !home && <EffortPicker look={look} value={session.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort) => void safe(api.call('updateSession', session.id, { effort }))} />}
            </span>
            {!look && <div style={{ flexGrow: 1 }} />}
            {!local && <ChatFull session={session} busy={busy} />}
            {!home && windowLimit && <UsageMenu projectId={session.projectId} sessionId={session.id} label={ringTip}>{look ? <UsedRing used={used ?? 0} danger={est[1] > left || st?.state === 'exhausted'} /> : <Ring used={used} danger={est[1] > left || st?.state === 'exhausted'} />}</UsageMenu>}
            {(canAside || to?.deliver && !local) && !message && !busy && <Speak onText={(t) => { setText(t); ta.current?.focus() }} />}
            {canAside && message && <button type="button" className="ib" title="Ask in the background ⌘↵" aria-label="Ask in the background" onClick={() => void aside()}><I n="threads" s={16} /></button>}
            {busy && message && !local && <button type="button" className="btn gh later" title="Send when this is done ⌥↵" onClick={() => void send('after')}>After</button>}
            {busy && <button type="button" className="ib" style={{ width: 32, height: 32, ...(message ? {} : { background: 'var(--sendb)', color: 'var(--sendf)' }), borderRadius: 9 }} title="Stop" aria-label="Stop" onClick={() => void safe(api.call('stop', session.id))}><I n="stop" s={13} /></button>}
            {(!busy || message && !local) && <button type="button" className="ib" style={{ width: 32, height: 32, background: message ? 'var(--sendb)' : 'var(--hv2)', color: message ? 'var(--sendf)' : 'var(--tx3)', borderRadius: 9 }} title={busy ? 'Say it now ↵' : 'Send ↵'} aria-label={busy ? 'Say it now' : 'Send'} disabled={!message} onClick={() => void send('now')}><I n="send" s={16} w={2.2} /></button>}
          </div>
        </div>
        <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--tx3)', marginTop: 6, minHeight: compact || to ? 0 : 16, display: compact && ready !== 'off' && !signedOut ? 'none' : 'block' }}>
          {ready === 'off' ? <span className="lm-hint">{model?.label} is not loaded. <button type="button" ref={loadButton} onClick={() => { loadNow(); ta.current?.focus() }}>Load it</button></span> : ready === 'loading' ? <span role="status">Loading {model?.label}. You can send now, and it answers once it is ready.</span> : local ? `Runs on this Mac with ${model?.images ? 'text, images and' : 'text and'} attached source files.` : signedOut ? <SignedOut engine={signedOut} /> : session.status === 'planning' ? 'Planning…' : session.status === 'awaiting_approval' ? 'A plan is waiting for you.' : ''}
        </div>
      </div>
    </div>
  )
}

function AttachmentChip({ path, image, onRemove }: { path: string; image?: boolean; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { if (image) void api.call('thumbUrl', path).then(setUrl).catch(() => {}) }, [path, image])
  const name = path.split('/').pop() ?? path
  const isDir = !/\.[a-z0-9]{1,8}$/i.test(name)
  const type = isDir ? 'FOLDER' : (name.split('.').pop() ?? '').toUpperCase()
  return (
    <div className={`attach ${image ? 'img' : 'file'}`} title={path}>
      <button type="button" className="attach-card" aria-label={`Open ${name}`} onClick={() => openFile(path)}>
        {image ? (url ? <img src={url} alt={name} /> : null) : <><span className="attach-name">{name}</span><span className="attach-type">{type}</span></>}
      </button>
      <button type="button" className="attach-x" aria-label={`Remove ${name}`} onClick={onRemove}><I n="x" s={11} /></button>
    </div>
  )
}
