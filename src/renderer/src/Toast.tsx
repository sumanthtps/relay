import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { set, useStore } from './store'
import { I } from './icons'

/** The app's message. With a window such as Settings open, only what is inside that window can be pressed, so it goes in there. */
export function Toast() {
  const text = useStore((s) => s.toast)
  const undo = useStore((s) => s.undo)
  const name = useStore((s) => s.undoName) ?? 'Undo'
  const keep = useStore((s) => s.settings?.popups === 'keep')
  const inside = useStore((s) => `${!!s.settingsOpen}${s.creator ?? ''}`)
  const [host, setHost] = useState<Element | null>(null)
  useLayoutEffect(() => { setHost([...document.querySelectorAll('dialog:modal')].at(-1) ?? null) }, [text, inside])
  if (!text) return null
  const card = <div key={text} ref={(el) => { if (el?.isConnected && !el.matches(':popover-open')) el.showPopover() }} popover="manual" className="toast rise" role="status" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
    <span style={{ flexGrow: 1 }}>{text}</span>
    {undo && <button type="button" className="btn gh" style={{ height: 24, padding: '0 6px', color: 'var(--ac)' }} onClick={() => { set({ toast: null, undo: undefined }); undo() }}>{name}</button>}
    {keep && <button type="button" className="ib" style={{ minWidth: 24, height: 24 }} aria-label="Dismiss" onClick={() => set({ toast: null })}><I n="x" s={14} /></button>}
  </div>
  return host ? createPortal(card, host) : card
}
