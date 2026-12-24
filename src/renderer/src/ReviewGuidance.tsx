import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CodeReview, ReviewConfig } from '../../core/codereview'
import {
  guidanceKey, guidanceTitle, instructionsFor, reviewLessons, scopeMatches, validGuidanceScope,
  type GuidanceChange, type GuidanceKind, type MemoryOrigin, type ReviewGuidanceEntry
} from '../../shared/reviewGuidance'
import { I } from './icons'
import { Markdown } from './md'
import { navigationIndex } from './navigation'
import { api, safe, toast } from './store'

const instructionTemplates = [
  ['User impact', 'Explain the user impact of each issue with a concrete example.'],
  ['Regression tests', 'Suggest a regression test that fails before the fix.'],
  ['Compatibility', 'Check compatibility with existing callers and saved data.']
] as const

type Filter = 'active' | 'enabled' | 'disabled' | 'suggested' | 'archived'
type ListItem = { entry: ReviewGuidanceEntry; suggested?: boolean }
type Draft = { entry: ReviewGuidanceEntry; multiple?: boolean }

export type EditGuidance = (kind: GuidanceKind, change: GuidanceChange) => Promise<void>

const areaLabel = { frontend: 'Frontend', backend: 'Backend' }
const scopeLabel = (entry: ReviewGuidanceEntry) => entry.scope || 'All repositories'

function SourceLinks({ entry, onOpenReview }: { entry: ReviewGuidanceEntry; onOpenReview?: (id: string) => void }) {
  const source = entry.source
  if (!source) return null
  return <div className="crg-source">
    <div><I n="quote" s={14} /><strong>Source</strong><span>{source.label}</span></div>
    {source.file && <small className="mono">{source.file}</small>}
    <div>
      {source.url && <button className="linkish" type="button" onClick={() => void safe(api.call('openExternal', source.url!))}>GitHub source <I n="link" s={12} /></button>}
      {onOpenReview && <button className="linkish" type="button" onClick={() => onOpenReview(source.reviewId)}>Open review <I n="chevr" s={12} /></button>}
    </div>
  </div>
}

function GuidanceEditor({ kind, draft, scopes, known, busy, onCancel, onSave }: {
  kind: GuidanceKind; draft: Draft; scopes: string[]; known: ReviewGuidanceEntry[]; busy: boolean
  onCancel: () => void; onSave: (entries: ReviewGuidanceEntry[]) => void
}) {
  const [value, setValue] = useState(draft.entry)
  const scopeId = useId()
  const name = kind === 'instruction' ? 'instruction' : 'memory'
  const limit = kind === 'instruction' ? 6000 : 1500
  const parts = draft.multiple ? value.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [value.text.trim()].filter(Boolean)
  const candidates = parts.map((text) => ({ ...value, scope: value.scope.trim(), text }))
  const keys = candidates.map(guidanceKey)
  const duplicate = new Set(keys).size !== keys.length ||
    known.some((entry) => entry.id !== value.id && keys.includes(guidanceKey(entry)))
  const invalidScope = !validGuidanceScope(value.scope.trim())
  const tooLong = parts.some((part) => part.length > limit)
  const valid = !!parts.length && !duplicate && !invalidScope && !tooLong
  const commit = () => {
    if (!valid || busy) return
    onSave(candidates.map((candidate) => draft.multiple ? { ...candidate, id: crypto.randomUUID(), title: undefined } : candidate))
  }
  return <form className="crg-editor" onSubmit={(e) => { e.preventDefault(); commit() }} onKeyDown={(e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); commit() }
  }}>
    <h3>{draft.multiple ? `Add multiple ${kind === 'instruction' ? 'instructions' : 'notes'}` : kind === 'instruction' ? 'Instruction' : 'Memory note'}</h3>
    {!draft.multiple && <label>Title<input className="inp" aria-label={`${kind === 'instruction' ? 'Instruction' : 'Memory'} title`} maxLength={90} placeholder="Optional" value={value.title ?? ''} onChange={(e) => setValue({ ...value, title: e.target.value })} /></label>}
    <label>{draft.multiple ? 'One entry per line' : 'Text'}
      <textarea autoFocus className="inp" aria-label={kind === 'instruction' ? 'Review instructions' : 'Memory text'}
        rows={draft.multiple ? 7 : 5} maxLength={draft.multiple ? undefined : limit}
        placeholder={kind === 'instruction' ? 'What should reviewers check?' : 'What should reviewers remember?'}
        value={value.text} onChange={(e) => setValue({ ...value, text: e.target.value })} />
    </label>
    <div className="crg-fields">
      <label>Repository or folder<input className="inp" list={scopeId} aria-label={kind === 'instruction' ? 'Instruction scope' : 'Memory scope'}
        placeholder="All repositories" value={value.scope} onChange={(e) => setValue({ ...value, scope: e.target.value })} /></label>
      <datalist id={scopeId}>{[...new Set(scopes)].map((scope) => <option key={scope} value={scope} />)}</datalist>
      <label>Code area<select className="inp" aria-label={kind === 'instruction' ? 'Instruction area' : 'Memory area'}
        value={value.area ?? ''} onChange={(e) => setValue({ ...value, area: (e.target.value || undefined) as ReviewGuidanceEntry['area'] })}>
        <option value="">All code</option><option value="frontend">Frontend</option><option value="backend">Backend</option>
      </select></label>
    </div>
    {invalidScope && <p className="cr-error" role="alert">Use owner/repo or an absolute folder path.</p>}
    {duplicate && <p className="cr-error" role="alert">An entry with the same text and scope already exists. Check archived entries too.</p>}
    {tooLong && <p className="cr-error" role="alert">Each entry can use up to {limit.toLocaleString()} characters.</p>}
    <div className="crg-editor-footer">
      <small>{draft.multiple ? `${parts.length} entries` : `${value.text.length.toLocaleString()} / ${limit.toLocaleString()}`}</small>
      <button className="btn gh sm" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      <button className="btn pr sm" type="submit" disabled={!valid || busy}>{draft.multiple ? 'Save entries' : `Save ${name}`}</button>
    </div>
  </form>
}

export function ReviewGuidance({ kind, cfg, scopes, reviews, initial, onEdit, onConfig, onOpenReview, close }: {
  kind: GuidanceKind; cfg: ReviewConfig; scopes: string[]; reviews: CodeReview[]; initial?: ReviewGuidanceEntry
  onEdit: EditGuidance; onConfig: (patch: Partial<ReviewConfig>) => void; onOpenReview?: (id: string) => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tab, setTab] = useState<MemoryOrigin>(initial?.origin ?? 'relay')
  const [query, setQuery] = useState('')
  const [scopeFilter, setScopeFilter] = useState('')
  const [area, setArea] = useState('')
  const [filter, setFilter] = useState<Filter>('active')
  const [selection, setSelection] = useState('')
  const [draft, setDraft] = useState<Draft | null>(initial ? { entry: initial } : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const memory = kind === 'memory'
  const entries = memory ? cfg.memories : instructionsFor(cfg)
  const suggestions = useMemo(() => {
    if (!memory) return []
    const seen = new Set(cfg.memories.map(guidanceKey))
    return reviews.flatMap(reviewLessons).filter((entry) => {
      const key = guidanceKey(entry)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [memory, cfg.memories, reviews])
  useEffect(() => { dialog.current?.showModal() }, [])

  const belonging = memory ? entries.filter((entry) => (entry.origin ?? 'custom') === tab) : entries
  const items: ListItem[] = [...belonging.map((entry) => ({ entry })),
    ...(memory && tab === 'relay' ? suggestions.map((entry) => ({ entry, suggested: true })) : [])]
  const scopeOptions = [...new Set([...scopes, ...items.map(({ entry }) => entry.scope)].filter(Boolean))].sort()
  const queryText = query.trim().toLowerCase()
  const shown = items.filter(({ entry, suggested }) =>
    (!scopeFilter || (scopeFilter === 'current' ? scopeMatches(entry.scope, scopes) : scopeFilter === 'global' ? !entry.scope : entry.scope === scopeFilter)) &&
    (!area || (entry.area ?? 'all') === area) &&
    (filter === 'archived' ? entry.archived : !entry.archived && (
      filter === 'active' || (filter === 'suggested' ? suggested : !suggested && entry.on === (filter === 'enabled')))) &&
    (!queryText || [entry.title, entry.text, entry.scope, entry.area, entry.source?.label, entry.source?.file].some((field) => field?.toLowerCase().includes(queryText))))
  const selected = shown.find(({ entry }) => entry.id === selection) ?? shown[0]
  const activeEntries = entries.filter((entry) => !entry.archived)
  const moveIndex = activeEntries.findIndex((entry) => entry.id === selected?.entry.id)
  const run = async (change: GuidanceChange, next?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onEdit(kind, change)
      if (next) {
        setSelection(next)
        setDraft(null)
        setQuery('')
        setScopeFilter('')
        setArea('')
        setFilter('active')
      }
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }
  const start = (multiple = false, template?: typeof instructionTemplates[number]) => {
    setError('')
    setDraft({ entry: {
      id: crypto.randomUUID(), text: template?.[1] ?? '', title: template?.[0], scope: memory ? scopes[0] ?? '' : '',
      origin: memory ? 'custom' : undefined, on: true
    }, multiple })
  }
  const stageSave = (drafts: ReviewGuidanceEntry[]) => {
    if (memory && drafts[0]?.origin !== tab) setTab(drafts[0]?.origin ?? 'custom')
    void run({ action: 'save', entries: drafts }, drafts[0]?.id)
  }
  const moveToCustom = (entry: ReviewGuidanceEntry) => {
    setTab('custom')
    setDraft({ entry: { ...entry, origin: 'custom' } })
  }
  const sourceReviewAvailable = (entry: ReviewGuidanceEntry) => onOpenReview && reviews.some((review) => review.id === entry.source?.reviewId) ? onOpenReview : undefined
  const relayCount = cfg.memories.filter((entry) => entry.origin === 'relay' && !entry.archived).length
  const customCount = cfg.memories.filter((entry) => entry.origin !== 'relay' && !entry.archived).length
  const selectedId = selected?.entry.id
  return <dialog className="cr-guidance-dialog" ref={dialog} aria-label={memory ? 'Review memory' : 'Review instructions'}
    onClose={close} onCancel={(e) => { if (busy) e.preventDefault() }} onKeyDown={(e) => e.stopPropagation()}>
    <header className="crg-header">
      <div><I n={memory ? 'brain' : 'sliders'} s={19} /><h2>{memory ? 'Review memory' : 'Review instructions'}</h2></div>
      <button className="ib" type="button" aria-label="Close guidance dialog" disabled={busy} onClick={() => dialog.current?.close()}><I n="x" /></button>
    </header>
    {memory && <div className="crg-tabs" role="group" aria-label="Memory type">
      {([['relay', 'Thunder memory', relayCount], ['custom', 'Custom memory', customCount]] as const).map(([key, label, count]) =>
        <button key={key} type="button" aria-pressed={tab === key} disabled={busy} onClick={() => {
          setTab(key); setDraft(null); setFilter('active'); setScopeFilter(''); setArea(''); setSelection(''); setError('')
        }}>{label}<span>{count}</span></button>)}
    </div>}
    <div className="crg-tools">
      <input className="inp" type="search" aria-label={memory ? 'Search memory' : 'Search instructions'} placeholder={memory ? 'Search memory' : 'Search instructions'} value={query} onChange={(e) => setQuery(e.target.value)} />
      <select className="inp" aria-label="Filter by repository" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
        <option value="">All scopes</option>{scopes.length > 0 && <option value="current">Current scope</option>}<option value="global">Global only</option>
        {scopeOptions.map((scope) => <option key={scope} value={scope}>{scope}</option>)}
      </select>
      <select className="inp" aria-label="Filter by code area" value={area} onChange={(e) => setArea(e.target.value)}>
        <option value="">Any code area</option><option value="all">All code entries</option><option value="frontend">Frontend</option><option value="backend">Backend</option>
      </select>
      <select className="inp" aria-label="Filter by status" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
        <option value="active">All current</option><option value="enabled">Enabled</option><option value="disabled">Disabled</option>
        {memory && tab === 'relay' && <option value="suggested">Suggested</option>}<option value="archived">Archived</option>
      </select>
    </div>
    <div className="crg-body">
      <div className="crg-list-pane">
        <div className="crg-list-actions">
          {(!memory || tab === 'custom') && <>
            <button type="button" className="btn sm" disabled={busy} onClick={() => start()}><I n="plus" s={13} />{memory ? 'Add memory' : 'Add instruction'}</button>
            <button type="button" className="btn gh sm" disabled={busy} onClick={() => start(true)}>Add multiple</button>
          </>}
          {memory && tab === 'relay' && <span>{suggestions.length} {suggestions.length === 1 ? 'suggestion' : 'suggestions'} from reviews</span>}
        </div>
        <ul className="crg-list scroll" aria-label={memory ? 'Memory entries' : 'Instruction entries'} onKeyDown={(e) => {
          const buttons = [...e.currentTarget.querySelectorAll('button')]
          const index = navigationIndex(e.key, buttons.indexOf(document.activeElement as HTMLButtonElement), buttons.length)
          if (index !== null) { e.preventDefault(); buttons[index]?.focus(); buttons[index]?.click() }
        }}>
          {shown.map(({ entry, suggested }) => <li key={entry.id}>
            <button type="button" aria-current={selectedId === entry.id ? true : undefined} disabled={busy} onClick={() => {
              setSelection(entry.id); setDraft(null); setError('')
            }}>
              <strong title={guidanceTitle(entry)}>{guidanceTitle(entry)}</strong>
              <small title={scopeLabel(entry)}>{scopeLabel(entry)} · {entry.archived ? 'Archived' : suggested ? 'Suggested' : entry.on ? 'Enabled' : 'Disabled'}</small>
            </button>
          </li>)}
          {!shown.length && <li className="crg-empty">{items.length ? 'No entries match these filters.' : memory && tab === 'relay' ? 'Lessons from completed reviews will appear here.' : 'No entries yet.'}</li>}
        </ul>
      </div>
      <div className="crg-detail scroll">
        {error && <p className="cr-error" role="alert">{error}</p>}
        {draft ? <GuidanceEditor key={draft.entry.id} kind={kind} draft={draft} scopes={scopes} known={entries} busy={busy}
          onCancel={() => { setDraft(null); setError('') }} onSave={stageSave} /> : selected ? <>
          <div className="crg-detail-head">
            {selected.entry.title && <h3>{selected.entry.title}</h3>}
            <span>{scopeLabel(selected.entry)}{selected.entry.area && ' · ' + areaLabel[selected.entry.area]}</span>
          </div>
          <div className="crg-detail-actions">
            {selected.suggested ? <button className="btn pr sm" type="button" disabled={busy} onClick={() =>
              void run({ action: 'save', entries: [selected.entry] }, selected.entry.id)}>Save lesson</button>
              : <button className="btn sm" type="button" disabled={busy} onClick={() => setDraft({ entry: selected.entry })}>Edit</button>}
            {!selected.suggested && !selected.entry.archived && <label className="crg-check">
              <input type="checkbox" aria-label="Use selected entry" checked={selected.entry.on} disabled={busy} onChange={(e) =>
                void run({ action: 'state', id: selected.entry.id, on: e.target.checked })} />Use in reviews
            </label>}
            <button className="ib sm" type="button" aria-label="Copy selected entry" title="Copy text" onClick={() =>
              void api.call('copyText', selected.entry.text).then(() => toast('Copied'), () => toast('Could not copy text'))}><I n="copy" s={14} /></button>
            {!selected.suggested && <button className="btn gh sm" type="button" disabled={busy} onClick={() =>
              void run({ action: 'state', id: selected.entry.id, archived: !selected.entry.archived })}>{selected.entry.archived ? 'Restore' : 'Archive'}</button>}
            {memory && !selected.suggested && !selected.entry.archived && selected.entry.origin === 'relay' && <button className="btn gh sm" type="button"
              disabled={busy} onClick={() => moveToCustom(selected.entry)}>Move to Custom memory</button>}
            {!memory && !selected.entry.archived && ([-1, 1] as const).map((direction) => <button className="ib sm" key={direction}
              type="button" aria-label={direction < 0 ? 'Move instruction up' : 'Move instruction down'} title={direction < 0 ? 'Move up' : 'Move down'}
              disabled={busy || moveIndex + direction < 0 || moveIndex + direction >= activeEntries.length}
              onClick={() => void run({ action: 'move', id: selected.entry.id, direction })}>{direction < 0 ? '↑' : '↓'}</button>)}
          </div>
          {selected.suggested && <p className="crg-note">Save this lesson, then enable it when it should inform future reviews.</p>}
          <div className="crg-text"><Markdown text={selected.entry.text} /></div>
          <SourceLinks entry={selected.entry} onOpenReview={sourceReviewAvailable(selected.entry)} />
        </> : null}
        {!memory && !draft && <details className="crg-templates" open={!entries.length || undefined}>
          <summary>Instruction templates</summary>
          <div>{instructionTemplates.map((template) => <button key={template[0]} type="button" className="btn gh sm" disabled={busy}
            onClick={() => start(false, template)}>+ {template[0]}</button>)}</div>
        </details>}
      </div>
    </div>
    {memory && <footer className="crg-footer">
      <label className="crg-check"><input type="checkbox" aria-label="Use review history" checked={cfg.useHistory} onChange={(e) =>
        onConfig({ useHistory: e.target.checked })} />Use review history</label>
      {tab === 'relay' && <label className="crg-check"><input type="checkbox" aria-label="Save Thunder lessons as disabled" checked={cfg.saveReviewLessons} disabled={!cfg.useHistory} onChange={(e) =>
        onConfig({ saveReviewLessons: e.target.checked })} />Auto-save lessons for approval</label>}
    </footer>}
  </dialog>
}
