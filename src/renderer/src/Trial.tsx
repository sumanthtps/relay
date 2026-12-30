import { useEffect, useState } from 'react'
import { costLine, trialSummary, verdict, type Better, type PastTask, type Trial, type TrialAnswer, type TrialCost, type TrialTask } from '../../shared/trial'
import { Dropdown } from './Dropdown'
import { I } from './icons'
import { Markdown } from './md'
import { Modal } from './Modal'
import { modelOptions } from './settings/kit'
import { api, modelInfo, safe, set, useStore } from './store'
import './trial.css'

const label = (id: string) => modelInfo(id)?.label ?? id
const nameOf = (t: Trial) => t.skill?.trim() ?? label(t.model)
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const SAYS: Record<Better, string> = { new: 'New is better', same: 'About the same', old: 'Earlier is better' }

export function TrialDialog({ onClose }: { onClose: () => void }) {
  const trials = useStore((s) => s.trials)
  const [fresh, setFresh] = useState(false)
  useEffect(() => void api.call('trials').then((list) => set({ trials: list })).catch(() => undefined), [])
  const latest = trials[0]
  const showing = latest && (!fresh || latest.state === 'running') ? latest : null
  return (
    <Modal close={onClose} label="Test on your past tasks">
      <div className="subdlg trial">
        <div className="subdlg-h"><span>Test on your past tasks</span><button type="button" className="ib" aria-label="Close" onClick={onClose}><I n="close" s={16} /></button></div>
        {showing ? <Result key={showing.id} t={showing} again={() => setFresh(true)} /> : <Setup started={(t) => { setFresh(false); set((s) => ({ trials: [t, ...s.trials.filter((x) => x.id !== t.id)] })) }} />}
      </div>
    </Modal>
  )
}

function Setup({ started }: { started: (t: Trial) => void }) {
  const catalog = useStore((s) => s.catalog)
  const [kind, setKind] = useState<'model' | 'skill'>('model')
  const [tasks, setTasks] = useState<PastTask[] | null>(null), [on, setOn] = useState<string[]>([])
  const [skills, setSkills] = useState<{ value: string; label: string }[]>([])
  const [model, setModel] = useState(''), [skill, setSkill] = useState('')
  const [cost, setCost] = useState<TrialCost | null>(null), [bad, setBad] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    void api.call('trialTasks').then((list) => { setTasks(list); setOn(list.slice(0, 3).map((t) => t.id)) }).catch(() => setTasks([]))
    void api.call('extensions', null, false).then((list) => setSkills([...new Map(list.filter((x) => x.kind === 'skill').map((x) => [x.invoke.trim(), { value: x.invoke.trim(), label: `${x.name} · ${x.engine === 'claude' ? 'Claude' : 'Codex'}` }])).values()])).catch(() => undefined)
  }, [])
  const ready = kind === 'model' ? model : skill
  const pick = { taskIds: on, model: kind === 'model' ? model : null, skill: kind === 'skill' ? skill : null }
  useEffect(() => {
    let live = true
    setCost(null); setBad('')
    if (ready && on.length) void api.call('trialCost', pick).then((c) => { if (live) setCost(c) }).catch((e: Error) => { if (live) setBad(e.message) })
    return () => { live = false }
  }, [ready, kind, on.join()])
  const runs = cost?.runs ?? 0
  return <>
    <div className="trial-body scroll">
      <div className="trial-pick">
        <div className="seg" role="group" aria-label="What to test">{(['model', 'skill'] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'model' ? 'A model' : 'A skill'}</button>)}</div>
        {kind === 'model' ? <Dropdown label="Model to test" value={model} onChange={setModel} options={[{ value: '', label: 'Choose a model' }, ...modelOptions(catalog)]} />
          : <Dropdown label="Skill to test" value={skill} onChange={setSkill} options={[{ value: '', label: 'Choose a skill' }, ...skills]} />}
      </div>
      <h3>Your past tasks</h3>
      {!tasks ? <p className="trial-dim">Looking…</p> : !tasks.length ? <p className="trial-dim">None yet. A task fits when it opened a chat, had no files with it, and changed nothing.</p>
        : <ul className="trial-tasks">{tasks.map((t) => <li key={t.id}><label><input type="checkbox" checked={on.includes(t.id)} onChange={(e) => setOn(e.target.checked ? [...on, t.id] : on.filter((x) => x !== t.id))} />
          <span title={t.ask}>{t.ask}</span><small>{label(t.model)}, {day(t.at)}</small></label></li>)}</ul>}
      <p className="trial-dim">These tasks only read, so nothing is changed, sent or saved when they run again. Files they read may have changed since.</p>
    </div>
    <div className="trial-foot">
      <p role="status">{bad || (!ready ? `Choose a ${kind} to see what the test would use.` : !on.length ? 'Choose at least one task.' : cost ? !runs ? 'None of these was answered on a plan that has this skill.' : costLine(cost) : 'Working out the cost…')}</p>
      <button type="button" className="btn pr" disabled={!runs || busy} onClick={() => { setBusy(true); void safe(api.call('trialStart', pick)).then((t) => { setBusy(false); if (t) started(t) }) }}>{runs ? `Run ${runs} ${runs === 1 ? 'test' : 'tests'}` : 'Run'}</button>
    </div>
  </>
}

function Result({ t, again }: { t: Trial; again: () => void }) {
  const { title, sub } = trialSummary(t, nameOf(t)), running = t.state === 'running'
  return <>
    <div className="trial-body scroll">
      <div className="trial-sum" role="status"><h3>{title}</h3><p>{[sub, t.note].filter(Boolean).join(' ')}</p></div>
      {t.tasks.map((x) => <Row key={x.id} trial={t} x={x} />)}
      <p className="trial-dim">{label(t.judge)} compared the answers without being told which was new. It can be wrong, so you can change any of them.</p>
    </div>
    <div className="trial-foot"><p>{running ? 'You can close this. The test goes on.' : ''}</p>
      {running ? <button type="button" className="btn" onClick={() => void safe(api.call('trialStop'))}>Stop</button> : <button type="button" className="btn" onClick={again}>New test</button>}</div>
  </>
}

const STATE = { waiting: 'Not run', running: 'Answering…', comparing: 'Comparing…', failed: 'Failed', done: '' }
function Row({ trial, x }: { trial: Trial; x: TrialTask }) {
  const v = verdict(x), over = trial.state !== 'running'
  const waiting = x.state === 'waiting' && !over ? 'Waiting' : STATE[x.state]
  return <details className="trial-row">
    <summary><I n="chev" s={14} /><span>{x.ask}</span><b className={v === 'new' ? 'up' : v === 'old' ? 'down' : ''}>{waiting || (v ? SAYS[v] : 'Not compared')}</b></summary>
    {x.error && <p className="trial-dim">{x.error}</p>}
    {x.why && !x.mine && <p>{x.why}</p>}
    {x.now && over && <div className="seg sm" role="group" aria-label="Which answer is better?">{(['old', 'same', 'new'] as Better[]).map((b) => <button key={b} type="button" aria-pressed={v === b} className={v === b ? 'on' : ''}
      onClick={() => void safe(api.call('trialChoose', trial.id, x.id, b))}>{SAYS[b]}</button>)}</div>}
    <div className="trial-two">
      <Answer head={`Earlier, ${label(x.model)}`} a={x.old} />
      {x.now && <Answer head={`New, ${trial.skill ? `${label(x.model)} with ${trial.skill.trim()}` : label(trial.model)}`} a={x.now} />}
    </div>
  </details>
}

function Answer({ head, a }: { head: string; a: TrialAnswer }) {
  const facts = [a.seconds !== null && `${a.seconds} s`, a.usd !== null && `worth ${a.usd < 0.01 ? 'under $0.01' : `$${a.usd.toFixed(2)}`}`].filter(Boolean).join(', ')
  return <section><h4>{head}{facts && <small>{facts}</small>}</h4><div className="scroll" tabIndex={0} role="region" aria-label={head}><Markdown text={a.text} reply /></div></section>
}
