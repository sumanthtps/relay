import { useEffect, useId, useState, type ReactNode } from 'react'
import { ConnectorIcon, I } from './icons'
import { Dropdown } from './Dropdown'
import { EFFORT_LABEL, engineColor } from './Composer'
import { modelOptions } from './Settings'
import { usePopover } from './popover'
import { ReviewGuidance, type EditGuidance } from './ReviewGuidance'
import { api, safe, set, useStore } from './store'
import { guidanceKey, instructionsFor, type GuidanceKind } from '../../shared/reviewGuidance'
import type { CodeReview, ReviewConfig, Reviewer, ReviewMemory, ReviewMode, ReviewSetup } from '../../core/codereview'
import type { Effort } from '../../shared/types'

type Props = { cfg: ReviewConfig; setCfg: (patch: Partial<ReviewConfig>) => void }

export function useReviewConfig() {
  const [cfg, save] = useState<ReviewConfig | null>(null)
  const tick = useStore((s) => s.crTick)
  useEffect(() => { void safe(api.call('crConfig')).then(save) }, [])
  useEffect(() => {
    if (!cfg?.saveReviewLessons) return
    let live = true
    void api.call('crConfig').then((next) => {
      if (live) save((prev) => prev && { ...prev, memories: next.memories })
    }).catch(() => {})
    return () => { live = false }
  }, [tick, cfg?.saveReviewLessons])
  const setCfg = (patch: Partial<ReviewConfig>) => {
    save((prev) => prev && { ...prev, ...patch })
    void safe(api.call('crSetConfig', patch)).then((result) => {
      if (!result) void safe(api.call('crConfig')).then(save)
    })
  }
  const editGuidance: EditGuidance = async (kind, change) => {
    const next = await api.call('crEditGuidance', kind, change)
    save((prev) => prev && { ...prev, instructions: next.instructions, instructionEntries: next.instructionEntries, memories: next.memories })
  }
  return { cfg, setCfg, editGuidance }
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

function reviewSetup(cfg: ReviewConfig): ReviewSetup {
  const { reviewers, consolidator, checklists, focus, minSeverity, ignore } = cfg
  return { reviewers, consolidator, checklists, focus, minSeverity, ignore }
}

function Presets({ cfg, setCfg }: Props) {
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const setup = reviewSetup(cfg)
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
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const menuId = useId()
  const picker = usePopover(open, setOpen)
  const selected = new Set(cfg.reviewers.map((r) => r.model))
  const choices = [...opts, ...[...selected].filter((id) => !opts.some((o) => o.value === id))
    .map((id) => ({ value: id, label: modelName(id, catalog), group: 'Saved models', icon: null, right: null }))].filter((o) =>
    `${o.label} ${o.group ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  const toggle = (id: string) => {
    if (selected.has(id)) {
      const next = cfg.reviewers.filter((r) => r.model !== id)
      if (next.length) setCfg({ reviewers: next })
    } else if (cfg.reviewers.length < 6) {
      const model = catalog.find((m) => m.id === id)
      setCfg({ reviewers: [...cfg.reviewers, { model: id, effort: model?.defaultEffort ?? 'medium' }] })
    }
  }
  const row = (rv: Reviewer, index?: number) => {
    const model = catalog.find((x) => x.id === rv.model)
    const name = modelName(rv.model, catalog)
    const efforts: Effort[] = model?.efforts.length ? model.efforts : ['low', 'medium', 'high', 'xhigh', 'max']
    const change = (next: Reviewer) => index == null ? setCfg({ consolidator: next }) : setCfg({ reviewers: cfg.reviewers.map((x, j) => j === index ? next : x) })
    return <div className="crs-row crs-reviewer" key={index ?? 'merge'}>
      <span className="dot" style={{ background: engineColor(model?.engine ?? (rv.model.startsWith('gpt') ? 'codex' : 'claude')) }} />
      {index == null ? <Dropdown label="Merge model" value={rv.model} options={opts} compact onChange={(id) => {
        const m = catalog.find((x) => x.id === id)
        change({ model: id, effort: m && !m.efforts.includes(rv.effort) ? m.defaultEffort : rv.effort })
      }} trigger={<><span className="dd-label">{name}</span><I n="chev" /></>} /> : <span className="crs-reviewer-name" title={name}>{name}</span>}
      <Dropdown label={index == null ? 'Merge model effort' : `${name} effort`} value={rv.effort} compact align="right"
        options={efforts.map((e) => ({ value: e, label: EFFORT_LABEL[e] }))} onChange={(effort) => change({ ...rv, effort })}
        trigger={<><I n="bolt" s={13} /><span className="dd-label">{EFFORT_LABEL[rv.effort]}</span><I n="chev" s={11} /></>} />
    </div>
  }
  return <Sec title="Reviewers">
    <div className="crs-reviewer-picker" ref={(node) => { picker.current = node }}>
      <button type="button" className="dd" aria-label="Choose reviewer models" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={() => { setQuery(''); setOpen(!open) }}>
        <I n="threads" s={14} /><span className="dd-label">{selected.size} {selected.size === 1 ? 'model' : 'models'} selected</span><I n="chev" s={12} />
      </button>
      {open && <div className="pop rise crs-reviewer-menu" id={menuId}>
        <input className="inp" type="search" aria-label="Filter reviewer models" placeholder="Find a model…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div role="menu" aria-label="Reviewer models">
          {choices.map((o, index) => {
            const checked = selected.has(o.value)
            return <div role="presentation" key={o.value}>
              {o.group && o.group !== choices[index - 1]?.group && <div className="ph" role="presentation">{o.group}</div>}
              <button type="button" role="menuitemcheckbox" aria-checked={checked} aria-label={o.label}
                disabled={checked ? selected.size === 1 : cfg.reviewers.length >= 6} onClick={() => toggle(o.value)}>
                {o.icon}<span className="crs-reviewer-name">{o.label}</span>{checked && <I n="check" s={13} />}
              </button>
            </div>
          })}
          {!choices.length && <div className="ph">No matching models</div>}
        </div>
      </div>}
    </div>
    {cfg.reviewers.map(row)}
    <div className="crs-sub"><I n="threads" />{cfg.reviewers.length === 1 ? 'Merge model · used with multiple reviewers' : 'Merge and rank findings'}</div>
    {row(cfg.consolidator)}
  </Sec>
}

function Setup({ cfg, setCfg, openGuidance }: Props & { openGuidance: (kind: GuidanceKind) => void }) {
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
    <div className="crs-guidance">
      <button type="button" aria-label="Instructions" onClick={() => openGuidance('instruction')}>
        <I n="sliders" s={15} /><span>Instructions</span><small>{instructionsFor(cfg).filter((entry) => entry.on && !entry.archived).length} enabled</small><I n="chevr" s={12} />
      </button>
      <button type="button" aria-label="Memory" onClick={() => openGuidance('memory')}>
        <I n="brain" s={15} /><span>Memory</span><small>{cfg.memories.filter((entry) => entry.on && !entry.archived).length} enabled</small><I n="chevr" s={12} />
      </button>
    </div>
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

export type SettingsRequest = { tab: 'Setup' | 'This run' | 'Memory'; note?: ReviewMemory }

type RunSettings = { mode: ReviewMode; onChange: (mode: ReviewMode) => void; preflight?: ReactNode }

export function ReviewSettings({ cfg, setCfg, close, scopes, request, run, editGuidance, reviews, onOpenReview }: Props & {
  close: () => void; scopes: string[]; request?: SettingsRequest; run?: RunSettings
  editGuidance: EditGuidance; reviews: CodeReview[]; onOpenReview?: (id: string) => void
}) {
  const [tab, setTab] = useState<'Setup' | 'This run'>(request?.tab === 'This run' ? 'This run' : 'Setup')
  const [modal, setModal] = useState<{ kind: GuidanceKind; note?: ReviewMemory } | null>(request?.tab === 'Memory' ? { kind: 'memory', note: request.note } : null)
  useEffect(() => {
    if (request) setTab(request.tab === 'This run' ? 'This run' : 'Setup')
    if (request?.tab === 'Memory') setModal({ kind: 'memory', note: request.note })
  }, [request])
  return <aside className="cr-side" aria-label="Review settings">
    <div className="cr-side-head">Review settings<button className="ib sm" aria-label="Close review settings" onClick={close}><I n="x" /></button></div>
    <div className="cr-tabs">
      <button type="button" aria-pressed={tab === 'Setup'} onClick={() => setTab('Setup')}>Setup</button>
      {run && <button type="button" aria-pressed={tab === 'This run'} onClick={() => setTab('This run')}>This run</button>}
    </div>
    <div className="scroll" key={tab}>
      {tab === 'Setup' && <Setup cfg={cfg} setCfg={setCfg} openGuidance={(kind) => setModal({ kind })} />}
      {tab === 'This run' && run && <ThisRun cfg={cfg} {...run} />}
    </div>
    {modal && <ReviewGuidance key={modal.note?.id ?? modal.kind} kind={modal.kind} cfg={cfg} scopes={scopes} reviews={reviews}
      initial={modal.note && {
        ...modal.note,
        id: cfg.memories.find((entry) => guidanceKey(entry) === guidanceKey(modal.note!))?.id ?? modal.note.id
      }} onEdit={editGuidance} onConfig={setCfg} close={() => setModal(null)}
      onOpenReview={onOpenReview && ((id) => { setModal(null); onOpenReview(id) })} />}
  </aside>
}

function ThisRun({ cfg, mode, onChange, preflight }: { cfg: ReviewConfig } & RunSettings) {
  const options = { ...cfg, ...mode.setup }
  const preset = mode.setup && cfg.presets.find((p) => JSON.stringify(p.setup) === JSON.stringify(mode.setup))
  return <>
    <section className="crs cr-run-fields">
      <label>Preset<select className="inp" aria-label="Preset for this run" value={preset ? 'preset:' + preset.name : mode.setup ? 'custom' : ''} onChange={(e) =>
        onChange({ ...mode, setup: cfg.presets.find((p) => 'preset:' + p.name === e.target.value)?.setup })}>
        <option value="">Use defaults</option>
        {mode.setup && !preset && <option value="custom" disabled>Custom overrides</option>}
        {cfg.presets.map((item) => <option key={item.name} value={'preset:' + item.name}>{item.name}</option>)}
      </select></label>
      <label>Focus for this run<input className="inp" value={mode.focus ?? ''} maxLength={300} onChange={(e) => onChange({ ...mode, focus: e.target.value })} /></label>
    </section>
    <Reviewers cfg={options} setCfg={(patch) => onChange({ ...mode, setup: reviewSetup({ ...options, ...patch }) })} />
    <section className="crs crs-row">
      <button type="button" className="btn sm" disabled={!mode.setup && !mode.focus} onClick={() => onChange({ ...mode, setup: undefined, focus: undefined })}>Reset run options</button>
      {preflight}
    </section>
  </>
}
