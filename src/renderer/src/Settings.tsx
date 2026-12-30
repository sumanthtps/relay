import { TrialDialog } from './Trial'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clock } from '../../shared/dia-day'
import { JOBS, type JobId } from '../../shared/jobModels'
import type { Settings } from '../../shared/types'
import { I } from './icons'
import { LocalDownloadMark, LocalModelsPage } from './LocalModels'
import { Modal } from './Modal'
import { ConnectorsBody } from './Connectors'
import { ImportDialog, MemoryDialog } from './settings/dialogs'
import { findRows, MODES, setJob, settingRows, tanks, useSettingsData, type Entry, type Page, type SettingsData } from './settings/rows'
import { DiaBar, Gate, Mini, Night, Paper, Tanks, Wires } from './settings/stages'
import { set, useStore } from './store'
import './settings/settings.css'

export * from './settings/kit'

const PAGES: ({ id: Page; name: string; icon: string } | null)[] = [
  { id: 'permissions', name: 'Permissions', icon: 'shield' },
  { id: 'dia', name: 'Dia', icon: 'sun' },
  { id: 'models', name: 'Models', icon: 'threads' },
  { id: 'plans', name: 'Plans', icon: 'clock' },
  { id: 'local', name: 'Local models', icon: 'cpu' },
  { id: 'conn', name: 'Connectors', icon: 'plug' },
  null,
  { id: 'you', name: 'You', icon: 'user' },
  { id: 'look', name: 'Appearance', icon: 'palette' },
  { id: 'mac', name: 'This Mac', icon: 'gear' }
]
const pageName = (p: Page) => PAGES.find((x) => x?.id === p)!.name

// Where links from the rest of the app land. The second part is a row to show.
const WHERE: Record<string, [Page, string?]> = {
  general: ['look'], appearance: ['look'], code: ['look', 'code-size'], profile: ['you'], account: ['you'], personal: ['you'],
  accounts: ['plans'], usage: ['plans'], orchestrator: ['models'], notifications: ['mac', 'done'], shortcuts: ['mac', 'shortcuts'],
  connectors: ['conn'], 'local-models': ['local'], 'dia-ai': ['dia', 'daily'], permissions: ['permissions'], dia: ['dia']
}

type Said = { title: string; sub?: string; button?: ReactNode }

function say(page: Page, d: SettingsData, job: JobId | null, letGo: () => void): Said {
  const { s, dia } = d
  switch (page) {
    case 'permissions': return {
      manual: { title: 'Asks before it changes anything', sub: 'Reading is free. Everything else waits for you.' },
      plan: { title: 'Only looks, never changes', sub: 'Good for questions about code you care about.' },
      full: { title: 'Doesn’t ask', sub: 'Deletes, payments, messages and pushes go ahead too, with no check for secrets. Only apps you set to ask still do.' }
    }[s.defaultPermMode as string] ?? { title: 'Works by itself, and asks before anything dangerous', sub: 'In a chat, no answer in 30 seconds counts as a yes. In a project, it waits.' }
    case 'dia': {
      const now = d.setup?.now, picked = d.catalog.find((m) => m.id === dia?.model)?.label
      if (now && !now.label) return { title: 'Dia is waiting', sub: now.why }
      if (now?.why) return { title: `Dia thinks with ${now.label} for now`, sub: now.why }
      return { title: `Dia thinks with ${picked ?? now?.label ?? '…'}`, sub: dia?.risk === false ? 'She doesn’t ask before risky steps.' : dia && !dia.enabled ? 'Your day is not being planned, so the times below wait.' : 'Drag her times. She stays silent in quiet hours.' }
    }
    case 'models': return job
      ? { title: `Which model for ${JOBS.find((j) => j.id === job)!.name.toLowerCase()}?`, sub: 'Pick one on the right.', button: d.jobs.find((j) => j.id === job)?.yours ? <button type="button" className="btn" onClick={letGo}>Let Thunder choose</button> : undefined }
      : { title: 'Each job goes to the model that suits it', sub: 'Press a job to choose its model yourself.' }
    case 'plans': return plansSay(d)
    case 'conn': return d.connected ? { title: d.connected.on === 1 ? '1 app connected' : `${d.connected.on} apps connected`, sub: 'The icons on the right show which tool connects it.' } : { title: 'Checking your apps…', sub: 'Asking Claude Code and Codex.' }
    case 'you': return { title: 'What every chat starts with', sub: 'The models read this before your first word.' }
    case 'look': return { title: 'It changes as you choose' }
    case 'mac': return s.keepAwake === 'never' ? { title: 'The Mac sleeps, and the work stops', sub: 'It carries on when you wake the Mac.' }
      : { title: 'The Mac stays awake until the work is done', sub: s.keepAwake === 'power' ? 'Only when it’s plugged in. Then it sleeps as usual.' : 'On battery too. Then it sleeps as usual.' }
    default: return { title: '' }
  }
}

export function plansSay(d: Pick<SettingsData, 's' | 'engines' | 'pace'>): Said {
  const names = ['Claude', 'Codex'], all = tanks(d as SettingsData)
  const signed = (['claude', 'codex'] as const).map((e) => !!d.engines.find((x) => x.engine === e)?.signedIn)
  if (!signed[0] && !signed[1]) return { title: 'Sign in to a plan to start', sub: 'Use the ones you already pay for.' }
  const used = all.map((t) => !!t.back), ends = all.map((t) => t.pace?.out ?? null), low = all.map((t) => t.left !== null && t.left * 100 <= 100 - d.s.nearLimitPercent)
  const credit = (i: number) => d.engines.find((x) => x.engine === (i ? 'codex' : 'claude'))?.credits?.spendable
  const spare = 'Thunder asks before it uses any credits.'
  if (used.every((u, i) => u || !signed[i])) {
    const which = used[0] && used[1] ? 'Both plans are' : `Your ${names[used[0] ? 0 : 1]} plan is`
    return { title: `${which} used up`, sub: credit(0) || credit(1) ? spare : d.s.waitForReset ? 'Work waits until one resets, then carries on.' : 'New work stops until one resets.' }
  }
  if (used[0] || used[1]) { const i = used[0] ? 0 : 1; return { title: `${names[i]} is used up`, sub: d.s.failover ? `New work goes to ${names[1 - i]}.` : credit(i) ? spare : d.s.waitForReset ? 'Its work waits for the reset, then carries on.' : 'Its work stops until the reset.' } }
  if (low[0] !== low[1] && signed[0] && signed[1]) {
    const i = low[0] ? 0 : 1
    return { title: ends[i] ? `${names[i]} runs out at ${clock(ends[i]!)}` : `${names[i]} is running low`, sub: d.s.failover ? `So new work goes to ${names[1 - i]}.` : 'Work stays there until it runs out.' }
  }
  if (ends[0] && ends[1]) return { title: `Claude runs out at ${clock(ends[0])}, Codex at ${clock(ends[1])}`, sub: 'At this pace, both before they reset.' }
  if (ends[0] || ends[1]) {
    const i = ends[0] ? 0 : 1, early = all[i].reset ? Math.round((all[i].reset! - ends[i]!) / 60_000) : 0
    const gap = early >= 90 ? `${Math.round(early / 60)} hours` : `${early} minutes`
    return { title: `${names[i]} runs out at ${clock(ends[i]!)}`, sub: `At this pace${early ? `, ${gap} before it resets` : ''}.${signed[1 - i] && all[1 - i].pace?.known ? ` ${names[1 - i]} lasts.` : ''}` }
  }
  const known = all.map((t, i) => !signed[i] || !!t.pace?.known)
  if (known[0] && known[1]) return { title: signed[0] && signed[1] ? 'Both plans last until they reset' : `${names[signed[0] ? 0 : 1]} lasts until it resets`, sub: 'At the pace of the last hour.' }
  if (signed[0] && signed[1] && known[0] !== known[1]) {
    const i = known[0] ? 0 : 1
    return { title: `${names[i]} lasts until it resets`, sub: all[1 - i].left === null ? `${names[1 - i]} shows after its first reply.` : `Too early to tell for ${names[1 - i]}.` }
  }
  return { title: 'Too early to tell how long they last', sub: 'It shows after ten minutes of use.' }
}

function status(page: Page, d: SettingsData): { text: ReactNode; warm?: boolean } {
  switch (page) {
    case 'permissions': return { text: MODES[d.s.defaultPermMode] ?? 'Auto' }
    case 'dia': return { text: d.setup?.now.label || 'Waiting' }
    case 'models': return { text: d.catalog.find((m) => m.id === d.s.defaultModel)?.label ?? '' }
    case 'plans': {
      const all = tanks(d), ends = all.flatMap((t) => t.pace?.out && !t.back ? [t.pace.out] : [])
      if (!d.engines.some((e) => e.signedIn)) return { text: 'Signed out', warm: true }
      if (all.every((t) => t.back || t.note === 'Signed out')) return { text: 'Used up', warm: true }
      return ends.length ? { text: `Until ${clock(Math.min(...ends))}`, warm: true } : { text: 'Enough left' }
    }
    case 'local': return { text: <LocalStatus n={d.locals.length} /> }
    case 'conn': return { text: d.connected ? `${d.connected.on} on` : '' }
    case 'you': return { text: d.profile?.callName || d.profile?.name || '' }
    case 'look': return { text: { light: 'Light', dark: 'Dark', system: 'Same as Mac' }[d.s.theme] }
    case 'mac': return { text: d.s.keepAwake === 'never' ? 'Sleeps' : 'Stays awake' }
  }
}
const LocalStatus = ({ n }: { n: number }) => <><LocalDownloadMark />{n ? `${n} here` : ''}</>

export function SettingsModal() {
  const open = useStore((st) => st.settingsOpen)
  const s = useStore((st) => st.settings)
  return open && s ? <SettingsWindow saved={s} /> : null
}

function SettingsWindow({ saved }: { saved: Settings }) {
  const want = useStore((st) => st.settingsTab)
  const [page, setPage] = useState<Page>('permissions')
  const [q, setQ] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [job, setJobOpen] = useState<JobId | null>(null)
  const [hit, setHit] = useState<string | null>(null)
  const main = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null)
  const d = useSettingsData(saved)
  const { setAsk, setConnected } = d
  const go = useCallback((p: Page, row: string | null = null) => {
    setPage(p); setQ(''); setChangedOnly(false); setJobOpen(null); setAsk(null); setHit(row)
    if (main.current) main.current.scrollTop = 0
  }, [setAsk])
  useEffect(() => {
    if (!want) return
    const [p, row] = WHERE[want] ?? ['permissions']
    go(p, row)
    set({ settingsTab: null })
  }, [want, go])
  const ready = !!d.dia
  useEffect(() => {
    if (!hit) return
    const id = requestAnimationFrame(() => main.current?.querySelector(`[data-row="${CSS.escape(hit)}"]`)?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(id)
  }, [hit, page, ready])

  const rows = settingRows(d, go)
  const changed = rows.filter((r) => r.back)
  const query = q.trim()
  const list = query ? findRows(rows, query, pageName) : changedOnly ? changed : null
  const close = () => set({ settingsOpen: false })
  const onCount = useCallback((on: number) => setConnected((c) => (c ? { ...c, on } : c)), [setConnected])
  const lines = useMemo(() => {
    const p = d.profile, name = p?.callName || p?.name
    return [name && `Call the user ${name}.`, p?.work && `Their work: ${p.work}.`, d.s.globalInstructions.trim(), ...d.memories.slice(0, 6).map((m) => m.text)].filter(Boolean) as string[]
  }, [d.profile, d.s.globalInstructions, d.memories])

  const said: Said = query ? (list!.length ? { title: 'Change it right here', sub: 'You don’t need to open the page.' } : { title: 'Nothing found', sub: 'Try other words, such as “sleep” or “bigger”.' })
    : changedOnly ? (changed.length ? { title: 'What you’ve changed', sub: 'Put any of them back.' } : { title: 'Everything is as it came' }) : say(page, d, job, () => { if (job) void setJob(d, job, null).then(() => setJobOpen(null)) })
  const stage = list ? null : {
    permissions: () => <Gate mode={d.s.defaultPermMode} />,
    dia: () => d.dia && <DiaBar times={d.dia} on={d.dia.enabled} digest={d.dia.ai} live={(k, v) => d.liveDia({ [k]: v })} done={(k) => d.doneDia(k)} />,
    models: () => d.jobs.length > 0 && <Wires jobs={d.jobs} catalog={d.catalog} job={job} pick={setJobOpen} choose={(m) => { if (job) void setJob(d, job, m).then(() => setJobOpen(null)) }} />,
    plans: () => <Tanks tanks={tanks(d)} s={d.s} live={(nearLimitPercent) => d.live({ nearLimitPercent })} done={() => d.done('nearLimitPercent')} />,
    you: () => <Paper lines={lines} />,
    look: () => <Mini s={d.s} />,
    mac: () => <Night awake={d.s.keepAwake} />,
    local: null, conn: null
  }[page]
  const region = query ? 'Settings results' : changedOnly ? 'Changed settings' : pageName(page)
  const show = (r: Entry, where = false) => <div key={r.id} data-row={r.id} className={`st-row${r.full ? ' full' : ''}${hit === r.id ? ' hit' : ''}`} role="group" aria-label={r.t}>
    {r.icon}<div className="t">{r.t}{(where || r.d) && <small>{where ? pageName(r.p) : r.d}</small>}</div>
    <div className="c">{r.c}{changedOnly && !query && <button type="button" className="btn gh" aria-label={`Put back: ${r.t}`} onClick={r.back}>Put back</button>}</div>
  </div>

  return (
    <Modal label="Settings" close={close}>
      <div className="st settings-dlg rise">
        <div className="st-side">
          <div className="st-find">
            <I n="search" s={16} />
            <input ref={search} placeholder="Search" value={q} aria-label="Search settings" autoComplete="off" spellCheck={false} onChange={(e) => { setQ(e.target.value); setChangedOnly(false); setAsk(null) }}
              onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ('') } }} />
            {q && <button type="button" className="ib" aria-label="Clear settings search" onClick={() => { setQ(''); search.current?.focus() }}><I n="x" s={14} /></button>}
          </div>
          <nav className="st-nav settings-nav" aria-label="Settings pages">
            {PAGES.map((p, i) => {
              if (!p) return <hr key={i} />
              const st = status(p.id, d)
              return <div key={p.id}><button type="button" aria-describedby={`st-now-${p.id}`} aria-current={!list && page === p.id ? 'page' : undefined} onClick={() => go(p.id)}><I n={p.icon} s={17} />{p.name}</button><small id={`st-now-${p.id}`} className={st.warm ? 'warm' : ''}>{st.text}</small></div>
            })}
          </nav>
          {changed.length > 0 && <button type="button" className="st-changed" aria-pressed={changedOnly} onClick={() => { setChangedOnly(true); setQ(''); if (main.current) main.current.scrollTop = 0 }}>{changed.length} changed by you</button>}
        </div>
        <button type="button" className="ib st-close" aria-label="Close settings" title="Close (Esc)" onClick={close}><I n="close" s={18} /></button>
        <div className="st-main settings-body scroll" ref={main} tabIndex={0} role="region" aria-label={region} key={list ? 'list' : page}>
          {!list && page === 'local' ? <LocalModelsPage /> : !list && page === 'conn' ? <ConnectorsBody onCount={onCount} /> : <>
            <header className="st-head">
              <div className="st-say"><div role="status"><h2>{said.title}</h2>{said.sub && <p>{said.sub}</p>}</div>{said.button}</div>
              {stage && <div className="st-stage">{stage()}</div>}
            </header>
            {list ? list.map((r) => show(r, true))
                : rows.filter((r) => r.p === page && !r.off).map((r) => <div key={r.id} style={{ display: 'contents' }}>{r.h && <h3 className="st-h">{r.h}</h3>}{show(r)}</div>)}
          </>}
        </div>
      </div>
      {d.dialog === 'memory' && <MemoryDialog onClose={() => d.setDialog(null)} />}
      {d.dialog === 'trial' && <TrialDialog onClose={() => d.setDialog(null)} />}
      {d.dialog === 'import' && <ImportDialog onClose={() => d.setDialog(null)} />}
    </Modal>
  )
}
