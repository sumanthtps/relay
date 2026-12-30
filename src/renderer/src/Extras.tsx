import { useState } from 'react'
import { I } from './icons'
import { api, safe } from './store'
import type { Extra } from '../../shared/extras'
import type { Plan } from '../../shared/types'
import './extras.css'

const SHOWN = 3

function Row({ plan, x }: { plan: Plan; x: Extra }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const settle = async (undo: boolean) => { setBusy(true); await safe(api.call('settleExtra', plan.id, x.key, undo)); setBusy(false) }
  return <li>
    <button type="button" className="ex-what" aria-expanded={open} title={x.file} onClick={() => setOpen(!open)}><I n="chev" s={13} /><span>{x.why}<small>{x.file.split('/').pop()}{x.line ? `, line ${x.line}` : ''}</small></span></button>
    <button type="button" className="btn sm" disabled={busy} onClick={() => void settle(true)}>Undo</button>
    <button type="button" className="btn gh sm" disabled={busy} onClick={() => void settle(false)}>Keep</button>
    {open && <pre tabIndex={0} aria-label={`Changes in ${x.file}`}>{x.text.split('\n').map((l, i) => <span key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : undefined}>{l || ' '}</span>)}</pre>}
  </li>
}

// The parts of a thread's changes that nobody asked for, each kept or undone by itself.
export function Extras({ plan }: { plan: Plan }) {
  const [all, setAll] = useState(false)
  const list = plan.extras ?? []
  if (!list.length || plan.mergedAt || plan.status === 'running') return null
  return <div className="extras" role="group" aria-label="Changes you didn’t ask for">
    <h4>You didn’t ask for {list.length === 1 ? 'this' : 'these'}</h4>
    <ul>{(all ? list : list.slice(0, SHOWN)).map((x) => <Row key={x.key} plan={plan} x={x} />)}</ul>
    {!all && list.length > SHOWN && <button type="button" className="btn gh sm" onClick={() => setAll(true)}>{list.length - SHOWN} more</button>}
  </div>
}
