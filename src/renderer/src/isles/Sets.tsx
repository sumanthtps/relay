import { useState, type RefObject } from 'react'
import type { InstructionSet } from '../../../core/codereview'
import { I } from '../icons'
import { usePopover } from '../popover'
import { toast, useKept } from '../store'
import { useRoom } from './ctx'
import { Tool } from './Notes'
import { Head, Item } from './Setup'

export const chosenSets = (sets: InstructionSet[], ids: string[]) => sets.filter((s) => ids.includes(s.id))
export const setsSay = (chosen: InstructionSet[]) => chosen.length > 1 ? `${chosen.length} instructions` : chosen[0]?.name ?? 'Instructions'

const MOST = 6000
export function SetsPane() {
  const { cfg, setCfg, picks, pick } = useRoom()
  const [edit, setEdit] = useState<string | null>(null)
  const [name, setName] = useKept('set:name', ''), [text, setText] = useKept('set:text', '')
  const clear = () => { setEdit(null); setName(''); setText('') }
  const label = name.trim(), words = text.trim(), taken = cfg.sets.some((s) => s.id !== edit && s.name.toLowerCase() === label.toLowerCase())
  const save = () => {
    if (!label || !words || taken) return
    const row = { id: edit ?? crypto.randomUUID(), name: label, text: words }
    setCfg({ sets: edit && cfg.sets.some((s) => s.id === edit) ? cfg.sets.map((s) => s.id === edit ? row : s) : [...cfg.sets, row] })
    if (!edit) pick([...picks, row.id])
    clear()
  }
  const remove = (id: string) => { const all = cfg.sets; setCfg({ sets: all.filter((s) => s.id !== id) }); if (edit === id) clear(); toast('Removed', () => setCfg({ sets: all })) }
  return <><Head title="Review instructions" />
    <p>{cfg.sets.length ? 'The ones you tick go with every review you start, until you untick them.' : 'Save what reviewers should look for, once for each kind of change. Then choose which to send with a pull request.'}</p>
    {cfg.sets.map((s) => <Item key={s.id} lead={<input type="checkbox" aria-label={`Send ${s.name}`} checked={picks.includes(s.id)} onChange={() => pick(flipped(picks, s.id))} />} title={<button type="button" className="isle-plain" title="Change it" onClick={() => { setEdit(s.id); setName(s.name); setText(s.text) }}>{s.name}</button>} sub={s.text.length > 140 ? `${s.text.slice(0, 140)}…` : s.text}>
      <Tool icon="trash" label={`Remove ${s.name}`} onClick={() => remove(s.id)} /></Item>)}
    <h4>{edit ? 'Change it' : 'New instructions'}</h4>
    <form onSubmit={(e) => { e.preventDefault(); save() }}>
      <input className="isle-find" aria-label="Name" placeholder="Name, such as Payments" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <textarea className="isle-area" rows={6} aria-label="Instructions" placeholder="What should reviewers look for?" maxLength={MOST} value={text} onChange={(e) => setText(e.target.value)} />
      {taken && <p role="alert">You already have instructions with this name.</p>}
      <div className="isle-row"><button className="btn sm pr" disabled={!label || !words || taken || !edit && cfg.sets.length >= 30}>{edit ? 'Save the change' : 'Save'}</button>{edit && <button type="button" className="btn gh sm" onClick={clear}>Cancel</button>}</div></form></>
}

const flipped = (picks: string[], id: string) => picks.includes(id) ? picks.filter((x) => x !== id) : [...picks, id]

// Where a review is started: tick the saved instructions that go with it.
export function SetsButton({ bar }: { bar?: boolean }) {
  const { cfg, picks, pick, pane } = useRoom(), chosen = chosenSets(cfg.sets, picks), names = chosen.map((s) => s.name).join(', ')
  const [open, setOpen] = useState(false)
  const root = usePopover(open, setOpen)
  return <span className="isle-ticks" ref={root as RefObject<HTMLSpanElement>}>
    <button type="button" className={bar ? 'isle-sets' : 'btn sm'} title={names ? `Sent with the review: ${names}` : 'Choose saved instructions to send with the review'} aria-label={names ? `Instructions: ${names}` : 'Choose instructions'} aria-haspopup={cfg.sets.length ? 'dialog' : undefined} aria-expanded={cfg.sets.length ? open : undefined} onClick={() => cfg.sets.length ? setOpen(!open) : pane('sets')}><I n="note" s={14} /><span>{setsSay(chosen)}</span></button>
    {open && <div className="pop" role="group" aria-label="Instructions to send">
      {cfg.sets.map((s) => <label key={s.id} className="isle-tick" title={s.text.slice(0, 300)}><input type="checkbox" checked={picks.includes(s.id)} onChange={() => pick(flipped(picks, s.id))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pick(flipped(picks, s.id)) } }} />{s.name}</label>)}
      <button type="button" onClick={() => { setOpen(false); pane('sets') }}><I n="plus" s={14} />Add or change instructions</button></div>}</span>
}
