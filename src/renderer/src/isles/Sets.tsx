import { useState } from 'react'
import type { InstructionSet } from '../../../core/codereview'
import { I } from '../icons'
import { toast, useKept } from '../store'
import { useRoom } from './ctx'
import { Tool } from './Notes'
import { Head, Item, Switch } from './Setup'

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
    <p>{cfg.sets.length ? 'The ones you turn on go with every review you start, until you turn them off.' : 'Save what reviewers should look for, once for each kind of change. Then choose which to send with a pull request.'}</p>
    {cfg.sets.map((s) => <Item key={s.id} title={<button type="button" className="isle-plain" title="Change it" onClick={() => { setEdit(s.id); setName(s.name); setText(s.text) }}>{s.name}</button>} sub={s.text.length > 140 ? `${s.text.slice(0, 140)}…` : s.text}>
      <Tool icon="trash" label={`Remove ${s.name}`} onClick={() => remove(s.id)} /><Switch on={picks.includes(s.id)} label={`Send ${s.name}`} flip={() => pick(picks.includes(s.id) ? picks.filter((x) => x !== s.id) : [...picks, s.id])} /></Item>)}
    <h4>{edit ? 'Change it' : 'New instructions'}</h4>
    <form onSubmit={(e) => { e.preventDefault(); save() }}>
      <input className="isle-find" aria-label="Name" placeholder="Name, such as Payments" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <textarea className="isle-area" rows={6} aria-label="Instructions" placeholder="What should reviewers look for?" maxLength={MOST} value={text} onChange={(e) => setText(e.target.value)} />
      {taken && <p role="alert">You already have instructions with this name.</p>}
      <div className="isle-row"><button className="btn sm pr" disabled={!label || !words || taken || !edit && cfg.sets.length >= 30}>{edit ? 'Save the change' : 'Save'}</button>{edit && <button type="button" className="btn gh sm" onClick={clear}>Cancel</button>}</div></form></>
}

export function SetsButton({ bar }: { bar?: boolean }) {
  const { cfg, picks, pane } = useRoom(), chosen = chosenSets(cfg.sets, picks)
  return <button type="button" className={bar ? 'isle-sets' : 'btn sm'} title={chosen.length ? `Sent with the review: ${chosen.map((s) => s.name).join(', ')}` : 'Choose saved instructions to send with the review'} aria-label={chosen.length ? `Instructions: ${chosen.map((s) => s.name).join(', ')}` : 'Choose instructions'} onClick={() => pane('sets')}><I n="note" s={14} /><span>{setsSay(chosen)}</span></button>
}
