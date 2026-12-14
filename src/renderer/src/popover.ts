import { useEffect, useRef } from 'react'

const CLOSE_OTHERS = 'relay:close-popovers'
let seq = 0

export function usePopover(open: boolean, setOpen: (v: boolean) => void) {
  const ref = useRef<HTMLElement | null>(null)
  const id = useRef(++seq)
  useEffect(() => {
    if (!open) return
    window.dispatchEvent(new CustomEvent(CLOSE_OTHERS, { detail: id.current }))
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onBlur = () => setOpen(false)
    const onOther = (e: Event) => {
      if ((e as CustomEvent).detail !== id.current) setOpen(false)
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('blur', onBlur)
    window.addEventListener(CLOSE_OTHERS, onOther)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener(CLOSE_OTHERS, onOther)
    }
  }, [open])
  return ref
}
