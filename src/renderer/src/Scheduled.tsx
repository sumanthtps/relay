import { useEffect, useState } from 'react'
import { DAYS, repeats, runsBetween } from '../../shared/schedule'
import type { Effort, OrchestratorMode, ScheduledTask } from '../../shared/types'
import { Dropdown } from './Dropdown'
import { I } from './icons'
import { EFFORT_OPTIONS, modelOptions } from './Settings'
import { api, openSession, safe, useKept, useStore } from './store'
import { useOpener } from './useOpener'
import { TimeField } from './When'

const DAY = 86400e3
const STARTERS = [
  { title: 'Morning catch-up', icon: 'sun', every: 'weekdays', time: '09:00', prompt: 'Say what changed in this project since the last working day, what is still open, and what to do first. Keep it under ten lines.' },
  { title: 'Weekly review', icon: 'history', every: 'weekly', day: 5, time: '17:00', prompt: 'Sum up what was finished in this project this week, what is unfinished, and any risk worth knowing about next week.' },
  { title: 'Package updates', icon: 'shield', every: 'weekly', day: 1, time: '10:00', upkeep: 'packages', prompt: 'Update the packages in this project that are out of date or have a known security problem, the most serious first.' },
  { title: 'Broken checks', icon: 'wrench', every: 'weekdays', time: '08:00', upkeep: 'changes', prompt: 'Run this project’s tests, type check and lint. Find the cause of anything that fails and fix it.' },
  { title: 'Docs that fell behind', icon: 'doc', every: 'weekly', day: 4, time: '16:00', upkeep: 'changes', prompt: 'Compare the README and the other docs with what the code does now. Correct what is wrong or missing. Leave the rest as it is.' }
] as const
const RESULTS = [{ value: '', label: 'Answer in a chat' }, { value: 'changes', label: 'Prepare a change' }, { value: 'packages', label: 'Update packages' }]
const HOW = [{ value: 'hourly', label: 'Every hour' }, { value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'weekly', label: 'Every week' }]
const stamp = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const until = (ms: number) => ms < 60e3 ? 'in under a minute' : ms < 3600e3 ? `in ${Math.round(ms / 60e3)} min` : `in ${Math.round(ms / 3600e3)} h`

// The next 24 hours as one line, with a mark where each task starts.
function DayAhead({ tasks }: { tasks: ScheduledTask[] }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t) }, [])
  const runs = tasks.filter((t) => t.enabled).flatMap((t) => runsBetween(t, now, now + DAY).map((at) => ({ t, at }))).sort((a, b) => a.at - b.at)
  const next = runs[0]
  const hours = Array.from({ length: 8 }, (_, i) => { const d = new Date(now); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + (i + 1) * 3); return d.getTime() })
  const x = (at: number) => `${(at - now) / DAY * 100}%`
  return <div className="ahead">
    <p>{next ? <><b>{next.t.title}</b> starts {until(next.at - now)}</> : 'Nothing starts in the next 24 hours'}</p>
    <div className="ahead-line" aria-hidden="true">
      {hours.filter((at) => at < now + DAY).map((at) => <small key={at} style={{ left: x(at) }}>{new Date(at).toLocaleTimeString([], { hour: 'numeric' })}</small>)}
      {runs.map(({ t, at }) => <i key={t.id + at} className={t.every === 'hourly' ? 'small' : ''} title={`${t.title}, ${stamp(at)}`} style={{ left: x(at) }} />)}
    </div>
  </div>
}

export function ScheduledTasks() {
  const schedules = useStore((s) => s.schedules)
  const projects = useStore((s) => s.projects)
  const catalog = useStore((s) => s.catalog)
  type Draft = { id?: string; title: string; prompt: string; projectId: string | null; model: string; effort: Effort; every: ScheduledTask['every']; day?: number; time: string; mode: OrchestratorMode; upkeep?: ScheduledTask['upkeep'] }
  const blank: Draft = { title: '', prompt: '', projectId: null, model: catalog.find((m) => m.tier === 'light')?.id ?? 'haiku', effort: 'low', every: 'daily', time: '09:00', mode: 'auto' }
  const [draft, setDraft] = useKept<Draft | null>('schedule', null)
  const { first, opened, back } = useOpener()
  const builder = catalog.find((m) => m.tier === 'mid' && m.isDefault)?.id ?? catalog.find((m) => m.tier === 'mid')?.id ?? blank.model
  const left = STARTERS.filter((s) => !schedules.some((t) => t.title === s.title))
  return (
    <>
      <div className="shelf-tools">
        <span>Scheduled tasks run while Thunder is open.</span>
        <button type="button" ref={first} className="btn" onClick={(e) => { opened(e); setDraft(blank) }}><I n="plus" />New task</button>
      </div>
      {schedules.length > 0 && <DayAhead tasks={schedules} />}
      {draft && (
        <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input className="inp" aria-label="Task name" placeholder="Name, e.g. Daily Slack digest" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea className="inp" style={{ height: 80, padding: 8 }} aria-label="Task instructions" placeholder="What should run, e.g. Summarise unread messages in #eng-updates" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Dropdown label="How often" value={draft.every} onChange={(every) => setDraft({ ...draft, every: every as Draft['every'], day: every === 'weekly' ? draft.day ?? 1 : draft.day })} options={HOW} />
            {draft.every === 'weekly' && <Dropdown label="Day" value={draft.day ?? 1} onChange={(day) => setDraft({ ...draft, day })} options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: d, label: DAYS[d]! }))} />}
            <span style={{ width: 110, display: 'inline-flex' }}><TimeField label="Time" value={draft.time} onChange={(time) => setDraft({ ...draft, time })} /></span>
            <Dropdown label="Project" value={draft.projectId ?? ''} onChange={(v) => setDraft({ ...draft, projectId: v || null })} options={[{ value: '', label: 'No project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
            <Dropdown label="Model" value={draft.model} onChange={(model) => setDraft({ ...draft, model })} options={modelOptions(catalog)} />
            <Dropdown label="Effort" value={draft.effort} onChange={(effort) => setDraft({ ...draft, effort })} options={EFFORT_OPTIONS} />
            <Dropdown label="Result" value={draft.upkeep ?? ''} onChange={(v) => setDraft({ ...draft, upkeep: (v || null) as Draft['upkeep'] })} options={RESULTS} />
            <div style={{ flexGrow: 1 }} />
            <button type="button" className="btn gh" onClick={() => { setDraft(null); back() }}>Cancel</button>
            <button type="button" className="btn pr" disabled={!draft.prompt.trim() || !draft.time || !!draft.upkeep && !draft.projectId} onClick={() => void safe(api.call('saveSchedule', { ...draft, title: draft.title || undefined })).then((r) => { if (r) { setDraft(null); back() } })}>Save</button>
          </div>
          {draft.upkeep && <p className="task-note">{draft.projectId ? 'Works in its own copy of the project and runs its checks. Nothing in your project changes until you merge.' : 'Choose a project for this task.'}</p>}
        </div>
      )}
      {schedules.map((t) => {
        const bad = t.lastOutcome === 'failed' || t.lastOutcome === 'skipped'
        return <div key={t.id} className={`card task${t.enabled ? '' : ' off'}`}>
          <I n="scheduled" s={18} color={t.enabled ? 'var(--ac)' : 'var(--tx3)'} />
          <div className="task-what">
            <span>{t.title}</span>
            <small>{[repeats(t), projects.find((p) => p.id === t.projectId)?.name, catalog.find((m) => m.id === t.model)?.label ?? t.model, t.nextRun && `next ${stamp(t.nextRun)}`].filter(Boolean).join(' · ')}</small>
            {t.lastRun && <small className={bad ? t.lastOutcome! : ''} title={t.lastError ?? undefined}><I n={bad ? 'warn' : t.lastOutcome === 'started' ? 'clock' : 'check'} s={12} />{t.lastOutcome === 'started' ? 'Running since' : bad ? `Last run ${t.lastOutcome},` : 'Last ran'} {stamp(t.lastRun)}</small>}
            {t.upkeep && t.result && <small className={/fail|not finish/.test(t.result) ? 'failed' : /^Ready|^Waiting/.test(t.result) ? 'ready' : ''}><I n="merge" s={12} />{t.result}</small>}
            {t.pausedReason && <small className="skipped"><I n="pause" s={12} />Paused: {t.pausedReason}</small>}
          </div>
          {t.sessionId && <button type="button" className="ib" title="Open its chat" aria-label="Open chat" onClick={() => void openSession(t.sessionId)}><I n="chat" s={16} /></button>}
          <button type="button" className="ib" title="Run now" aria-label="Run now" onClick={() => void safe(api.call('runSchedule', t.id))}><I n="play" s={16} /></button>
          <button type="button" className="ib" title="Edit task" aria-label="Edit task" onClick={(e) => { opened(e); setDraft(t) }}><I n="edit" /></button>
          <button type="button" className="ib" title="Delete" aria-label="Delete" onClick={() => { if (confirm(`Delete “${t.title}”?`)) void safe(api.call('deleteSchedule', t.id)) }}><I n="trash" s={16} /></button>
          <label className="sw" aria-label={`Enable ${t.title}`}><input type="checkbox" checked={t.enabled} onChange={(e) => void safe(api.call('saveSchedule', { ...t, enabled: e.target.checked }))} /><span className="tr"><span className="kn" /></span></label>
        </div>
      })}
      {!draft && left.length > 0 && <div className="starters" role="group" aria-label="Ideas to start from">
        <h2>Ideas</h2>
        {left.map(({ icon, ...s }) => <button key={s.title} type="button" className="card" title={s.prompt} onClick={(e) => { opened(e); setDraft({ ...blank, ...s, ...('upkeep' in s ? { model: builder, effort: 'medium' as const } : {}), projectId: projects.length === 1 ? projects[0]!.id : null }) }}><I n={icon} s={18} /><span>{s.title}<small>{repeats({ day: undefined, ...s })}{'upkeep' in s ? ' · ready to merge' : ''}</small></span><I n="plus" s={14} /></button>)}
      </div>}
    </>
  )
}
