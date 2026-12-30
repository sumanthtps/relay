import { useLayoutEffect, useRef } from 'react'
import { navigationIndex } from './navigation'

// Everything open that a press outside closes, the newest last.
interface Layer {
  el: () => Element | null
  holds: (n: Element) => boolean
  close: () => void
  // Takes the keyboard after Escape.
  back?: () => HTMLElement | null | undefined
  // Also closes when the keyboard moves elsewhere or the window is left.
  leaves?: boolean
  // Takes up room in the page, so it closes once the press is over. Sooner, what was pressed would move away.
  late?: boolean
}
const layers: Layer[] = []

// From the top down, stopping at the one that was pressed.
function outsideOf(target: Element | null): Layer[] {
  const out: Layer[] = []
  for (const l of [...layers].reverse()) {
    if (target && l.holds(target)) break
    out.push(l)
  }
  return out
}
const shut = (list: Layer[]) => { for (const l of list) if (layers.includes(l)) l.close() }
const elementOf = (e: Event) => e.target instanceof Element ? e.target : null

let waiting: Layer[] = []
const onDown = (e: Event) => {
  const out = outsideOf(elementOf(e))
  waiting = out.filter((l) => l.late)
  shut(out.filter((l) => !l.late))
}
const onUp = () => { const list = waiting; waiting = []; if (list.length) setTimeout(() => shut(list)) }
// A press on plain words moves the keyboard to the panel around them, which is not leaving.
const onFocus = (e: Event) => shut(outsideOf(elementOf(e)).filter((l) => l.leaves && !elementOf(e)?.contains(l.el())))
// A press in a framed file never reaches this page. The keyboard moving into it does.
const onBlur = () => shut(outsideOf(null).filter((l) => l.leaves || document.activeElement instanceof HTMLIFrameElement))
const onEscape = (e: KeyboardEvent) => {
  const top = layers.at(-1)
  if (e.key !== 'Escape' || e.isComposing || !top) return
  // A dialog opened over it goes first.
  const dialog = document.activeElement?.closest('dialog[open]')
  if (dialog && !dialog.contains(top.el())) return
  e.preventDefault()
  e.stopPropagation()
  const back = top.back?.()
  top.close()
  back?.focus({ preventScroll: true })
}
let stopPage: (() => void) | undefined

function addLayer(l: Layer): () => void {
  if (!layers.length) {
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('focusin', onFocus)
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onEscape, true)
    // The web page beside the chat is a view of its own.
    stopPage = window.relay?.on(({ type }) => { if (type === 'web-press') shut(outsideOf(null)) })
    // macOS keeps presses on the window's drag areas to itself, so they are ordinary page until everything is closed.
    document.documentElement.classList.add('layered')
  }
  layers.push(l)
  return () => {
    layers.splice(layers.indexOf(l), 1)
    if (layers.length) return
    window.removeEventListener('pointerdown', onDown, true)
    window.removeEventListener('focusin', onFocus)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('keydown', onEscape, true)
    stopPage?.()
    document.documentElement.classList.remove('layered')
  }
}

// For anything that opens without usePopover: closes it on a press outside, or on Escape.
export function useAway(open: boolean, layer: Layer) {
  const now = useRef(layer)
  now.current = layer
  useLayoutEffect(() => open ? addLayer({
    el: () => now.current.el(), holds: (n) => now.current.holds(n), close: () => now.current.close(), back: () => now.current.back?.(), late: layer.late
  }) : undefined, [open])
}

// Top-layer popovers escape clipping by scrolling panes, including inside dialogs.
// Use actual viewport coordinates, accounting for the interface zoom.
function placePopup(popup: HTMLElement, anchor: HTMLElement) {
  const above = !!popup.style.bottom
  const right = !!popup.style.right || popup.classList.contains('shelf-options')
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
    shut(outsideOf(root).filter((l) => l.leaves))
    const popup = root.querySelector<HTMLElement>('.pop')
    const trigger = root.querySelector<HTMLButtonElement | HTMLInputElement>(':is(button,input)[aria-expanded=true]') ?? root.querySelector('button')
    const cleanup = popup && trigger ? placePopup(popup, trigger) : null
    // A press on an empty part keeps the keyboard in the menu, not on a panel around it, which would count as leaving.
    if (popup && popup.tabIndex < 0) popup.tabIndex = -1
    const list = popup?.querySelector('[role=listbox]') || popup?.matches('[role=listbox]')
    if (popup && !list) {
      const first = popup.querySelector<HTMLElement>('[aria-checked=true]:enabled') ?? popup.querySelector<HTMLElement>('button:enabled,input,textarea')
      first?.focus({ preventScroll: true })
      first?.scrollIntoView({ block: 'nearest' })
    }
    const close = () => setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      if (popup && !list && e.target instanceof HTMLButtonElement && popup.contains(e.target)) {
        const items = [...popup.querySelectorAll<HTMLButtonElement>('button:enabled')]
        const i = navigationIndex(e.key, items.indexOf(e.target), items.length)
        if (i !== null) {
          e.preventDefault()
          items[i]?.focus()
        }
      }
    }
    // Looked up each time, because a menu can swap itself for another, like Share.
    // The words of a label are part of the button they name.
    const names = () => [...trigger?.labels ?? []]
    const holds = (n: Element) => root.contains(n) && (!popup || !!trigger?.contains(n) || !!n.closest('.pop')) || names().some((l) => l.contains(n))
    // Inside a label, a press on an empty part of the menu would press the button again.
    const still = (e: Event) => { if (names().length && e.target instanceof Element && e.target.closest('.pop') && !e.target.closest('button,input,textarea,a,.pop label')) e.preventDefault() }
    root.addEventListener('click', still)
    const drop = addLayer({ el: () => root, holds, close, back: () => trigger, leaves: true })
    document.addEventListener('keydown', onKey)
    return () => {
      drop()
      root.removeEventListener('click', still)
      document.removeEventListener('keydown', onKey)
      cleanup?.()
      if (popup?.contains(document.activeElement) && trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open])
  return ref
}
