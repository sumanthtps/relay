import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { EffortPicker } from '../Composer'
import { I } from '../icons'
import { api, safe, toast, useStore } from '../store'
import { modelName } from '../ReviewSettings'
import { GiB, LOCAL_MODELS, localModelInfo, localModelName, modelFit } from '../../../shared/localModels'
import type { Effort } from '../../../shared/types'
import type { CheckAnswer } from '../../../core/codereview'
import { useRoom } from './ctx'
import { fileName } from './model'
import { Dot, Tool } from './Notes'

export const reviewerName = (id: string, catalog: { id: string; label: string }[]) => { const local = localModelName(id); return local ? localModelInfo(local).label : modelName(id, catalog) }
export const Head = ({ title }: { title: string }) => { const { shut } = useRoom(); return <header><button type="button" className="ib" title="Back" aria-label="Back" onClick={shut}><I n="back" s={17} /></button><b>{title}</b></header> }
export const Switch = ({ on, label, flip, disabled }: { on: boolean; label: string; flip: () => void; disabled?: boolean }) => <button type="button" className="isle-switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={flip} />
export const Item = ({ lead, title, sub, children, dim }: { lead?: ReactNode; title: ReactNode; sub?: ReactNode; children?: ReactNode; dim?: boolean }) =>
  <div className={`isle-li${dim ? ' x' : ''}`}><span className="lead">{lead}</span><span>{title}{sub && <small>{sub}</small>}</span><span className="end">{children}</span></div>

export function CheckRows({ rows }: { rows: CheckAnswer[] }) {
  const { go } = useRoom()
  const tell = { yes: 'Holds', no: 'Does not hold', unsure: 'Could not tell', none: 'Does not apply' }
  return <>{rows.map((c) => {
    const icon = <span className={`lead ${c.state}`} role="img" aria-label={tell[c.state]} title={tell[c.state]}><I n={c.state === 'yes' ? 'check' : c.state === 'no' ? 'x' : c.state === 'unsure' ? 'ask' : 'none'} s={16} /></span>
    const body = <>{icon}<span>{c.text}{c.note && <small>{c.note}</small>}</span><span className="end">{c.file ? fileName(c.file) : ''}</span></>
    return c.file ? <button key={c.id} type="button" className="isle-li" onClick={() => go({ file: c.file!, line: c.line })}>{body}</button> : <div key={c.id} className="isle-li">{body}</div>
  })}</>
}

function MyChecks({ repo }: { repo: string | null }) {
  const { cfg, setCfg, isle, isles } = useRoom()
  const [text, setText] = useState('')
  const [scope, setScope] = useState(repo ?? '')
  const rows = cfg.checks.filter((c) => !repo || !c.scope || c.scope === repo), answers = isle?.review?.checks ?? []
  const repos = repo ? [repo] : [...new Set([...isles.map((i) => i.repo), ...Object.keys(cfg.apps)])].filter((x) => x.includes('/')).sort()
  const add = () => {
    const words = text.trim()
    if (!words) return
    if (cfg.checks.some((c) => c.text === words && c.scope === scope)) return toast('You already have this check')
    setCfg({ checks: [...cfg.checks, { id: crypto.randomUUID(), text: words.slice(0, 400), scope }] })
    setText('')
    toast('Every new review will check it')
  }
  const enter = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }
  return <><h4>Your checks</h4>
    {rows.map((c) => { const said = answers.find((a) => a.custom === c.id); return <Item key={c.id} lead={<I n="checks" s={16} />} title={c.text} sub={said ? said.note : c.scope || 'Every app'}><Tool icon="x" label={`Remove: ${c.text}`} onClick={() => { const all = cfg.checks; setCfg({ checks: all.filter((x) => x.id !== c.id) }); toast('Removed', () => setCfg({ checks: all })) }} /></Item> })}
    <form className="isle-add" onSubmit={(e) => { e.preventDefault(); add() }}><textarea rows={2} aria-label="New check" placeholder="Write what to check, in your words" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={enter} />
      <div><select aria-label="Where it applies" value={scope} onChange={(e) => setScope(e.target.value)}><option value="">Every app</option>{repos.map((r) => <option key={r}>{r}</option>)}</select><button className="btn sm pr" disabled={!text.trim()}>Add</button></div></form></>
}

type Status = Awaited<ReturnType<typeof api.call<'localModelsStatus'>>>
function ThisMac() {
  const { cfg, setCfg } = useRoom()
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState<Record<string, string>>({})
  const [missed, setMissed] = useState<string[]>([])
  const [job, setJob] = useState<{ id: string; name: string; text: string } | null>(null)
  const load = () => void safe(api.call('localModelsStatus')).then(setStatus)
  useEffect(load, [])
  useEffect(() => api.on(({ type, data }) => { if (type === 'local-model-progress' && data?.id === job?.id && typeof data?.status === 'string') setJob((j) => j && { ...j, text: data.status }) }), [job?.id])
  if (!status) return null
  const chosen = (id: string) => cfg.reviewers.some((r) => r.model === id)
  const put = (id: string, on: boolean) => setCfg({ reviewers: on ? [...cfg.reviewers, { model: id, effort: 'low' }] : cfg.reviewers.filter((r) => r.model !== id) })
  const flip = async (id: string) => {
    if (chosen(id)) return put(id, false)
    if (cfg.reviewers.length >= 6) return toast('Six reviewers is the limit')
    setBusy((b) => ({ ...b, [id]: 'Trying it on a short test' }))
    const result = await safe(api.call('crTryLocal', id))
    setBusy(({ [id]: _, ...rest }) => rest)
    if (!result) return
    if (result.found) put(id, true); else setMissed((m) => [...m, id])
  }
  const get = async (name: string) => { const id = crypto.randomUUID(); setJob({ id, name, text: 'Starting' }); await safe(api.call('localModelPull', id, name)); setJob(null); load() }
  const names = [...new Set([...status.models.map((m) => m.name), ...LOCAL_MODELS.filter((m) => m.ram >= 16).map((m) => m.name)])]
  return <><h4>On this Mac</h4>
    {status.error && <p>{status.error}</p>}
    {names.map((name) => {
      const known = LOCAL_MODELS.find((m) => m.name === name), have = status.models.some((m) => m.name === name), id = localModelInfo(name).id, label = localModelInfo(name).label
      const small = have && !known && status.models.find((m) => m.name === name)!.size * 1.4 > status.ram * 0.75
      const fit = known ? modelFit(known, status.ram, status.disk, have) : small ? 'Memory limited' : 'Fits'
      if (fit === 'Memory limited') return <Item key={name} dim lead={<Dot local />} title={label} sub={known ? `Needs ${known.ram} GB of memory. This Mac has ${Math.round(status.ram / GiB)}.` : 'Too large for the memory of this Mac.'} />
      if (!have) return <Item key={name} lead={<Dot local />} title={label} sub={job?.name === name ? job.text : fit === 'Fits' ? 'Fits this Mac' : fit === 'Disk limited' ? 'Not enough free disk space' : fit}>{job?.name === name ? <button type="button" className="btn sm" onClick={() => void api.call('localModelStop', job.id)}>Stop</button> : <button type="button" className="btn sm" disabled={!!job || fit !== 'Fits' || !!status.error} onClick={() => void get(name)}>Get, {(known!.bytes / 1e9).toFixed(1)} GB</button>}</Item>
      return <Item key={name} lead={<Dot local />} title={label} sub={busy[id] ?? (missed.includes(id) && !chosen(id) ? 'It missed the bug in a short test' : chosen(id) ? 'Reads one file at a time, uses no plan' : 'Installed, and fits this Mac')}>
        {missed.includes(id) && !chosen(id) ? <button type="button" className="btn sm" onClick={() => put(id, true)}>Use anyway</button> : <Switch on={chosen(id)} label={label} disabled={!!busy[id]} flip={() => void flip(id)} />}</Item>
    })}
    {cfg.reviewers.some((r) => localModelName(r.model)) && <p>What only a local model says stays out of your review until you add it.</p>}</>
}

const LEAST = { low: 'Everything', medium: 'Medium and serious', high: 'Only serious' }
export function SetupPane() {
  const { cfg, setCfg, isle } = useRoom(), catalog = useStore((s) => s.catalog)
  const [ignore, setIgnore] = useState(cfg.ignore.join('\n'))
  const plans = cfg.reviewers.filter((r) => !localModelName(r.model)), lead = plans.find((r) => r.model === cfg.consolidator.model) ?? plans[0]
  const put = (reviewers: typeof cfg.reviewers) => setCfg({ reviewers })
  const add = (id: string, effort: Effort) => cfg.reviewers.length >= 6 ? toast('Six reviewers is the limit') : put([...plans, { model: id, effort }, ...cfg.reviewers.filter((r) => localModelName(r.model))])
  const remove = (id: string) => {
    if (plans.length === 1) return toast('Keep at least one reviewer on your plans')
    const next = cfg.reviewers.filter((r) => r.model !== id), first = next.find((r) => !localModelName(r.model))!
    setCfg({ reviewers: next, ...(cfg.consolidator.model === id && { consolidator: { ...first } }) })
  }
  const repo = isle?.repo.includes('/') ? isle.repo : null
  return <><Head title="Reviewers and checks" /><MyChecks key={repo} repo={repo} />
    <h4>On your plans</h4>
    {plans.map((r) => { const info = catalog.find((m) => m.id === r.model), label = modelName(r.model, catalog); return <Item key={r.model} lead={<Dot />} title={label} sub={r === lead ? plans.length > 1 ? 'Reads every file, then merges' : 'Reads every file' : cfg.oneReadsAll ? 'Reads the risky files' : 'Reads every file'}>
      <EffortPicker value={r.effort} efforts={info?.efforts ?? ['low', 'medium', 'high']} onPick={(effort) => setCfg({ reviewers: cfg.reviewers.map((x) => x === r ? { ...x, effort } : x), ...(r === lead && { consolidator: { model: r.model, effort } }) })} compact />
      <Switch on label={label} flip={() => remove(r.model)} /></Item> })}
    <div className="isle-more" role="group" aria-label="Add a reviewer">{catalog.filter((m) => !plans.some((r) => r.model === m.id)).map((m) => <button key={m.id} type="button" className="btn sm" title={`On your ${m.engine === 'claude' ? 'Claude' : 'ChatGPT'} plan`} onClick={() => add(m.id, m.efforts.includes('medium') ? 'medium' : m.defaultEffort)}><I n="plus" s={13} />{m.label}</button>)}</div>
    {plans.length > 1 && lead && <><Item title={<label htmlFor="isle-lead">Who merges</label>}><select id="isle-lead" value={lead.model} onChange={(e) => setCfg({ consolidator: { model: e.target.value, effort: plans.find((r) => r.model === e.target.value)!.effort } })}>{plans.map((r) => <option key={r.model} value={r.model}>{modelName(r.model, catalog)}</option>)}</select></Item>
      <Item title={`Only ${modelName(lead.model, catalog)} reads every file`} sub="The others read the risky ones"><Switch on={cfg.oneReadsAll} label={`Only ${modelName(lead.model, catalog)} reads every file`} flip={() => setCfg({ oneReadsAll: !cfg.oneReadsAll })} /></Item></>}
    <ThisMac />
    <h4>Checklists</h4>
    {cfg.checklists.map((c) => <Item key={c.id} title={c.name} sub={c.items.join('. ')}><Switch on={c.on} label={c.name} flip={() => setCfg({ checklists: cfg.checklists.map((x) => x.id === c.id ? { ...x, on: !x.on } : x) })} /></Item>)}
    <h4>Every review</h4>
    <Item title="Read new requests by itself" sub="Uses your plan when someone asks you"><Switch on={!!cfg.autoReview} label="Read new requests by itself" flip={() => setCfg({ autoReview: !cfg.autoReview })} /></Item>
    <Item title="Learn from past reviews" sub="Looks at what was found in these files before"><Switch on={cfg.useHistory} label="Learn from past reviews" flip={() => setCfg({ useHistory: !cfg.useHistory })} /></Item>
    <Item title={<label htmlFor="isle-least">What to report</label>}><select id="isle-least" value={cfg.minSeverity} onChange={(e) => setCfg({ minSeverity: e.target.value as typeof cfg.minSeverity })}>{Object.entries(LEAST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Item>
    <label className="isle-field">Files to leave out<textarea rows={3} spellCheck={false} value={ignore} onChange={(e) => setIgnore(e.target.value)} onBlur={() => setCfg({ ignore: ignore.split('\n').map((x) => x.trim()).filter(Boolean) })} /></label>
  </>
}
