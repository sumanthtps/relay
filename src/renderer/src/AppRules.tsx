import { useState } from 'react'
import { channelName, plainWord, ruleSays, type AppRule } from '../../shared/appRules'
import { SLACK_ADD } from '../../shared/slack'
import { Dropdown } from './Dropdown'
import { ConnectorIcon, I } from './icons'
import { api, openSession, safe, toast, useKept, useStore } from './store'
import { openLink } from './day/text'
import { useOpener } from './useOpener'

type Draft = Pick<AppRule, 'on' | 'channel' | 'word' | 'anyone' | 'projectId' | 'prompt' | 'perDay'> & { id?: string }
const WHEN = [{ value: 'said', label: 'A word is written in Slack' }, { value: 'assigned', label: 'A Linear issue is given to me' }, { value: 'labeled', label: 'A Linear issue gets a label' }]
const when = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })

export function AppRules() {
  const rules = useStore((s) => s.appRules), projects = useStore((s) => s.projects)
  const [draft, setDraft] = useKept<Draft | null>('app-rule', null)
  const [busy, setBusy] = useState(false)
  const { first, opened, back } = useOpener()
  const slack = draft?.on === 'said'
  const ok = !!draft && !!draft.prompt.trim() && !!draft.projectId && (slack ? !!channelName(draft.channel) && !!plainWord(draft.word) : draft.on === 'assigned' || !!draft.word.trim())
  const save = async () => {
    setBusy(true)
    const r = await safe(api.call('saveAppRule', { ...draft!, app: slack ? 'slack' : 'linear' }))
    setBusy(false)
    if (r) { setDraft(null); back(); if (!r.enabled) toast('Saved. Switch it on when you are ready.') }
  }
  return <section className="event-rules" aria-label="From Slack and Linear">
    <div className="shelf-tools">
      <span>Start work from Slack or Linear. Thunder looks every five minutes while it is open, without using a model.</span>
      {projects.length > 0 && <button type="button" className="btn" ref={first} onClick={(e) => { opened(e); setDraft({ on: 'said', channel: '', word: 'thunder', anyone: false, projectId: projects.length === 1 ? projects[0]!.id : '', prompt: '', perDay: 3 }) }}><I n="plus" />New app rule</button>}
    </div>
    {draft && <form className="card event-form" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) void save() }}>
      <div>
        <Dropdown label="When" value={draft.on} onChange={(on) => setDraft({ ...draft, on: on as AppRule['on'], word: on === 'said' ? 'thunder' : '' })} options={WHEN} />
        {slack && <input className="inp short" aria-label="Channel" placeholder="#channel" spellCheck={false} value={draft.channel} onChange={(e) => setDraft({ ...draft, channel: e.target.value })} />}
        {draft.on !== 'assigned' && <input className="inp short" aria-label={slack ? 'Word' : 'Linear label'} placeholder={slack ? 'One word' : 'Label'} value={draft.word} onChange={(e) => setDraft({ ...draft, word: e.target.value })} />}
        <Dropdown label="Project" value={draft.projectId} onChange={(projectId) => setDraft({ ...draft, projectId })} options={[...(draft.projectId ? [] : [{ value: '', label: 'Choose a project' }]), ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
      </div>
      <textarea className="inp" rows={3} aria-label="What the work is" placeholder="What should happen, e.g. Find the cause and fix it" value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} />
      <div>
        <label>At most <input className="inp" type="number" min={1} max={20} aria-label="Most this rule may start in a day" value={draft.perDay} onChange={(e) => setDraft({ ...draft, perDay: Number(e.target.value) })} /> a day</label>
        {slack && <label><input type="checkbox" checked={draft.anyone} onChange={(e) => setDraft({ ...draft, anyone: e.target.checked })} />Also when someone else writes it</label>}
        <span className="grow" />
        <button type="button" className="btn gh" onClick={() => { setDraft(null); back() }}>Cancel</button>
        <button type="submit" className="btn pr" disabled={busy || !ok}>Save</button>
      </div>
      {slack && <p>{draft.anyone ? 'Anyone in that channel can then start work here. ' : 'Write the word in a thread, and the whole thread goes along. '}It asks you before each risky step, and never runs in Full.</p>}
    </form>}
    {rules.map((r) => {
      const project = projects.find((p) => p.id === r.projectId)
      return <div key={r.id} className="event-rule">
        <div className="row">
          <ConnectorIcon name={r.app} size={20} />
          <div className="event-what"><span>{r.prompt}</span><small>{ruleSays(r)} · {project ? project.name : 'Its project was removed'} · at most {r.perDay} a day{r.enabled && r.lookedAt ? ` · looked ${when(r.lookedAt)}` : ''}</small>{r.error && <small role="alert">{r.error}</small>}</div>
          {r.error?.startsWith('Slack isn’t in your ChatGPT') && <button type="button" className="btn sm" onClick={() => openLink(SLACK_ADD)}>Add Slack</button>}
          <button type="button" className="ib" title="Edit rule" aria-label="Edit app rule" onClick={(e) => { opened(e); setDraft({ id: r.id, on: r.on, channel: r.channel, word: r.word, anyone: r.anyone, projectId: project ? r.projectId : '', prompt: r.prompt, perDay: r.perDay }) }}><I n="edit" /></button>
          <label className="sw" aria-label={`Use this rule: ${ruleSays(r)}`}><input type="checkbox" checked={r.enabled} onChange={(e) => void safe(api.call('saveAppRule', { ...r, enabled: e.target.checked }))} /><span className="tr"><span className="kn" /></span></label>
          <button type="button" className="ib" title="Delete rule" aria-label="Delete app rule" onClick={() => { if (confirm('Delete this rule? Work it started stays.')) void safe(api.call('deleteAppRule', r.id)) }}><I n="trash" s={16} /></button>
        </div>
        {r.started.length > 0 && <ul aria-label="Started by this rule">{r.started.slice(-5).reverse().map((s) => <li key={`${s.at}:${s.key}`}>
          <span>{r.app === 'linear' ? `${s.key} ` : ''}{s.title}<small>{s.why || `Started ${when(s.at)}`}</small></span>
          {s.sessionId ? <button type="button" className="btn sm" onClick={() => void openSession(s.sessionId!)}>Open</button>
            : <button type="button" className="btn sm" onClick={() => void safe(api.call('startAppRuleNow', r.id, s.key)).then((id) => { if (id) void openSession(id) })}>Start it</button>}
        </li>)}</ul>}
      </div>
    })}
  </section>
}
