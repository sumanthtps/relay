import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_SETTINGS, type AccentColor, type EngineId, type Settings } from '../../../shared/types'
import { defaults as diaDefaults, type DiaSettings } from '../../../shared/dia'
import { diaPrefs, type DiaApp } from '../../../shared/dia-light'
import { clock } from '../../../shared/dia-day'
import { assistantName, assistantTitle } from '../../../shared/assistant'
import { JOBS, type JobId, type JobModel } from '../../../shared/jobModels'
import { localLabel, localModelInfo } from '../../../shared/localModels'
import type { WindowPace } from '../../../shared/pace'
import type { RoutingRule } from '../../../core/router'
import { access, allowed, useDiaData } from '../DiaHome'
import { DiaRunNow, DiaSources } from '../Dia'
import { useDia } from '../DiaDay'
import { TimeField } from '../When'
import { Dropdown } from '../Dropdown'
import { ConnectorIcon, ProviderLogo } from '../icons'
import { ProviderCard } from '../Providers'
import { addFoundProject, api, safe, set, toast, useStore } from '../store'
import { EFFORT_OPTIONS, modelOptions, Toggle } from './kit'
import { OffLimits } from './OffLimits'
import { tankOf, type DiaTime } from './stages'
import { learnLine } from '../LearnCard'
import type { LearnView } from '../../../shared/learn'
import type { BackupInfo, BackupState } from '../../../shared/backup'

export type Page = 'permissions' | 'dia' | 'models' | 'plans' | 'local' | 'conn' | 'you' | 'look' | 'mac'
// Every setting is one entry, so its page, search and "changed by you" all show the same control.
export interface Entry {
  p: Page
  id: string
  t: string
  d?: string
  // Other words people may search for.
  w?: string
  // A heading above it.
  h?: string
  full?: boolean
  icon?: ReactNode
  c?: ReactNode
  // Has its place in the picture, so the page has no row for it.
  off?: boolean
  // Puts the default back. Only there when it was changed.
  back?: () => void
}

export function Pick<T extends string | number | boolean>({ label, value, options, save }: { label: string; value: T; options: [T, string][]; save: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) =>
    <button key={String(v)} type="button" aria-pressed={v === value} className={v === value ? 'on' : ''} onClick={() => { if (v !== value) save(v) }}>{text}</button>)}</div>
}
// A value from before, or set elsewhere, still shows as chosen.
const withOwn = (options: [number, string][], value: number, name: (v: number) => string): [number, string][] =>
  options.some(([v]) => v === value) ? options : [...options, [value, name(value)] as [number, string]].sort((a, b) => a[0] - b[0])

function Slide({ label, value, min, max, step, show, live, done }: { label: string; value: number; min: number; max: number; step: number; show: string; live: (v: number) => void; done: () => void }) {
  return <div className="st-slide"><input type="range" aria-label={label} aria-valuetext={show} min={min} max={max} step={step} value={value} onChange={(e) => live(+e.target.value)} onPointerUp={done} onKeyUp={done} onBlur={done} /><output>{show}</output></div>
}

function Text({ label, value, save, placeholder, area, max }: { label: string; value: string; save: (v: string) => void; placeholder?: string; area?: boolean; max?: number }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const props = { className: 'inp', 'aria-label': label, placeholder, maxLength: max, value: text, onChange: (e: { target: { value: string } }) => setText(e.target.value), onBlur: () => { if (text.trim() !== value.trim()) save(text.trim()) } }
  return area ? <textarea {...props} /> : <input {...props} style={{ width: 220 }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

export const MODES: Record<string, string> = { manual: 'Ask', auto: 'Auto', plan: 'Read-only', full: 'Full' }
const TIER = { light: 'Light and quick', mid: 'All-round', heavy: 'Strongest, slower' }
const COLOURS: AccentColor[] = ['indigo', 'violet', 'rose', 'amber', 'green', 'teal', 'graphite']
const WORK = ['Engineering', 'Data science', 'Design', 'Product management', 'Research', 'Education', 'Writing', 'Operations', 'Other']
const SHORTCUTS: [string, string][] = [
  ['⌘N', 'New chat'], ['⌘K', 'Search chats'], ['⌘,', 'Settings'], ['⌘\\', 'Side panel'], ['⌘B', 'Sidebar'], ['⌃`', 'Terminal'], ['⌘[ ⌘]', 'Back and forward'], ['⌘O', 'Open a project folder'],
  ['↵', 'Send'], ['⇧↵', 'New line'], ['⌘⇧P', 'Change permissions'], ['⌘↵', 'Run the waiting plan'], ['/', 'Search, while not writing'], ['Esc', 'Close']
]
const engineName = (e: EngineId) => (e === 'claude' ? 'Claude Code' : 'Codex')
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'long' })
const dayTime = (at: number) => `${day(at)} at ${clock(at)}`
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const backupDay = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const counted = (i: BackupInfo) => `${plural(i.chats, 'chat')} and ${plural(i.projects, 'project')}`
type BackupFound = BackupInfo & { sameMac: boolean }

type Shown = Partial<Settings>
export type SettingsData = ReturnType<typeof useSettingsData>

export function useSettingsData(saved: Settings) {
  // What a drag or a click shows before it is saved.
  const [draft, setDraft] = useState<Shown>({})
  const [diaDraft, setDiaDraft] = useState<Partial<DiaSettings>>({})
  // Letting go can come before the last move is drawn, so what to save is kept here too.
  const held = useRef<Shown>({}), diaHeld = useRef<Partial<DiaSettings>>({})
  const dia = useDia(), { prefs, setup, runs } = useDiaData()
  const engines = useStore((st) => st.engines), catalog = useStore((st) => st.catalog), projects = useStore((st) => st.projects)
  const profile = useStore((st) => st.profile), memories = useStore((st) => st.memories), locals = useStore((st) => st.localModels), login = useStore((st) => st.login)
  const [allow, setAllow] = useState<string[]>([])
  const [rules, setRules] = useState<RoutingRule[]>([])
  const [jobs, setJobs] = useState<JobModel[]>([])
  const [learned, setLearned] = useState<LearnView | null>(null)
  const learnAsk = useStore((st) => st.learnAsk)
  const [pace, setPace] = useState<WindowPace[]>([])
  const [github, setGithub] = useState<Awaited<ReturnType<typeof api.call<'githubStatus'>>> | null>(null)
  const [connected, setConnected] = useState<{ on: number; rows: { id: string; label: string; via: EngineId[] }[] } | null>(null)
  const [ask, setAsk] = useState<string | null>(null)
  const backups = useStore((st) => st.backups), [backup, setBackup] = useState<BackupState | null>(null)
  const [found, setFound] = useState<BackupFound | null>(null), [saving, setSaving] = useState(false)
  const [fresh, setFresh] = useState<string | null>(null)
  const loadBackup = useCallback(() => void api.call('backupState').then(setBackup).catch(() => undefined), [])
  useEffect(loadBackup, [backups, saved.backupFolder, loadBackup])
  const [dialog, setDialog] = useState<'memory' | 'import' | 'trial' | null>(null)

  const loadRules = useCallback(() => { void api.call('rules').then(setRules); void api.call('jobModels').then(setJobs) }, [])
  const loadAllow = useCallback(() => void api.call('allowRules').then(setAllow), [])
  useEffect(() => {
    loadAllow()
    void api.call('memories').then((m) => set({ memories: m }))
  }, [loadAllow])
  const signedIn = engines.filter((e) => e.signedIn).map((e) => e.engine).join()
  useEffect(() => {
    void api.call('connectorInventory', null, false).then(({ rows }) => {
      const list = rows.map((r) => ({ id: r.id, label: r.label, via: (['claude', 'codex'] as const).filter((e) => r[e].state === 'connected' && !r[e].off) }))
      setConnected({ on: list.filter((r) => r.via.length).length, rows: list })
    }).catch(() => undefined)
  }, [signedIn])
  useEffect(() => { void api.call('learned').then(setLearned).catch(() => undefined); void api.call('jobModels').then(setJobs).catch(() => undefined) }, [learnAsk, saved.learnModels, engines])
  useEffect(() => { loadRules(); void api.call('limitPace').then(setPace).catch(() => undefined) }, [engines, catalog, loadRules])
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void api.call('limitPace').then(setPace).catch(() => undefined) }, 60_000)
    return () => clearInterval(timer)
  }, [])
  const [githubTry, setGithubTry] = useState(0)
  const checkGithub = () => { setGithub(null); setGithubTry((n) => n + 1) }
  const githubDone = login?.engine === 'github' && login.done
  useEffect(() => void api.call('githubStatus').then(setGithub).catch(() => setGithub({ installed: true, signedIn: false } as Awaited<ReturnType<typeof api.call<'githubStatus'>>>)), [githubDone, githubTry])

  const live = (p: Shown) => { Object.assign(held.current, p); setDraft((d) => ({ ...d, ...p })) }
  const save = async (p: Shown) => {
    live(p)
    for (const k of Object.keys(p)) delete held.current[k as keyof Shown]
    await safe(api.call('saveSettings', p))
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => !(k in p) || !same(v, p[k as keyof Shown]))))
  }
  const liveDia = (p: Partial<DiaSettings>) => { Object.assign(diaHeld.current, p); setDiaDraft((d) => ({ ...d, ...p })) }
  const saveDia = async (p: Partial<DiaSettings>) => {
    liveDia(p)
    for (const k of Object.keys(p)) delete diaHeld.current[k as keyof DiaSettings]
    await safe(api.call('diaConfigure', p))
    setDiaDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => !(k in p) || !same(v, p[k as keyof DiaSettings]))))
  }
  return {
    s: { ...saved, ...draft } as Settings, live, save, done: (k: keyof Settings) => { if (k in held.current) void save({ [k]: held.current[k] }) },
    dia: dia ? ({ ...dia.settings, ...diaDraft } as DiaSettings) : null, liveDia, saveDia, doneDia: (k: keyof DiaSettings) => { if (k in diaHeld.current) void saveDia({ [k]: diaHeld.current[k] }) },
    prefs, setup, runs, engines, catalog, projects, profile, memories, locals, login, allow, loadAllow, rules, loadRules, jobs, setJobs, learned, setLearned, pace, github, checkGithub, connected, setConnected, fresh, setFresh, backup, loadBackup, found, setFound, saving, setSaving, ask, setAsk, dialog, setDialog
  }
}

function ConnectorRule({ d }: { d: SettingsData }) {
  const [app, setApp] = useState(''), [model, setModel] = useState('')
  const known = d.connected?.rows ?? []
  const add = () => {
    const m = d.catalog.find((x) => x.id === model)!
    void safe(api.call('saveRule', { id: crypto.randomUUID(), match: { connector: app }, engine: m.engine, modelId: m.id, tier: m.tier, priority: 20 })).then(() => { setApp(''); setModel(''); d.loadRules() })
  }
  if (d.connected && !known.length) return <button type="button" className="btn" onClick={() => set({ settingsTab: 'connectors' })}>Connect an app first</button>
  return <div className="st-form">
    <Dropdown label="Connector" value={app} onChange={setApp} options={[{ value: '', label: 'Connector' }, ...known.map((r) => ({ value: r.id, label: r.label }))]} />
    <Dropdown label="Model for it" value={model} onChange={setModel} options={[{ value: '', label: 'Model' }, ...modelOptions(d.catalog)]} />
    <button type="button" className="btn" disabled={!app || !model} title={!app || !model ? 'Choose a connector and a model' : undefined} onClick={add}>Add</button>
  </div>
}

export function GitHubSignIn({ d }: { d: Pick<SettingsData, 'login' | 'github' | 'checkGithub'> }) {
  const mine = d.login?.engine === 'github' ? (d.login as { done?: boolean; ok?: boolean; code?: string; url?: string; error?: string }) : null
  if (!d.github) return <span>Checking…</span>
  if (d.github.signedIn) return <span className="st-ok">Signed in</span>
  if (!d.github.installed) return <><button type="button" className="btn" onClick={() => void safe(api.call('copyText', 'brew install gh')).then((r) => { if (r !== null) toast('Copied. Paste it in Terminal.') })}>Copy command</button><button type="button" className="btn" onClick={d.checkGithub}>Check again</button></>
  return <>
    {mine && !mine.done && mine.code ? <>
      <span>Enter this code on GitHub’s page: <b className="mono" style={{ fontSize: 17, letterSpacing: 2, userSelect: 'all' }}>{mine.code}</b></span>
      <button type="button" className="btn" onClick={() => void api.call('openExternal', mine.url!)}>Open GitHub</button>
    </> : <button type="button" className="btn pr" disabled={!!mine && !mine.done} onClick={() => { set({ login: { engine: 'github' } }); void api.call('githubLogin') }}>Sign in</button>}
    {mine?.done && !mine.ok && <span role="alert">{mine.error ?? 'Sign-in did not finish.'}</span>}
  </>
}

// "Week: 45% left. At this pace it runs out on Sunday, before Tuesday’s reset."
export function weekLine(d: Pick<SettingsData, 'engines' | 'pace'>, engine: EngineId): string {
  const week = d.engines.find((e) => e.engine === engine)?.windows.find((w) => w.label.startsWith('Weekly'))
  if (!week) return ''
  const p = d.pace.find((x) => x.engine === engine && x.label === week.label), left = `Week: ${Math.max(0, Math.round(100 - week.usedPercent))}% left.`
  if (week.usedPercent >= 100 || !p?.known) return week.resetsAt ? `${left} Resets ${dayTime(week.resetsAt)}.` : left
  if (p.out) return `${left} At this pace it runs out ${dayTime(p.out)}${week.resetsAt ? `, before it resets on ${day(week.resetsAt)}` : ''}.`
  return `${left} At this pace it lasts${week.resetsAt ? ` until it resets on ${day(week.resetsAt)}` : ''}.`
}

export function settingRows(d: SettingsData, go: (p: Page) => void): Entry[] {
  const { s, save, dia, saveDia, prefs, setup, profile, ask, setAsk } = d
  const assistant = assistantTitle(s.assistantName, profile)
  const base = (k: keyof Settings) => (same(s[k], DEFAULT_SETTINGS[k]) ? undefined : () => void save({ [k]: DEFAULT_SETTINGS[k] }))
  const diaBase = (k: keyof DiaSettings) => (!dia || same(dia[k], diaDefaults[k]) ? undefined : () => void saveDia({ [k]: diaDefaults[k] }))
  const sure = (id: string, yes: string, act: () => void, start: ReactNode) => ask === id
    ? <><button type="button" className="btn dn" onClick={() => { setAsk(null); act() }}>{yes}</button><button type="button" className="btn" autoFocus onClick={() => setAsk(null)}>Keep</button></> : start
  const mode = s.defaultPermMode === 'acceptEdits' ? 'auto' : s.defaultPermMode
  const out: Entry[] = []
  const add = (...e: Entry[]) => void out.push(...e)

  const risk = (d2: string) => ({
    d: ask === 'risk' ? 'Turn it off? She could send, pay or delete before you see it.' : dia?.risk === false ? 'Off. She sends, pays and deletes without asking.' : d2,
    c: ask === 'risk' ? <><button type="button" className="btn dn" onClick={() => { setAsk(null); void saveDia({ risk: false }) }}>Turn off</button><button type="button" className="btn pr" autoFocus onClick={() => setAsk(null)}>Keep on</button></>
      : <Toggle label="Dia asks before risky steps" on={dia?.risk !== false} onChange={(on) => { if (on) void saveDia({ risk: true }); else setAsk('risk') }} />,
    back: diaBase('risk')
  })

  /* Permissions */
  add({ p: 'permissions', id: 'mode', t: 'New chats start in', d: 'Change it for one chat with ⌘⇧P.', w: 'ask asking approve stop permission danger dangerous delete full access auto safe default', back: base('defaultPermMode'),
    c: <Pick label="New chats start in" value={mode} options={Object.entries(MODES) as [typeof mode, string][]} save={(defaultPermMode) => void save({ defaultPermMode })} /> })
  if (dia) add({ p: 'permissions', id: 'risk2', t: dia.risk ? 'Dia waits for your yes' : 'Dia doesn’t ask', w: 'asking risky dangerous payment send', ...risk('In every mode, and with every model.'), back: undefined })
  add({ p: 'permissions', id: 'github', t: 'Work started by GitHub always asks', d: 'Before each risky step, whatever new chats start in. It waits for your answer.', w: 'issue rule event anyone full secret push', c: <button type="button" className="btn" onClick={() => set({ settingsOpen: false, page: 'scheduled' })}>Rules</button> })
  add({ p: 'permissions', id: 'app-rules', t: 'An app can have its own rule', d: 'Ask every time, or only read. It counts in every mode, and has no time limit.', w: 'connector app slack linear ask read only rule', c: <button type="button" className="btn" onClick={() => go('conn')}>Open</button> })
  add(
    { p: 'permissions', id: 'start', h: 'Plans with several steps', t: 'Start by themselves', w: 'plan wait seconds countdown approve asking automatic', d: s.reviewWaves && s.autoApprove ? 'Plans with several parts still wait, because you check between steps.' : undefined,
      back: base('autoApprove') || (s.autoApprove ? base('autoApproveDelaySec') : undefined) ? () => void save({ autoApprove: DEFAULT_SETTINGS.autoApprove, autoApproveDelaySec: DEFAULT_SETTINGS.autoApproveDelaySec }) : undefined,
      c: <Pick label="Start by themselves" value={s.autoApprove ? s.autoApproveDelaySec : 0} options={withOwn([[0, 'Never'], [10, 'After 10 s'], [30, 'After 30 s']], s.autoApprove ? s.autoApproveDelaySec : 0, (v) => `After ${v} s`)} save={(v) => void save(v ? { autoApprove: true, autoApproveDelaySec: v } : { autoApprove: false })} /> },
    { p: 'permissions', id: 'between', t: 'Check with me between steps', w: 'waves review plan asking', back: base('reviewWaves'), c: <Toggle label="Check with me between steps" on={!!s.reviewWaves} onChange={(reviewWaves) => void save({ reviewWaves })} /> },
    { p: 'permissions', id: 'cap', t: 'One plan may use up to', d: 'Of a 5-hour limit. Past this, it asks.', w: 'budget spend limit usage', back: base('budgetPercentPerPlan'),
      c: <Slide label="One plan may use up to" value={s.budgetPercentPerPlan} min={5} max={100} step={5} show={`${s.budgetPercentPerPlan}%`} live={(v) => d.live({ budgetPercentPerPlan: v })} done={() => d.done('budgetPercentPerPlan')} /> }
  )
  d.allow.forEach((k, i) => {
    const [where, ...rule] = k.includes('|') ? k.split('|') : ['*', k]
    add({ p: 'permissions', id: `allow-${k}`, h: i ? undefined : 'You said “always” to', t: rule.join('|'), d: where === '*' ? 'In all chats' : `In ${d.projects.find((p) => p.id === where)?.name ?? 'one project'}`, w: 'always allowed remove',
      c: <button type="button" className="btn" onClick={() => void safe(api.call('removeAllowRule', k)).then(d.loadAllow)}>Remove</button> })
  })

  /* Dia */
  if (dia) {
    const own = d.catalog.find((m) => m.id === dia.model), other: EngineId = own?.engine === 'claude' ? 'codex' : 'claude'
    const light = d.catalog.find((m) => m.engine === other && m.tier === 'light')?.label ?? engineName(other)
    const flip = (id: string, k: 'enabled' | 'ai' | 'weekends' | 'transcribe' | 'note' | 'plans' | 'slackDrafts', t: string, w: string, more: Partial<Entry> = {}): Entry => ({ p: 'dia', id, t, w, back: diaBase(k), c: <Toggle label={t} on={!!dia[k]} onChange={(v) => void saveDia({ [k]: v })} />, ...more })
    add(
      { p: 'dia', id: 'dia-model', t: 'Her model', d: `Used for Dia and ${assistant}.${own && own.tier !== 'light' ? ' Uses more of your plan.' : ''}`, w: 'dia model luna haiku opus sonnet astra sol choose works through engine', full: true, back: diaBase('model'),
        c: <div className="st-models" role="group" aria-label="Her model">{(['codex', 'claude'] as const).map((e) => [
          <h4 key={e}><ProviderLogo engine={e} size={15} />{e === 'codex' ? 'On your ChatGPT plan' : 'On your Claude plan'}{d.engines.find((x) => x.engine === e)?.signedIn ? '' : ', signed out'}</h4>,
          ...d.catalog.filter((m) => m.engine === e).map((m) => <button key={m.id} type="button" aria-pressed={m.id === dia.model} onClick={() => void saveDia({ model: m.id })}><b>{m.label}</b><small>{m.id === diaDefaults.model ? 'Default. ' : ''}{TIER[m.tier]}</small></button>)
        ])}</div> },
      { p: 'dia', id: 'risk', t: 'Asks before risky steps', w: 'dia dangerous permission ask asking send pay delete', ...risk('Sending, paying, deleting, posting or changing an account.') },
      { p: 'dia', id: 'out', t: 'If that plan runs out', w: 'dia limit fallback', d: dia.out === 'other' ? 'She tells you when she changes.' : 'She does nothing new until then.', back: diaBase('out'),
        c: <Pick label="If that plan runs out" value={dia.out} options={[['other', `Use ${light}`], ['wait', 'Wait for the reset']]} save={(v) => void saveDia({ out: v })} /> }
    )
    if (prefs && setup) {
      const voice = (key: 'wake' | 'talk' | 'voice', t: string, why: string, h?: string): Entry => ({ p: 'dia', id: key, h, t, d: why, w: 'microphone listen voice talk speak sound mute quiet', back: prefs[key] === diaPrefs[key] ? undefined : () => void safe(api.call('diaSetPrefs', { [key]: diaPrefs[key] })),
        c: <Toggle label={t} on={prefs[key]} onChange={async (on) => {
          if (on && key !== 'voice' && setup.microphone !== 'granted' && !(await safe(api.call('diaRequestMicrophone')))) { void api.call('diaOpenMicrophoneSettings'); return }
          void safe(api.call('diaSetPrefs', { [key]: on }))
        }} /> })
      add(
        voice('wake', 'Wake with “Hey Dia”', prefs.error || 'She listens on this Mac only.', 'Voice'),
        voice('talk', 'Start listening when she opens', setup.codex === 'ready' ? 'Live voice always uses your ChatGPT plan.' : 'Sign in to Codex for live voice. Until then she uses your Mac’s.'),
        voice('voice', 'Speak out loud', 'When off, her words show on screen.')
      )
    }
    const time = (k: DiaTime, t: string, w: string): Entry => ({ p: 'dia', id: `time-${k}`, off: true, t, w, back: diaBase(k), c: <span style={{ width: 120, display: 'inline-flex' }}><TimeField label={t} value={dia[k]} onChange={(v) => void saveDia({ [k]: v })} /></span> })
    const every = dia.every ?? 3
    add(
      { p: 'dia', id: 'assistant', h: assistant, t: 'Assistant name', d: `Whose assistant this is. The page is called “${assistant}”.`, w: 'dia daily rename call title', back: s.assistantName ? () => void save({ assistantName: '' }) : undefined,
        c: <Text label="Assistant name" max={40} value={assistantName(s.assistantName, d.profile)} placeholder={assistantName('', d.profile) || 'Your name'} save={(v) => void save({ assistantName: assistantName(v) })} /> },
      flip('daily', 'enabled', 'Plan and brief my day', 'dia daily assistant brief briefing background run', { d: 'Your brief, meetings and summary, at the times above.' }),
      time('morning', 'Morning brief', 'time briefing'), time('digest', 'Digest', 'time news'), time('summary', 'Evening summary', 'time'), time('quietStart', 'Quiet hours start', 'time silent night do disturb'), time('quietEnd', 'Quiet hours end', 'time silent morning do disturb'),
      { p: 'dia', id: 'eager', t: 'Tells you about new work', d: { Quiet: 'Only what you ask for.', Normal: 'Urgent work.', Eager: 'All new work, and the digest.' }[dia.mode], w: 'proactive notify interrupt quiet', back: diaBase('mode'), c: <Pick label="Tells you about new work" value={dia.mode} options={[['Quiet', 'Quiet'], ['Normal', 'Normal'], ['Eager', 'Eager']]} save={(v) => void saveDia({ mode: v })} /> },
      { p: 'dia', id: 'watch', t: 'Always tell me about', w: 'watch notify manager', full: true, back: diaBase('watch'), c: <Text area label="Always tell me about" max={2000} value={dia.watch ?? ''} placeholder="Anything from my manager, or a pull request waiting more than a day" save={(watch) => void saveDia({ watch })} /> },
      { p: 'dia', id: 'lead', t: 'Note before a meeting', w: 'meeting prep minutes', back: diaBase('lead'), c: <Pick label="Note before a meeting" value={dia.lead} options={withOwn([[5, '5 min'], [15, '15 min'], [30, '30 min']], dia.lead, (v) => `${v} min`)} save={(lead) => void saveDia({ lead })} /> },
      { p: 'dia', id: 'heads-up', t: 'Say when a meeting is about to start', w: 'meeting reminder notification join minutes', back: diaBase('headsUp'), c: <Pick label="Say when a meeting is about to start" value={dia.headsUp ?? 0} options={withOwn([[0, 'Off'], [1, '1 min'], [5, '5 min'], [10, '10 min']], dia.headsUp ?? 0, (v) => `${v} min`)} save={(v) => void saveDia({ headsUp: v })} /> },
      flip('transcribe', 'transcribe', 'Take notes in meetings', 'transcribe transcription meeting', { d: 'Offered each time, made on this Mac. Needs macOS 26.' }),
      flip('brief-note', 'note', 'Show the morning brief under her light', 'notice popup'),
      flip('weekends', 'weekends', 'Weekends too', 'saturday sunday brief'),
      { p: 'dia', id: 'weekly', t: 'Weekly summary on', w: 'weekly friday', back: diaBase('weekly'), c: <Pick label="Weekly summary on" value={dia.weekly} options={([1, 2, 3, 4, 5, 6, 0] as const).map((n) => [n, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][n]] as [number, string])} save={(weekly) => void saveDia({ weekly })} /> },
      flip('dia-plans', 'plans', 'Draft a plan for each day', 'planning goals'),
      { p: 'dia', id: 'dia-notes', t: 'Keep in mind when planning', w: 'planning notes', full: true, back: diaBase('notes'), c: <Text area label="Keep in mind when planning" value={dia.notes} placeholder="No meetings before ten, or deep work in the morning" save={(notes) => void saveDia({ notes })} /> },
      flip('ai', 'ai', 'Daily digest', 'news papers youtube digest stories', { h: 'What she reads', d: 'A few stories a day on your topics.' }),
      { p: 'dia', id: 'every', t: 'Checks your apps', w: 'connected slack gmail hours often', back: diaBase('every'), c: <Pick label="Checks your apps" value={every} options={withOwn([[1, 'Hourly'], [3, 'Every 3 h'], [6, 'Every 6 h']], every, (v) => `Every ${v} h`)} save={(v) => void saveDia({ every: v })} /> },
      flip('slack-drafts', 'slackDrafts', 'Draft replies in Slack', 'slack dm direct message reply answer draft auto chatgpt', { d: 'For direct messages, written by ChatGPT. You read and send them.' }),
      { p: 'dia', id: 'topics', t: 'Apps, topics and feeds', d: 'What she reads for the brief and the digest.', w: 'news papers youtube digest interests sources slack gmail notion linear calendar arxiv muted', full: ask === 'topics', c: ask === 'topics' ? <><DiaSources s={dia} /><button type="button" className="btn" onClick={() => setAsk(null)}>Done</button></> : <button type="button" className="btn" onClick={() => setAsk('topics')}>Choose</button> },
      { p: 'dia', id: 'allowance', t: 'Most she may use in a day', d: 'In thousands of tokens. What you start yourself doesn’t count.', w: 'budget allowance limit tokens', back: diaBase('allowance'),
        c: <Slide label="Most she may use in a day" value={Math.round(dia.allowance / 1000)} min={50} max={Math.max(1000, Math.ceil(dia.allowance / 50000) * 50)} step={50} show={`${Math.round(dia.allowance / 1000)}k`} live={(v) => d.liveDia({ allowance: v * 1000 })} done={() => d.doneDia('allowance')} /> }
    )
    if (prefs) add({ p: 'dia', id: 'blocked', h: 'What she may use on this Mac', t: 'Apps she never touches', d: 'She can’t see, click or type in these. If a task needs one, she stops and tells you.', w: 'block blocked off limits private exclude deny list apps password bank', full: true,
      back: prefs.blocked.length ? () => void safe(api.call('diaSetPrefs', { blocked: [] })) : undefined, c: <OffLimits apps={prefs.blocked} save={(blocked: DiaApp[]) => void safe(api.call('diaSetPrefs', { blocked }))} /> })
    if (setup) access.forEach((a, i) => add({ p: 'dia', id: `mac-${a.key}`, h: i || prefs ? undefined : 'What she may use on this Mac', t: a.name, d: `${a.why[0].toUpperCase()}${a.why.slice(1)}.`, w: 'access permission allow',
      c: allowed(setup, a.key) ? <span className="st-ok">Allowed</span> : <button type="button" className="btn" onClick={() => void safe(Promise.resolve(a.open()))}>Allow</button> }))
    add(
      { p: 'dia', id: 'run-now', h: 'Now, and before', t: 'Make one now', w: 'run brief summary digest', full: true, c: <DiaRunNow /> },
      { p: 'dia', id: 'history', t: `${d.runs?.length ?? 0} tasks on this Mac`, d: 'Dia keeps the last 200.', w: 'history clear', c: sure('history', 'Clear all', () => void safe(api.call('diaForgetRun')), <button type="button" className="btn" disabled={!d.runs?.length} title={d.runs?.length ? undefined : 'Nothing to clear yet'} onClick={() => setAsk('history')}>Clear</button>) },
      { p: 'dia', id: 'dia-clear', t: ask === 'dia-clear' ? 'Delete all Dia data?' : 'Delete Dia’s data', d: 'Her briefs, tasks, settings and meeting notes.', w: 'remove reset erase', c: sure('dia-clear', 'Delete all Dia data', () => void safe(api.call('diaClear')), <button type="button" className="btn dn" onClick={() => setAsk('dia-clear')}>Delete</button>) }
    )
  }

  /* Models */
  add(
    { p: 'models', id: 'how', t: 'A new chat', d: { auto: 'Thunder answers small things and plans big ones.', off: 'Your model answers everything itself.', on: 'Every request is split into steps first.' }[s.defaultMode], w: 'auto direct plan orchestrator routing mode', back: base('defaultMode'),
      c: <Pick label="A new chat" value={s.defaultMode} options={[['auto', 'Auto'], ['off', 'Straight answer'], ['on', 'Plan first']]} save={(defaultMode) => void save({ defaultMode })} /> },
    { p: 'models', id: 'model', t: 'Starts with', w: 'default model sonnet opus sol new chat', back: s.defaultModel === DEFAULT_SETTINGS.defaultModel ? undefined : () => void save({ defaultModel: DEFAULT_SETTINGS.defaultModel, defaultEngine: DEFAULT_SETTINGS.defaultEngine }),
      c: <Dropdown label="Starts with" align="right" value={s.defaultModel} onChange={(v) => void save({ defaultModel: v, defaultEngine: d.catalog.find((x) => x.id === v)?.engine ?? s.defaultEngine })} options={modelOptions([...d.catalog, ...d.locals.map((m) => localModelInfo(m.name))])} /> },
    { p: 'models', id: 'effort', t: 'Thinks', w: 'effort high low slow fast think', back: base('defaultEffort'), c: <Pick label="Thinks" value={s.defaultEffort} options={EFFORT_OPTIONS.map((e) => [e.value, { low: 'A little', medium: 'Normally', high: 'Hard', xhigh: 'Harder', max: 'Hardest' }[e.value]!])} save={(defaultEffort) => void save({ defaultEffort })} /> },
    { p: 'models', id: 'workers', t: 'Jobs at once, on each plan', w: 'workers parallel concurrency', back: base('maxWorkersPerEngine'), c: <Pick label="Jobs at once, on each plan" value={s.maxWorkersPerEngine} options={[1, 2, 3, 4].map((n) => [n, String(n)])} save={(maxWorkersPerEngine) => void save({ maxWorkersPerEngine })} /> }
  )
  for (const j of d.jobs) {
    const job = JOBS.find((x) => x.id === j.id)!
    add({ p: 'models', id: `job-${j.id}`, off: true, t: `${job.name} go to`, w: 'job model route', back: j.yours ? () => void setJob(d, j.id, null) : undefined,
      c: <Dropdown label={`${job.name} go to`} align="right" value={j.model} onChange={(v) => void setJob(d, j.id, v)} options={modelOptions(d.catalog)} /> })
  }
  d.rules.filter((r) => !r.id.startsWith('job-')).forEach((r, i) => {
    const what = [r.match.kind?.replaceAll('_', ' '), r.match.connector && (d.connected?.rows.find((c) => c.id === r.match.connector)?.label ?? r.match.connector), r.match.keyword].filter(Boolean).join(', ')
    add({ p: 'models', id: `rule-${r.id}`, h: i ? undefined : 'Your rules', icon: r.match.connector ? <ConnectorIcon name={r.match.connector} size={26} /> : undefined, t: what || 'Rule', d: `Always uses ${d.catalog.find((m) => m.id === r.modelId)?.label ?? r.tier}.`, w: 'routing rule connector',
      c: <button type="button" className="btn" onClick={() => void safe(api.call('deleteRule', r.id)).then(d.loadRules)}>Remove</button> })
  })
  add({ p: 'models', id: 'rules', h: d.rules.some((r) => !r.id.startsWith('job-')) ? undefined : 'Your rules', t: 'A model for one connector', d: 'For example, Slack always uses Haiku.', w: 'routing rule', full: ask === 'rule', c: ask === 'rule' ? <ConnectorRule d={d} /> : <button type="button" className="btn" onClick={() => setAsk('rule')}>Add</button> })

  const L = d.learned
  if (L) {
    const label = (id: string) => d.catalog.find((m) => m.id === id)?.label ?? id
    const act = (p: Promise<LearnView>) => void safe(p).then((r) => { if (r) { d.setLearned(r); void api.call('jobModels').then(d.setJobs) } })
    add({ p: 'models', id: 'learn', h: 'Learning', t: 'Learn which model to use', d: !s.learnModels ? 'Off. Thunder uses its usual models.' : L.count ? `From ${L.count === 1 ? '1 step' : `${L.count} steps`} on this Mac. It asks before it changes anything.` : 'From work done on this Mac. It asks before it changes anything.', w: 'auto learn cheapest least usage smart routing', back: base('learnModels'),
      c: <Toggle label="Learn which model to use" on={s.learnModels} onChange={(learnModels) => void save({ learnModels })} /> })
    if (L.ask) { const a = L.ask; add({ p: 'models', id: 'learn-ask', t: `Use ${label(a.model)} for ${a.name.toLowerCase()}?`, d: learnLine(a, label), w: 'learn suggestion', c: <><button type="button" className="btn" onClick={() => act(api.call('answerLearned', a.group, a.model, false))}>Keep {label(a.over)}</button><button type="button" className="btn pr" onClick={() => act(api.call('answerLearned', a.group, a.model, true))}>Use {label(a.model)}</button></> }) }
    if (s.learnModels) for (const c of L.choices) add({ p: 'models', id: `learnt-${c.group}`, t: `${c.name} go to ${label(c.model)}`, d: 'You agreed to this.', w: 'learned', c: <button type="button" className="btn" aria-label={`Undo: ${c.name}`} onClick={() => act(api.call('answerLearned', c.group, c.model, false))}>Undo</button> })
    if (L.count || L.choices.length) add({ p: 'models', id: 'learn-reset', t: ask === 'learn-reset' ? 'Forget all of it?' : 'Start learning again', d: 'Forgets what it counted and what you agreed to.', w: 'reset forget learned', c: sure('learn-reset', 'Forget', () => act(api.call('forgetLearned')), <button type="button" className="btn" onClick={() => setAsk('learn-reset')}>Reset</button>) })
  }

  if (d.engines.some((e) => e.signedIn)) add({ p: 'models', id: 'trial', h: 'Compare', t: 'Test on your past tasks', d: 'Asks a few of your old questions again, with another model or a skill, and compares the answers.', w: 'try eval benchmark compare skill better new model replay',
    c: <button type="button" className="btn" onClick={() => d.setDialog('trial')}>Set up a test</button> })

  /* Plans */
  for (const e of ['claude', 'codex'] as const) {
    const st = d.engines.find((x) => x.engine === e)
    if (!st) continue
    const name = engineName(e), icon = <ProviderLogo engine={e} size={28} />, w = `account sign in out login ${e === 'claude' ? 'anthropic' : 'openai chatgpt'} subscription usage limit weekly`
    if (!st.signedIn) add({ p: 'plans', id: `plan-${e}`, t: name, w, full: true, icon, d: 'Thunder never sees your password.', c: <ProviderCard e={st} /> })
    else add({ p: 'plans', id: `plan-${e}`, t: name, icon, w, d: ask === `out-${e}` ? `This signs ${name} out everywhere on this Mac.` : [[st.account, st.plan].filter(Boolean).join(', '), weekLine(d, e), st.error].filter(Boolean).join(' · '),
      c: ask === `out-${e}` ? <><button type="button" className="btn dn" onClick={() => { setAsk(null); void safe(api.call('logout', e)) }}>Sign out</button><button type="button" className="btn" autoFocus onClick={() => setAsk(null)}>Stay</button></>
        : <><button type="button" className="btn gh" onClick={() => void safe(api.call('refreshEngines'))}>Refresh</button><button type="button" className="btn" aria-label={`Sign out of ${name}`} onClick={() => setAsk(`out-${e}`)}>Sign out</button></> })
  }
  add(
    { p: 'plans', id: 'github', t: 'GitHub', icon: <ConnectorIcon name="github" />, d: d.github?.installed === false ? 'Needs GitHub’s command-line tool. In Terminal: brew install gh' : d.github?.signedIn ? `${d.github.user}. For pull requests.` : 'For pull requests.', w: 'account sign in github', c: <GitHubSignIn d={d} /> },
    { p: 'plans', id: 'low', h: 'When a plan runs low', t: 'Low means', d: 'Or drag the line in the picture.', w: 'limit threshold near', back: base('nearLimitPercent'),
      c: <Slide label="Low means" value={100 - s.nearLimitPercent} min={5} max={60} step={5} show={`${100 - s.nearLimitPercent}% left`} live={(v) => d.live({ nearLimitPercent: 100 - v })} done={() => d.done('nearLimitPercent')} /> },
    { p: 'plans', id: 'failover', t: 'Move work to the other plan', w: 'failover switch limit', back: base('failover'), c: <Toggle label="Move work to the other plan" on={s.failover} onChange={(failover) => void save({ failover })} /> },
    { p: 'plans', id: 'wait-reset', t: 'Carry on after a limit resets', d: 'When every plan is used up, work waits, then carries on by itself. Waiting never uses credits.', w: 'wait continue resume used up hold limit reset', back: base('waitForReset'), c: <Toggle label="Carry on after a limit resets" on={s.waitForReset} onChange={(waitForReset) => void save({ waitForReset })} /> },
    { p: 'plans', id: 'balance', t: 'Give new project work to the fuller plan', d: 'When both have about the same left, they take turns.', w: 'balance share limit', back: base('balancePlans'), c: <Toggle label="Give new project work to the fuller plan" on={s.balancePlans !== false} onChange={(balancePlans) => void save({ balancePlans })} /> },
    { p: 'plans', id: 'cross', t: 'Have the other plan check bigger changes', d: 'In project threads. It reads them once, and again if it asked for a fix. This uses some of both plans.', w: 'review second cross check codex claude', back: base('crossCheck'), c: <Toggle label="Have the other plan check bigger changes" on={s.crossCheck !== false} onChange={(crossCheck) => void save({ crossCheck })} /> }
  )
  ;(['claude', 'codex'] as const).filter((e) => d.engines.find((x) => x.engine === e)?.signedIn).forEach((e, i) => {
    const cap = s.creditCap[e], put = (v: number) => ({ creditCap: { ...s.creditCap, [e]: v } }), own = d.engines.find((x) => x.engine === e)?.credits
    add({ p: 'plans', id: `credit-${e}`, h: i ? undefined : 'If you have credits', t: `${e === 'claude' ? 'Claude' : 'Codex'} credits, up to`, d: `Asks first, then again after this much.${own ? ` ${own.label}: ${own.detail}.` : ''}`, w: 'credits extra usage money dollars spend overage budget cost',
      back: cap === DEFAULT_SETTINGS.creditCap[e] ? undefined : () => void save(put(DEFAULT_SETTINGS.creditCap[e])),
      c: <Slide label={`${e === 'claude' ? 'Claude' : 'Codex'} credits, up to`} value={cap} min={e === 'claude' ? 1 : 25} max={Math.max(cap, e === 'claude' ? 50 : 1000)} step={e === 'claude' ? 1 : 25} show={e === 'claude' ? `$${cap}` : `${cap}`} live={(v) => d.live(put(v))} done={() => d.done('creditCap')} /> })
  })
  add(
    { p: 'plans', id: 'usage', h: 'More', t: 'This week, by model', w: 'usage cost dollars tokens spend', c: <button type="button" className="btn" onClick={() => set({ settingsOpen: false, page: 'usage' })}>Open usage</button> },
    { p: 'plans', id: 'security', t: 'Passwords and signed-in devices', d: 'On each company’s own site.', w: 'security two-step account delete', c: <><button type="button" className="btn" onClick={() => void api.call('openExternal', 'https://claude.ai/settings/account')}>Claude</button><button type="button" className="btn" onClick={() => void api.call('openExternal', 'https://chatgpt.com/#settings/Security')}>ChatGPT</button></> }
  )

  /* Local models and connectors have pages of their own, so these are for search. */
  for (const m of d.locals) add({ p: 'local', id: `local-${m.name}`, off: true, t: localLabel(m.name), d: 'On this Mac.', w: `ollama offline local model ${m.name}`, c: <button type="button" className="btn" onClick={() => go('local')}>Open</button> })
  add({ p: 'local', id: 'local-get', off: true, t: 'Get a model for this Mac', w: 'ollama download offline local gemma qwen find', c: <button type="button" className="btn" onClick={() => go('local')}>Open</button> })
  for (const r of d.connected?.rows ?? []) add({ p: 'conn', id: `conn-${r.id}`, off: true, icon: <ConnectorIcon name={r.id} />, t: r.label, d: r.via.length ? `Through ${r.via.map(engineName).join(' and ')}.` : 'Needs you.', w: 'connector plugin app', c: <>{r.via.map((e) => <ProviderLogo key={e} engine={e} size={20} />)}<button type="button" className="btn" onClick={() => go('conn')}>Open</button></> })
  add({ p: 'conn', id: 'conn-add', off: true, t: 'Add a connector, skill or command', w: 'mcp server plugin connect app slack github gmail drive subagent', c: <button type="button" className="btn" onClick={() => go('conn')}>Open</button> })

  /* You */
  if (profile) {
    const put = (p: Partial<typeof profile>) => void safe(api.call('saveProfile', p)).then((r) => r && set({ profile: r }))
    add(
      { p: 'you', id: 'call', t: 'Call me', w: 'name profile', c: <Text label="Call me" value={profile.callName} placeholder={profile.name} save={(callName) => put({ callName })} /> },
      { p: 'you', id: 'work', t: 'My work', w: 'job profile', c: <Dropdown label="My work" align="right" value={profile.work} onChange={(work) => put({ work })} options={[{ value: '', label: 'Choose' }, ...WORK.map((x) => ({ value: x, label: x }))]} /> },
      { p: 'you', id: 'instructions', t: 'Instructions', d: 'Claude Code and Codex read these outside Thunder too.', w: 'rules style short answers global', full: true, c: <Text area label="Instructions" value={s.globalInstructions} placeholder="Keep answers short. Show the result first." save={(v) => void safe(api.call('setGlobalInstructions', v))} /> },
      { p: 'you', id: 'fullname', t: 'Full name and photo', d: 'Shown in Thunder only.', w: 'profile picture', c: <>
        {profile.photo && <img src={profile.photo} alt="" style={{ width: 30, height: 30, borderRadius: 99, objectFit: 'cover' }} />}
        <Text label="Full name" value={profile.name} save={(name) => put({ name })} />
        <button type="button" className="btn" onClick={() => void safe(api.call('pickPhoto')).then((r) => r && set({ profile: r }))}>Photo</button>
        {profile.photo && <button type="button" className="btn gh" onClick={() => put({ photo: null })}>Remove</button>}
      </> }
    )
  }
  d.memories.slice(0, 5).forEach((m, i) => add({ p: 'you', id: `mem-${m.id}`, h: i ? undefined : 'Remembered', t: m.text, w: 'memory forget', c: <button type="button" className="btn" aria-label={`Forget: ${m.text}`} onClick={() => void safe(api.call('deleteMemory', m.id)).then((r) => r && set({ memories: r }))}>Forget</button> }))
  add(
    { p: 'you', id: 'memories', h: d.memories.length ? undefined : 'Remembered', t: d.memories.length > 5 ? `All ${d.memories.length} things` : 'Add or change one', d: 'Kept on this Mac only.', w: 'memory open list', c: <button type="button" className="btn" onClick={() => d.setDialog('memory')}>Open</button> },
    { p: 'you', id: 'generate', h: 'Memory', t: 'Remember things from chats', d: 'Uses a little of your plan.', w: 'memory generate learn', back: base('memoryGenerate'), c: <Toggle label="Remember things from chats" on={s.memoryGenerate} onChange={(memoryGenerate) => void save({ memoryGenerate })} /> },
    { p: 'you', id: 'recall', t: 'Look things up in past chats', w: 'memory search history reference', back: base('memorySearch'), c: <Toggle label="Look things up in past chats" on={s.memorySearch} onChange={(memorySearch) => void save({ memorySearch })} /> },
    { p: 'you', id: 'sensitive', t: 'Include sensitive topics', d: 'Such as health or beliefs.', w: 'memory private health', back: base('memorySensitive'), c: <Toggle label="Include sensitive topics" on={s.memorySensitive} onChange={(memorySensitive) => void save({ memorySensitive })} /> },
    { p: 'you', id: 'move', t: 'Bring memory in, or take it out', w: 'memory import export chatgpt', c: <><button type="button" className="btn" onClick={() => d.setDialog('import')}>Import</button><button type="button" className="btn" onClick={() => void safe(api.call('exportMemory')).then((p) => p && toast('Exported'))}>Export</button></> }
  )

  /* Appearance */
  const font = s.responseFont === 'match' ? s.interfaceFont : null
  add(
    { p: 'look', id: 'theme', t: 'Theme', w: 'dark light night colour color', back: base('theme'), c: <Pick label="Theme" value={s.theme} options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as Mac']]} save={(theme) => void save({ theme })} /> },
    { p: 'look', id: 'colour', t: 'Colour', w: 'accent color', back: base('accentColor'), c: <div className="st-colours" role="group" aria-label="Colour">{COLOURS.map((c) => <button key={c} type="button" className={`accent-${c}`} aria-pressed={s.accentColor === c} aria-label={c} title={c} onClick={() => void save({ accentColor: c })}><i /></button>)}</div> },
    // The window would grow under the pointer, so only the picture follows until you let go.
    { p: 'look', id: 'size', t: 'Size of everything', w: 'bigger smaller text zoom font large', back: base('zoom'), c: <Slide label="Size of everything" value={s.zoom} min={80} max={150} step={5} show={`${s.zoom}%`} live={(zoom) => d.live({ zoom })} done={() => d.done('zoom')} /> },
    { p: 'look', id: 'width', t: 'Chat width', w: 'wide narrow transcript', back: base('transcriptWidth'), c: <Pick label="Chat width" value={s.transcriptWidth} options={[['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide']]} save={(transcriptWidth) => void save({ transcriptWidth })} /> },
    { p: 'look', id: 'font', t: 'Font', d: font ? undefined : 'Replies have a font of their own. Choose one here to use it everywhere.', w: 'typeface serif interface response', back: base('interfaceFont') || base('responseFont') ? () => void save({ interfaceFont: 'system', responseFont: 'match' }) : undefined,
      c: <Pick label="Font" value={font ?? ''} options={[['system', 'System'], ['inter', 'Inter'], ['serif', 'Serif'], ['mono', 'Mono']]} save={(f) => void save({ interfaceFont: f as Settings['interfaceFont'], responseFont: 'match' })} /> },
    { p: 'look', id: 'code-size', t: 'Code size', w: 'font smaller bigger', back: base('codeFontSize'), c: <Slide label="Code size" value={s.codeFontSize} min={11} max={16} step={1} show={`${s.codeFontSize} px`} live={(codeFontSize) => d.live({ codeFontSize })} done={() => d.done('codeFontSize')} /> },
    { p: 'look', id: 'code-colours', t: 'Code colours', w: 'theme syntax color', back: base('codeThemeLight') || base('codeThemeDark') ? () => void save({ codeThemeLight: DEFAULT_SETTINGS.codeThemeLight, codeThemeDark: DEFAULT_SETTINGS.codeThemeDark }) : undefined,
      c: <Pick label="Code colours" value={`${s.codeThemeLight} ${s.codeThemeDark}`} options={[['relay-paper relay-night', 'Paper and Night'], ['relay-daylight relay-ink', 'Daylight and Ink']]} save={(v) => { const [codeThemeLight, codeThemeDark] = v.split(' '); void save({ codeThemeLight, codeThemeDark }) }} /> },
    { p: 'look', id: 'code-font', t: 'Code font', w: 'monospace berkeley jetbrains', back: base('codeFont'), c: <Text label="Code font" value={s.codeFont} placeholder="Any font on this Mac" save={(codeFont) => void save({ codeFont })} /> },
    { p: 'look', id: 'motion', h: 'Easier to use', t: 'Motion', w: 'animation reduce accessibility', back: base('motion'), c: <Pick label="Motion" value={s.motion} options={[['system', 'Same as Mac'], ['reduce', 'Less'], ['full', 'Full']]} save={(motion) => void save({ motion })} /> },
    { p: 'look', id: 'contrast', t: 'Contrast', w: 'accessibility readable', back: base('contrast'), c: <Pick label="Contrast" value={s.contrast} options={[['system', 'Same as Mac'], ['more', 'More'], ['normal', 'Normal']]} save={(contrast) => void save({ contrast })} /> },
    { p: 'look', id: 'popups', t: 'Messages stay until I close them', w: 'popup toast dismiss', back: base('popups'), c: <Toggle label="Messages stay until I close them" on={s.popups === 'keep'} onChange={(on) => void save({ popups: on ? 'keep' : 'auto' })} /> },
    { p: 'look', id: 'scroll', t: 'Jump to the end when I send', w: 'scroll bottom', back: base('scrollOnSend'), c: <Toggle label="Jump to the end when I send" on={s.scrollOnSend} onChange={(scrollOnSend) => void save({ scrollOnSend })} /> }
  )

  /* This Mac */
  add({ p: 'mac', id: 'awake', t: 'Keep it awake while Thunder works', d: 'The screen can still turn off. Closing the lid still sleeps it.', w: 'sleep night lid battery awake', back: base('keepAwake'), c: <Pick label="Keep it awake while Thunder works" value={s.keepAwake} options={[['never', 'Never'], ['power', 'When plugged in'], ['always', 'Always']]} save={(keepAwake) => void save({ keepAwake })} /> })
  add({ p: 'mac', id: 'bar', t: 'Thunder in the menu bar', d: 'The bolt empties as your plan is used. Press it for limits, running work and questions.', w: 'tray status icon top limits percent', back: base('menuBar'), c: <Pick label="Thunder in the menu bar" value={s.menuBar} options={[['off', 'Off'], ['icon', 'Icon'], ['number', 'Icon and % left']]} save={(menuBar) => void save({ menuBar })} /> })
  if (dia) add({ p: 'mac', id: 'login', t: 'Open Thunder at login', w: 'start startup launch', back: diaBase('login'), c: <Toggle label="Open Thunder at login" on={dia.login} onChange={(v) => void saveDia({ login: v })} /> })
  add(
    { p: 'mac', id: 'done', h: 'Tell me when', t: 'Work is finished', w: 'notification alert done task', back: base('notifyDone'), c: <Toggle label="Work is finished" on={s.notifyDone} onChange={(notifyDone) => void save({ notifyDone })} /> },
    { p: 'mac', id: 'needs', t: 'Something needs my answer', w: 'notification alert approval', back: base('notifyApproval'), c: <Toggle label="Something needs my answer" on={s.notifyApproval} onChange={(notifyApproval) => void save({ notifyApproval })} /> },
    { p: 'mac', id: 'typing', h: 'Keyboard', t: 'Start typing anywhere to write', w: 'shortcut key single', back: base('singleKey'), c: <Toggle label="Start typing anywhere to write" on={s.singleKey} onChange={(singleKey) => void save({ singleKey })} /> },
    { p: 'mac', id: 'window', t: 'Send the window in front to a chat', d: 'Press ⌃⌥W in any app. A picture goes into your message, and you send it.', w: 'shortcut screenshot capture global', back: base('windowKey'), c: <Toggle label="Send the window in front to a chat" on={s.windowKey} onChange={(windowKey) => void save({ windowKey })} /> },
    { p: 'mac', id: 'shortcuts', t: 'Shortcuts', w: 'keyboard hotkeys keybindings', full: true, c: <div className="st-keys">{SHORTCUTS.map(([k, name]) => <span key={k}><kbd>{k}</kbd>{name}</span>)}</div> }
  )
  add({ p: 'mac', id: 'version', h: 'New versions', t: 'Tell me about new versions', d: d.fresh ?? 'Looks on GitHub twice a day. It never installs anything by itself.', w: 'update upgrade release download', back: base('versionCheck'),
    c: <><button type="button" className="btn" onClick={() => { d.setFresh('Looking…'); void api.call('lookForVersion').then((r) => d.setFresh(r ? `Thunder ${r.version} is out.` : 'You have the newest version.')).catch((e: Error) => d.setFresh(e.message)) }}>Check now</button><Toggle label="Tell me about new versions" on={s.versionCheck} onChange={(versionCheck) => void save({ versionCheck }).then(() => api.call('newVersion')).then((newVersion) => set({ newVersion }))} /></> })
  const b = d.backup, every = s.backupEvery
  const chooseFolder = async (next?: Settings['backupEvery']) => {
    const picked = await safe(api.call('backupFolder'))
    if (picked && next) await save({ backupEvery: next })
    if (picked) void api.call('backupNow').catch(() => undefined)
  }
  add({ p: 'mac', id: 'backup-auto', h: 'Backup', t: 'Back up by itself', w: 'copy save automatic daily weekly icloud lost new mac', back: every !== 'off' ? () => void save({ backupEvery: 'off' }) : undefined,
    d: b?.error && every !== 'off' ? `The last one did not work. ${b.error}` : every === 'off' ? 'Choose a folder that is kept off this Mac, such as iCloud Drive or another disk.'
      : `${b?.last ? `Last one ${backupDay(b.last.at)}. ` : ''}Keeps the last five in ${(s.backupFolder ?? '').replace(/^\/Users\/[^/]+/, '~')}.`,
    c: <>{every !== 'off' && <button type="button" className="btn" onClick={() => void chooseFolder()}>Change folder</button>}<Pick label="Back up by itself" value={every} options={[['off', 'Off'], ['day', 'Every day'], ['week', 'Every week']]}
      save={(v) => { if (v !== 'off' && !s.backupFolder) void chooseFolder(v); else void save({ backupEvery: v }).then(() => { if (v !== 'off') void api.call('backupNow').catch(() => undefined) }) }} /></> })
  add({ p: 'mac', id: 'backup-now', t: 'Save a backup', d: 'Your chats, projects, memory, settings and uploaded files. Sign-ins and saved keys stay out. Anyone who opens the file can read your chats.', w: 'export copy move new mac',
    c: <button type="button" className="btn" disabled={d.saving} onClick={() => { d.setSaving(true); void safe(api.call('backupSave')).then((r) => { if (r) toast(`Saved ${counted(r)}.`) }).finally(() => d.setSaving(false)) }}>{d.saving ? 'Saving…' : 'Save'}</button> })
  const f = ask === 'restore' ? d.found : null
  add({ p: 'mac', id: 'restore', t: f ? `Restore the backup from ${backupDay(f.at)}?` : 'Restore a backup', w: 'import bring back move new mac recover',
    d: f ? `It has ${counted(f)}. They replace what is in Thunder now, and Thunder restarts. What you have now is kept, so you can go back.${f.sameMac ? '' : ' It comes from another Mac, so scheduled work starts switched off.'}` : 'Brings back everything in it. You sign in to Claude, ChatGPT and your apps again on a new Mac.',
    c: sure('restore', 'Restore', () => void safe(api.call('backupRestore', false)), <button type="button" className="btn" onClick={() => void safe(api.call('backupOpen')).then((r) => { if (r) { d.setFound(r); setAsk('restore') } })}>Choose a backup</button>) })
  if (b?.undo) add({ p: 'mac', id: 'restore-undo', t: ask === 'undo' ? 'Go back to how it was?' : 'Go back to before the restore', d: ask === 'undo' ? 'Thunder restarts. What you have now is kept, so you can swap again.' : 'What was in Thunder before is still on this Mac.', w: 'undo',
    c: sure('undo', 'Go back', () => void safe(api.call('backupRestore', true)), <button type="button" className="btn" onClick={() => setAsk('undo')}>Go back</button>) })
  for (const p of b?.missing ?? []) add({ p: 'mac', id: `folder-${p.id}`, t: `Find the folder for ${p.name}`, d: `It is not at ${p.path.replace(/^\/Users\/[^/]+/, '~')}.`, w: 'missing project folder',
    c: <button type="button" className="btn" onClick={() => void safe(api.call('moveProject', p.id)).then((r) => { if (r) { addFoundProject(r); d.loadBackup() } })}>Choose folder</button> })
  for (const [e, k] of [['claude', 'claudePathOverride'], ['codex', 'codexPathOverride']] as const) {
    const st = d.engines.find((x) => x.engine === e)
    add({ p: 'mac', id: `program-${e}`, h: e === 'claude' ? 'Under the hood' : undefined, t: `${engineName(e)} program`, d: st?.cliPath ? `${st.cliPath.replace(/^\/Users\/[^/]+/, '~')}, ${st.cliVersion ?? 'version unknown'}` : 'Not found on this Mac.', w: 'path cli binary install', back: base(k),
      c: <Text label={`${engineName(e)} program`} value={s[k] ?? ''} placeholder="Found by itself" save={(v) => void save({ [k]: v || null })} /> })
  }
  add({ p: 'mac', id: 'delete', t: ask === 'delete' ? 'Delete every chat, plan, memory and setting?' : 'Delete all Thunder data', d: ask === 'delete' ? 'Files you uploaded into Thunder projects go too. This can’t be undone. Your own files stay.' : 'Your own files stay.', w: 'reset erase remove data',
    c: sure('delete', 'Delete', () => void safe(api.call('deleteAllLocalData')).then(() => window.location.reload()), <button type="button" className="btn dn" onClick={() => setAsk('delete')}>Delete</button>) })
  return out
}

export async function setJob(d: SettingsData, id: JobId, model: string | null) {
  const next = await safe(api.call('setJobModel', id, model))
  if (next) d.setJobs(next)
  d.loadRules()
}

const SKIP = /^(the|my|me|i|a|an|to|it|is|make|stop|turn|on|off|of|for|don|t|do|with|when|how|change|set|settings?)$/
const split = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
// People ask in their own words, so the rows that match the most of them win.
export function findRows(rows: Entry[], query: string, page: (p: Page) => string): Entry[] {
  const words = split(query).filter((w) => !SKIP.test(w))
  if (!words.length) return []
  const scored = rows.map((r) => { const terms = split(`${r.t} ${page(r.p)} ${r.w ?? ''}`); return [r, words.filter((w) => terms.some((t) => t.startsWith(w))).length] as const })
  const best = Math.max(0, ...scored.map(([, n]) => n))
  return best ? scored.filter(([, n]) => n === best).map(([r]) => r).slice(0, 8) : []
}

export const tanks = (d: SettingsData) => (['claude', 'codex'] as const).map((e) => tankOf(d.engines.find((x) => x.engine === e), e, d.pace))
