import { useLayoutEffect, useRef, type ReactNode } from 'react'

// The native modal stack makes the page inert and returns focus to the opener,
// including when a second dialog is opened from Settings.
export function Modal({ label, close, children, search }: {
  label: string
  close: () => void
  children: ReactNode
  search?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className={search ? 'modal-bg search-modal' : 'modal-bg'} aria-label={label}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      {children}
    </dialog>
  )
}
