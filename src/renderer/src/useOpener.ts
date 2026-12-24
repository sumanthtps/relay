import { useRef, type MouseEvent } from 'react'

// Remembers the button that opened an editor, so closing it gives the keyboard back. `first` stands in when that button is gone.
export function useOpener() {
  const first = useRef<HTMLButtonElement>(null), from = useRef<HTMLElement | null>(null)
  return {
    first,
    opened: (e: MouseEvent<HTMLElement>) => { from.current = e.currentTarget },
    back: () => (from.current?.isConnected ? from.current : first.current)?.focus()
  }
}
