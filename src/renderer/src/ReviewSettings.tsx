import { useEffect, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { Dropdown } from './Dropdown'
import { EFFORT_LABEL, engineColor } from './Composer'
import { modelOptions } from './Settings'
import { api, safe, set, useStore } from './store'
import type { ReviewConfig, Reviewer, ReviewMemory } from '../../core/codereview'
import type { Effort } from '../../shared/types'

type Props = { cfg: ReviewConfig; setCfg: (patch: Partial<ReviewConfig>) => void }

export function useReviewConfig() {
  const [cfg, save] = useState<ReviewConfig | null>(null)
  useEffect(() => { void safe(api.call('crConfig')).then(save) }, [])
  const setCfg = (patch: Partial<ReviewConfig>) => {
    save((prev) => prev && { ...prev, ...patch })
    void safe(api.call('crSetConfig', patch)).then((result) => {
      if (!result) void safe(api.call('crConfig')).then(save)
    })
  }
  return { cfg, setCfg }
}

export function modelName(id: string, catalog: { id: string; label: string }[]): string {
  return catalog.find((m) => m.id === id)?.label ?? id.replace(/^gpt-/i, 'GPT-').replace(/-([a-z])/g, (_, c: string) => ` ${c.toUpperCase()}`)
}

function Sec({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section className="crs">
      <div className="crs-h"><button className="crs-heading" aria-expanded={open} onClick={() => setOpen(!open)}><I n={open ? 'chev' : 'chevr'} />{title}</button>{open && action}</div>
      {open && children}
    </section>
  )
}

function Chips({ items, onRemove, onAdd, placeholder, mono, indent }: { items: string[]; onRemove: (v: string) => void; onAdd: (v: string) => void; placeholder: string; mono?: boolean; indent?: boolean }) {
  const [v, setV] = useState('')
  const add = () => {
    if (!v.trim()) return
    if (!items.includes(v.trim())) onAdd(v.trim())
    setV('')
  }
  return (
    <div className={`crs-chips${indent ? ' indent' : ''}`}>
      {items.map((x) => <span key={x} className={`crs-chip${mono ? ' mono' : ''}`} title={x}>{x}<button type="button" aria-label={`Remove ${x}`} onClick={() => onRemove(x)}><I n="x" s={10} /></button></span>)}
      <div className="crs-entry">
        <input className="crs-add" placeholder={placeholder} aria-label={placeholder} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add() }} />
        <button type="button" className="ib sm" aria-label={`Confirm ${placeholder}`} disabled={!v.trim()} onClick={add}><I n="plus" /></button>
      </div>
    </div>
  )
}

function Presets({ cfg, setCfg }: Props) {
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const { reviewers, consolidator, checklists, focus, minSeverity, ignore } = cfg
  const setup = { reviewers, consolidator, checklists, focus, minSeverity, ignore }
  const current = cfg.presets.find((p) => JSON.stringify(p.setup) === JSON.stringify(setup))
  const duplicate = cfg.presets.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  if (saving) return <div className="crs-preset">
    <form className="crs-row" onSubmit={(e) => {
      e.preventDefault()
      if (!name.trim() || duplicate) return
      setCfg({ presets: [...cfg.presets, { name: name.trim(), setup }] })
      setName(''); setSaving(false)
    }}>
      <input autoFocus className="inp" aria-label="Preset name" placeholder="Preset name" maxLength={48} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn sm pr" disabled={!name.trim() || duplicate}>Save</button>
      <button className="ib sm" type="button" aria-label="Cancel preset" onClick={() => setSaving(false)}><I n="x" /></button>
    </form>
    <div className="crs-hint">{duplicate ? 'Choose another name.' : 'Saves reviewers, checklists, severity, focus and ignored paths.'}</div>
  </div>
  return <div className="crs-row crs-preset">
    <select className="inp" aria-label="Review preset" value={current?.name ?? ''} onChange={(e) => {
      const preset = cfg.presets.find((p) => p.name === e.target.value)
      if (preset) setCfg(preset.setup)
    }}>
      <option value="" disabled>Custom setup</option>
      {cfg.presets.map((p) => <option key={p.name}>{p.name}</option>)}
    </select>
    <button className="btn sm" onClick={() => setSaving(true)}>Save preset</button>
    {current && <button className="ib sm" title="Delete preset" aria-label="Delete preset" onClick={() => {
      if (confirm(`Delete the preset “${current.name}”? Your active setup stays the same.`)) setCfg({ presets: cfg.presets.filter((p) => p !== current) })
    }}><I n="trash" /></button>}
  </div>
}

function Reviewers({ cfg, setCfg }: Props) {
  const catalog = useStore((s) => s.catalog)
  const opts = modelOptions(catalog)
  const row = (rv: Reviewer, index?: number) => {
    const model = catalog.find((x) => x.id === rv.model)
    const efforts: Effort[] = model?.efforts.length ? model.efforts : ['low', 'medium', 'high', 'xhigh', 'max']
    const change = (next: Reviewer) => index == null ? setCfg({ consolidator: next }) : setCfg({ reviewers: cfg.reviewers.map((x, j) => j === index ? next : x) })
    return <div className="crs-row crs-reviewer" key={index ?? 'merge'}>
      <span className="dot" style={{ background: engineColor(model?.engine ?? (rv.model.startsWith('gpt') ? 'codex' : 'claude')) }} />
      <Dropdown label="Model" value={rv.model} options={opts} compact onChange={(id) => {
        const m = catalog.find((x) => x.id === id)
        change({ model: id, effort: m && !m.efforts.includes(rv.effort) ? m.defaultEffort : rv.effort })
      }} trigger={<><span className="dd-label">{modelName(rv.model, catalog)}</span><I n="chev" /></>} />
      <Dropdown label="Effort" value={rv.effort} compact align="right" options={efforts.map((e) => ({ value: e, label: EFFORT_LABEL[e] }))} onChange={(effort) => change({ ...rv, effort })} />
      {index == null ? <span className="crs-xpad" /> : <button className="ib sm" aria-label="Remove reviewer" title="Remove reviewer" disabled={cfg.reviewers.length === 1} onClick={() => setCfg({ reviewers: cfg.reviewers.filter((_, j) => j !== index) })}><I n="x" /></button>}
    </div>
  }
  return <Sec title="Reviewers" action={<button className="btn gh sm" aria-label="Add reviewer" disabled={cfg.reviewers.length >= 6} onClick={() => {
    const model = catalog.find((m) => !cfg.reviewers.some((x) => x.model === m.id))
    setCfg({ reviewers: [...cfg.reviewers, { model: model?.id ?? 'haiku', effort: model?.defaultEffort ?? 'medium' }] })
  }}><I n="plus" />Add</button>}>
    {cfg.reviewers.map(row)}
    <div className="crs-sub"><I n="threads" />{cfg.reviewers.length === 1 ? 'Merge model · used with multiple reviewers' : 'Merge and rank findings'}</div>
    {row(cfg.consolidator)}
  </Sec>
}

function Setup({ cfg, setCfg }: Props) {
  const [openList, setOpenList] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [conns, setConns] = useState({ notion: false, slack: false })
  const settingsOpen = useStore((s) => s.settingsOpen)
  useEffect(() => {
    if (!settingsOpen) void api.call('connectorStatus', null, false).then((rows) => setConns({
      notion: rows.some((r) => r.id === 'notion' && r.claude.state === 'connected'),
      slack: rows.some((r) => r.id === 'slack' && r.claude.state === 'connected')
    })).catch(() => {})
  }, [settingsOpen])
  return <>
    <Presets cfg={cfg} setCfg={setCfg} />
    <Reviewers cfg={cfg} setCfg={setCfg} />
    <Sec title="Review scope">
      <div className="crs-label">Report findings</div>
      <div className="seg crs-threshold">{([['low', 'All levels'], ['medium', 'Medium +'], ['high', 'High only']] as const).map(([v, label]) =>
        <button key={v} aria-pressed={cfg.minSeverity === v} className={cfg.minSeverity === v ? 'on' : ''} onClick={() => setCfg({ minSeverity: v })}>{label}</button>)}</div>
      <div className="crs-label">Focus areas</div>
      <div className="crs-quick">{['Edge cases', 'Data loss', 'API changes'].map((v) => <button key={v} aria-pressed={cfg.focus.includes(v)} onClick={() => setCfg({ focus: cfg.focus.includes(v) ? cfg.focus.filter((x) => x !== v) : [...cfg.focus, v] })}>{v}</button>)}</div>
      <Chips items={cfg.focus.filter((v) => !['Edge cases', 'Data loss', 'API changes'].includes(v))} placeholder="Add a focus area" onRemove={(v) => setCfg({ focus: cfg.focus.filter((x) => x !== v) })} onAdd={(v) => setCfg({ focus: [...new Set([...cfg.focus, v])] })} />
    </Sec>
      <Sec title="Checklists" action={<button type="button" className="btn gh sm" title="New checklist" aria-label="New checklist" onClick={() => setAdding(true)}><I n="plus" />New</button>}>
        {adding && <form className="crs-row" onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          const id = crypto.randomUUID()
          setCfg({ checklists: [...cfg.checklists, { id, name: name.trim(), items: [], on: true }] })
          setOpenList(id); setName(''); setAdding(false)
        }}>
          <input autoFocus className="inp" aria-label="Checklist name" placeholder="Checklist name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn sm" disabled={!name.trim()}>Add</button>
          <button className="ib sm" type="button" aria-label="Cancel" onClick={() => setAdding(false)}><I n="x" /></button>
        </form>}
        {cfg.checklists.map((c, i) => (
          <div key={c.id}>
            <div className="crs-row">
              <button type="button" className="crs-name" aria-expanded={openList === c.id} onClick={() => setOpenList(openList === c.id ? null : c.id)}><I n={openList === c.id ? 'chev' : 'chevr'} s={12} />{c.name}<span className="crs-n">{c.items.length}</span></button>
              <span style={{ flex: 1 }} />
              <label className="sw sm"><input aria-label={`Use ${c.name}`} type="checkbox" checked={c.on} onChange={(e) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) })} /><span className="tr"><span className="kn" /></span></label>
            </div>
            {openList === c.id && <Chips indent items={c.items} placeholder="Add a check" onRemove={(v) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, items: x.items.filter((y) => y !== v) } : x)) })} onAdd={(v) => setCfg({ checklists: cfg.checklists.map((x, j) => (j === i ? { ...x, items: [...x.items, v] } : x)) })} />}
          </div>
        ))}
      </Sec>
      <Sec title="Automatic review" action={<label className="sw"><input type="checkbox" aria-label="Review new review requests automatically" checked={!!cfg.autoReview} onChange={(e) => setCfg({ autoReview: e.target.checked })} /><span className="tr"><span className="kn" /></span></label>}>
        <span className="crs-hint">Review new pull requests that ask for your review, checked every 20 minutes. Nothing is posted until you publish.</span>
      </Sec>
      <Sec title="Ignored files" action={<span className="crs-hint">{cfg.ignore.length} patterns</span>}>
        <Chips mono items={cfg.ignore.filter(Boolean)} placeholder="Add a path or glob" onRemove={(v) => setCfg({ ignore: cfg.ignore.filter((x) => x !== v) })} onAdd={(v) => setCfg({ ignore: [...cfg.ignore, v] })} />
      </Sec>
      <Sec title="Connections">
        {(['notion', 'slack'] as const).map((k) => (
          <div key={k} className="crs-row">
            <ConnectorIcon name={k} size={16} />
            <span className="crs-cname">{k === 'notion' ? 'Notion' : 'Slack'}</span>
            <span className="crs-hint">{k === 'notion' ? 'specs as context' : 'share summaries'}</span>
            <span style={{ flex: 1 }} />
            {conns[k] ? <span className="crs-on"><I n="check" s={12} />On</span> : <button type="button" className="btn sm" onClick={() => set({ settingsOpen: true, settingsTab: 'connectors' })}>Connect</button>}
          </div>
        ))}
        {(conns.notion || cfg.notionLinks.length > 0) && <Chips items={cfg.notionLinks} placeholder="Paste a Notion page link" onRemove={(v) => setCfg({ notionLinks: cfg.notionLinks.filter((x) => x !== v) })} onAdd={(v) => /^https:\/\//.test(v) && setCfg({ notionLinks: [...cfg.notionLinks, v] })} />}
      </Sec>
  </>
}

function Memory({ cfg, setCfg, scopes }: Props & { scopes: string[] }) {
  const [draft, edit] = useState<ReviewMemory | null>(null)
  const invalid = draft?.scope.trim() && !/^(?:[\w.-]+\/[\w.-]+|\/.+)$/.test(draft.scope.trim())
  const save = () => {
    if (!draft?.text.trim() || invalid) return
    const note = { ...draft, text: draft.text.trim(), scope: draft.scope.trim() }
    setCfg({ memories: [note, ...cfg.memories.filter((m) => m.id !== note.id)] })
    edit(null)
  }
  return <>
    <section className="crs">
      <div className="crs-h">Use review history
        <label className="sw"><input type="checkbox" aria-label="Use review history" checked={cfg.useHistory} onChange={(e) => setCfg({ useHistory: e.target.checked })} /><span className="tr"><span className="kn" /></span></label>
      </div>
      <p>Look back through the 25 most recent related PRs in each repository. Reviewers use relevant GitHub feedback, your edits and replies, and the current PR discussion.</p>
      <p>File paths separate frontend and backend feedback. Mixed PRs contribute only matching inline comments.</p>
    </section>
    <section className="crs">
      <div className="crs-h">Saved notes
        <button className="btn gh sm" disabled={!!draft} onClick={() => edit({ id: crypto.randomUUID(), text: '', scope: scopes[0] ?? '', on: true })}><I n="plus" />Add memory</button>
      </div>
      <p>Enabled notes go to the reviewers for matching repositories. They stay separate from chat memory.</p>
      {draft && <div className="crs-note">
        <label>Repository or local folder
          <input className="inp" list="review-targets" aria-label="Memory scope" placeholder="All repositories" value={draft.scope} onChange={(e) => edit({ ...draft, scope: e.target.value })} />
          <datalist id="review-targets">{[...new Set(scopes)].map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        {invalid && <div className="cr-error">Use owner/repo or an absolute folder path.</div>}
        <textarea autoFocus className="inp" aria-label="Memory text" maxLength={1500} placeholder="What should reviewers remember?" value={draft.text} onChange={(e) => edit({ ...draft, text: e.target.value })} />
        <div className="crs-row"><button className="btn pr sm" disabled={!draft.text.trim() || !!invalid} onClick={save}>Save memory</button><button className="btn gh sm" onClick={() => edit(null)}>Cancel</button></div>
      </div>}
      {cfg.memories.map((m) => <div className="crs-note" key={m.id}>
        <div className="crs-row">
          <label className="sw sm"><input type="checkbox" aria-label={`Use memory ${m.text}`} checked={m.on} disabled={!!draft} onChange={() => setCfg({ memories: cfg.memories.map((x) => x === m ? { ...x, on: !m.on } : x) })} /><span className="tr"><span className="kn" /></span></label>
          <strong>{m.scope || 'All repositories'}</strong>
          <button className="ib sm" disabled={!!draft} aria-label="Edit memory" onClick={() => edit(m)}><I n="edit" /></button>
          <button className="ib sm" disabled={!!draft} aria-label="Delete memory" onClick={() => {
            if (confirm('Delete this review memory?')) setCfg({ memories: cfg.memories.filter((x) => x !== m) })
          }}><I n="trash" /></button>
        </div>
        <div>{m.text}</div>
      </div>)}
    </section>
  </>
}

export function ReviewSettings({ cfg, setCfg, close, scopes }: Props & { close: () => void; scopes: string[] }) {
  const [tab, setTab] = useState('Setup')
  return <aside className="cr-side" aria-label="Review settings">
    <div className="cr-side-head">Review settings<button className="ib sm" aria-label="Close review settings" onClick={close}><I n="x" /></button></div>
    <div className="cr-tabs">
      {['Setup', 'Instructions', 'Memory'].map((name) => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
        {name}{((name === 'Instructions' && !!cfg.instructions.trim()) || (name === 'Memory' && (cfg.useHistory || cfg.memories.some((m) => m.on)))) && <i className="dot" />}
      </button>)}
    </div>
    <div className="scroll" key={tab}>
      {tab === 'Setup' && <Setup cfg={cfg} setCfg={setCfg} />}
      {tab === 'Instructions' && <section className="crs">
        <div className="crs-h">Review instructions</div>
        <p>Give every reviewer and the merge model directions for future reviews, including local changes.</p>
        <textarea className="inp" maxLength={6000} value={cfg.instructions} aria-label="Review instructions" placeholder="For each issue, describe a failing scenario and recommend a test…" onChange={(e) => setCfg({ instructions: e.target.value })} />
        <div className="crs-hint">Saved automatically · {cfg.instructions.length.toLocaleString()} / 6,000</div>
      </section>}
      {tab === 'Memory' && <Memory cfg={cfg} setCfg={setCfg} scopes={scopes} />}
    </div>
  </aside>
}
