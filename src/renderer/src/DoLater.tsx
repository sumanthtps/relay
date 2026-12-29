import { useEffect, useState } from 'react'
import { KEEPS, type LaterJob, type Spare } from '../../shared/later'
import { Dropdown } from './Dropdown'
import { I, ProviderLogo } from './icons'
import { modelOptions } from './Settings'
import { api, openSession, readLater, safe, useKept, useStore } from './store'

const clock = (at: number) => new Date(at).toLocaleString([], { ...(at - Date.now() > 20 * 3600e3 ? { weekday: 'short' } : {}), hour: 'numeric', minute: '2-digit' })
const says = (s: Spare) => s.why === 'ready' ? `free to use until ${clock(s.resetsAt!)}` : s.why === 'soon' ? s.from ? `may run from ${clock(s.from)}` : 'about to reset'
  : s.why === 'low' ? `too little left before ${clock(s.resetsAt!)}` : s.why === 'weekly' ? 'saving the week’s limit' : s.why === 'out' ? 'not available now' : 'known after its next answer here'

function Job({ job, project }: { job: LaterJob; project?: string }) {
  const icon = { waiting: 'clock', running: 'clock', done: 'check', failed: 'warn' } as const
  const catalog = useStore((s) => s.catalog)
  return <li className={`card task later-${job.state}`}>
    <I n={icon[job.state]} s={18} />
    <div className="task-what">
      <span>{job.title}</span>
      <small>{[project, job.model ? catalog.find((m) => m.id === job.model)?.label ?? job.model : 'Either plan', job.state === 'running' ? job.says ?? 'Running' : job.says].filter(Boolean).join(' · ')}</small>
    </div>
    {job.sessionId && <button type="button" className="ib" title="Open its chat" aria-label={`Open the chat of ${job.title}`} onClick={() => void openSession(job.sessionId!)}><I n="chat" s={16} /></button>}
    {(job.state === 'waiting' || job.state === 'failed') && <button type="button" className="ib" title={job.state === 'failed' ? 'Try again now' : 'Run now'} aria-label={`Run ${job.title} now`} onClick={() => void safe(api.call('runLater', job.id))}><I n="play" s={16} /></button>}
    {job.state !== 'running' && <button type="button" className="ib" title="Remove from the list" aria-label={`Remove ${job.title}`} onClick={() => void safe(api.call('deleteLater', job.id))}><I n="x" s={16} /></button>}
  </li>
}

// Small jobs that run on what a plan has left just before it resets.
export function DoLater() {
  const later = useStore((s) => s.doLater), engines = useStore((s) => s.engines), projects = useStore((s) => s.projects), catalog = useStore((s) => s.catalog)
  const [draft, setDraft] = useKept('later', { prompt: '', projectId: '', model: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    readLater()
    const t = setInterval(readLater, 30_000)
    return () => clearInterval(t)
  }, [engines])
  if (!later) return null
  const { jobs, prefs, spare } = later
  const add = async () => {
    if (busy || !draft.prompt.trim()) return
    setBusy(true)
    const made = await safe(api.call('saveLater', { prompt: draft.prompt, projectId: draft.projectId || null, model: draft.model || null }))
    setBusy(false)
    if (made) setDraft({ ...draft, prompt: '' })
  }
  const order = { running: 0, waiting: 1, failed: 2, done: 3 }
  return <section className="event-rules later" aria-label="Do later">
    <div className="shelf-tools">
      <span><b>Do later</b>Small jobs that run on what a plan has left, in the last hour before it resets.</span>
      <Dropdown label="Always leave" value={prefs.keep} onChange={(keep) => void safe(api.call('setLater', { keep }))} options={KEEPS.map((k) => ({ value: k as number, label: `Leave ${k}%` }))} />
      <label className="sw" aria-label="Run these jobs by themselves"><input type="checkbox" checked={prefs.on} onChange={(e) => void safe(api.call('setLater', { on: e.target.checked }))} /><span className="tr"><span className="kn" /></span></label>
    </div>
    <ul className="spare" aria-label="What each plan has left">{spare.filter((s) => engines.find((e) => e.engine === s.engine)?.signedIn).map((s) => <li key={s.engine} className={prefs.on && s.ready ? 'ready' : ''}>
      <ProviderLogo engine={s.engine} size={16} />
      {s.left !== null && <><i aria-hidden="true"><i style={{ width: `${s.left}%` }} /></i><b>{s.left}% left</b></>}
      <span>{prefs.on ? says(s) : 'switched off'}</span>
    </li>)}</ul>
    <form className="later-add" onSubmit={(e) => { e.preventDefault(); void add() }}>
      <input className="inp" aria-label="A job for later" placeholder="A small job, e.g. Add tests for the date parser" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
      <Dropdown label="Project for this job" value={draft.projectId} onChange={(projectId) => setDraft({ ...draft, projectId })} options={[{ value: '', label: 'No project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
      <Dropdown label="Plan for this job" value={draft.model} onChange={(model) => setDraft({ ...draft, model })} options={[{ value: '', label: 'Either plan' }, ...modelOptions(catalog)]} />
      <button type="submit" className="btn" disabled={busy || !draft.prompt.trim()}><I n="plus" />Add</button>
    </form>
    {jobs.length > 0 && <ul className="later-jobs" aria-label="Jobs for later">{[...jobs].sort((a, b) => order[a.state] - order[b.state] || a.at - b.at).map((j) => <Job key={j.id} job={j} project={projects.find((p) => p.id === j.projectId)?.name} />)}</ul>}
  </section>
}
