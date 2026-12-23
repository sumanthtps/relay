import { useLayoutEffect, useRef } from 'react'
import { navigationIndex } from './navigation'

const CLOSE_OTHERS = 'relay:close-popovers'

// Top-layer popovers escape clipping by scrolling panes, including inside dialogs.
// Use actual viewport coordinates, accounting for the interface zoom.
function placePopup(popup: HTMLElement, anchor: HTMLElement) {
  const above = !!popup.style.bottom
  const right = !!popup.style.right || popup.classList.contains('txl-options')
  const tallest = 'tall' in popup.dataset ? 560 : 360
  popup.popover = 'manual'
  popup.showPopover()
  const position = () => {
    const zoom = Number(document.body.style.zoom) || 1
    const rect = anchor.getBoundingClientRect()
    const before = rect.top - 12
    const after = window.innerHeight - rect.bottom - 12
    const height = Math.min(popup.scrollHeight + 2, tallest) * zoom
    const up = above ? before >= height || before > after : after < height && before > after
    const left = right ? rect.right - popup.offsetWidth * zoom : rect.left
    popup.style.left = Math.max(6, Math.min(left, window.innerWidth - popup.offsetWidth * zoom - 6)) / zoom + 'px'
    popup.style.right = 'auto'
    popup.style.maxHeight = Math.max(72, Math.min(tallest, (up ? before : after) / zoom)) + 'px'
    popup.style.top = up ? 'auto' : (rect.bottom + 4) / zoom + 'px'
    popup.style.bottom = up ? (window.innerHeight - rect.top + 4) / zoom + 'px' : 'auto'
  }
  const observer = new ResizeObserver(position)
  observer.observe(popup)
  observer.observe(anchor)
  const onScroll = (e: Event) => { if (!popup.contains(e.target as Node)) position() }
  position()
  window.addEventListener('resize', position)
  document.addEventListener('scroll', onScroll, true)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', position)
    document.removeEventListener('scroll', onScroll, true)
    if (popup.matches(':popover-open')) popup.hidePopover()
  }
}

export function usePopover(open: boolean, setOpen: (v: boolean) => void) {
  const ref = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const root = ref.current
    if (!open || !root) return
    window.dispatchEvent(new Event(CLOSE_OTHERS))
    const popup = root.querySelector<HTMLElement>('.pop')
    const trigger = root.querySelector<HTMLButtonElement>('button[aria-expanded=true]') ?? root.querySelector('button')
    const cleanup = popup && trigger ? placePopup(popup, trigger) : null
    const list = popup?.querySelector('[role=listbox]') || popup?.matches('[role=listbox]')
    if (popup && !list) {
      const first = popup.querySelector<HTMLElement>('[aria-checked=true]:enabled') ?? popup.querySelector<HTMLElement>('button:enabled,input,textarea')
      first?.focus({ preventScroll: true })
      first?.scrollIntoView({ block: 'nearest' })
    }
    const close = () => setOpen(false)
    const outside = (e: Event) => { if (!root.contains(e.target as Node)) close() }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
        trigger?.focus()
      } else if (popup && !list && e.target instanceof HTMLButtonElement && popup.contains(e.target)) {
        const items = [...popup.querySelectorAll<HTMLButtonElement>('button:enabled')]
        const i = navigationIndex(e.key, items.indexOf(e.target), items.length)
        if (i !== null) {
          e.preventDefault()
          items[i]?.focus()
        }
      }
    }
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    window.addEventListener(CLOSE_OTHERS, close)
    return () => {
      document.removeEventListener('mousedown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
      window.removeEventListener(CLOSE_OTHERS, close)
      cleanup?.()
      if (popup?.contains(document.activeElement) && trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open])
  return ref
}
