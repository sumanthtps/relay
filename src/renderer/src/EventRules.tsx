import { useState } from 'react'
import type { EventRule } from '../../shared/types'
import { Dropdown } from './Dropdown'
import { I } from './icons'
import { repoName } from '../../shared/repoName'
import { useOpener } from './useOpener'
import { api, openProject, openSession, safe, toast, useStore, useKept } from './store'

type Draft = Pick<EventRule, 'repo' | 'on' | 'label' | 'projectId' | 'prompt' | 'anyone' | 'perDay'> & { id?: string }
const WHEN = [{ value: 'opened', label: 'An issue is opened' }, { value: 'labeled', label: 'An issue gets a label' }, { value: 'assigned', label: 'An issue is given to me' }]
const says = (r: EventRule) => r.on === 'opened' ? 'When an issue is opened' : r.on === 'assigned' ? 'When an issue is given to you' : `When an issue gets the label ${r.label}`
const when = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })

export function EventRules() {
  const rules = useStore((s) => s.eventRules), projects = useStore((s) => s.projects)
  const [draft, setDraft] = useKept<Draft | null>('event-rule', null)
  const { first, opened, back } = useOpener()
  const [busy, setBusy] = useState(false)
  const wrong = !!draft?.repo.trim() && !repoName(draft.repo)
  const choose = (projectId: string) => {
    setDraft((d) => d && { ...d, projectId })
    if (projectId) void api.call('projectRepo', projectId).then((repo) => setDraft((d) => d && d.projectId === projectId && !d.repo ? { ...d, repo } : d)).catch(() => {})
  }
  const fresh = () => {
    const projectId = projects.length === 1 ? projects[0]!.id : ''
    setDraft({ repo: '', on: 'opened', label: '', projectId, prompt: '', anyone: false, perDay: 3 })
    if (projectId) choose(projectId)
  }
  const save = async () => { setBusy(true); const r = await safe(api.call('saveEventRule', draft!)); setBusy(false); if (r) { setDraft(null); back(); if (!r.enabled) toast('Saved. Switch it on when you are ready.') } }
  return (
    <section className="event-rules" aria-label="From GitHub">
      <div className="taxila-tools">
        <span>Start work when something happens on GitHub. Thunder looks every five minutes while it is open.</span>
        {projects.length ? <button type="button" className="btn" ref={first} onClick={(e) => { opened(e); fresh() }}><I n="plus" />New GitHub rule</button> : <button type="button" className="btn" title="A rule works in one of your projects" onClick={() => void openProject()}><I n="folder" />Open a project first</button>}
      </div>
      {draft && <form className="card event-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div>
          <Dropdown label="When" value={draft.on} onChange={(on) => setDraft({ ...draft, on: on as EventRule['on'] })} options={WHEN} />
          {draft.on === 'labeled' && <input className="inp" aria-label="Label" placeholder="Label" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />}
          <Dropdown label="Project" value={draft.projectId} onChange={choose} options={[...(draft.projectId ? [] : [{ value: '', label: 'Choose a project' }]), ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
          <input className="inp wide" aria-label="Repository" placeholder="owner/repository" aria-invalid={wrong} aria-describedby={wrong ? 'event-repo' : undefined} spellCheck={false} value={draft.repo} onChange={(e) => setDraft({ ...draft, repo: e.target.value })} />
        </div>
        <textarea className="inp" rows={3} aria-label="What should happen" placeholder="What should happen, e.g. Find the cause and fix it" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
        <div>
          <label>At most <input className="inp" type="number" min={1} max={20} aria-label="Most it may start in a day" value={draft.perDay} onChange={(e) => setDraft({ ...draft, perDay: Number(e.target.value) })} /> a day</label>
          <label><input type="checkbox" checked={draft.anyone} onChange={(e) => setDraft({ ...draft, anyone: e.target.checked })} />Also for issues written by people who cannot change the code</label>
          <span className="grow" />
          <button type="button" className="btn gh" onClick={() => { setDraft(null); back() }}>Cancel</button>
          <button type="submit" className="btn pr" disabled={busy || !draft.prompt.trim() || !repoName(draft.repo) || !draft.projectId || (draft.on === 'labeled' && !draft.label.trim())}>{busy ? 'Checking' : 'Save'}</button>
        </div>
        {wrong && <p id="event-repo" role="status">Write the repository as owner/repository, like team/shop.</p>}
        {draft.anyone && <p>Anyone on GitHub can then start work here. It asks you before each risky step, and never runs in Full.</p>}
      </form>}
      {rules.map((r) => {
        const project = projects.find((p) => p.id === r.projectId)
        return <div key={r.id} className="event-rule">
          <div className="row">
            <I n="pr" s={18} style={{ color: r.enabled ? 'var(--ac)' : 'var(--tx3)' }} />
            <div className="event-what"><span>{r.prompt}</span><small>{says(r)} in {r.repo} · {project ? project.name : 'Its project was removed'} · at most {r.perDay} a day{r.anyone ? ' · from anyone' : ''}{r.enabled && r.lookedAt ? ` · looked ${when(r.lookedAt)}` : ''}</small>{r.error && <small role="alert">{r.error}</small>}</div>
            <button type="button" className="ib" title="Edit rule" aria-label="Edit rule" onClick={(e) => { opened(e); setDraft({ id: r.id, repo: r.repo, on: r.on, label: r.label, projectId: project ? r.projectId : '', prompt: r.prompt, anyone: r.anyone, perDay: r.perDay }) }}><I n="edit" /></button>
            <label className="sw" aria-label={`Use this rule for ${r.repo}`}><input type="checkbox" checked={r.enabled} onChange={(e) => void safe(api.call('saveEventRule', { ...r, enabled: e.target.checked }))} /><span className="tr"><span className="kn" /></span></label>
            <button type="button" className="ib" title="Delete rule" aria-label="Delete rule" onClick={() => { if (confirm('Delete this rule? Work it started stays.')) void safe(api.call('deleteEventRule', r.id)) }}><I n="trash" s={16} /></button>
          </div>
          {r.started.length > 0 && <ul aria-label="Started by this rule">{r.started.slice(-5).reverse().map((s) => <li key={`${s.at}:${s.number}`}>
            <span>#{s.number} {s.title}<small>{s.why || `Started ${when(s.at)}`}</small></span>
            {s.sessionId ? <button type="button" className="btn sm" onClick={() => void openSession(s.sessionId!)}>Open</button>
              : <button type="button" className="btn sm" onClick={() => void safe(api.call('startEventNow', r.id, s.number)).then((id) => { if (id) void openSession(id) })}>Start it</button>}
          </li>)}</ul>}
        </div>
      })}
    </section>
  )
}
