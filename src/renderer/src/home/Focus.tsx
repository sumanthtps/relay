import { useState } from 'react'
import { FOCUS_FOR, focusName } from '../../../shared/focus'
import { I } from '../icons'
import { usePopover } from '../popover'
import { api, getState, safe, useStore } from '../store'

export const beginFocus = (minutes: number | null) => safe(api.call('startFocus', minutes, getState().later))
export const endFocus = () => safe(api.call('endFocus'))

export function FocusButton() {
  const focus = useStore((s) => s.focus)
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  if (focus) return <button type="button" className="btn gh" onClick={() => void endFocus()}><I n="focus" s={15} />End focus</button>
  return <span ref={ref} className="home-focus">
    <button type="button" className="btn gh" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="focus" s={15} />Focus</button>
    {open && <div className="pop" role="menu" aria-label="Hold questions for">
      <p>Hold questions for</p>
      {[...FOCUS_FOR, null].map((m) => <button key={m ?? 'open'} type="button" role="menuitem" onClick={() => { setOpen(false); void beginFocus(m) }}>{m ? focusName(m) : 'Until I end it'}</button>)}
    </div>}
  </span>
}
