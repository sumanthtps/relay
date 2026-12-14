import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { I } from './icons'

export interface Option<T extends string | number> {
  value: T
  label: string
  hint?: string
  group?: string
  icon?: ReactNode
  right?: ReactNode
  disabled?: boolean
}

export function Dropdown<T extends string | number>({
  value,
  options,
  onChange,
  label,
  trigger,
  disabled,
  align = 'left',
  up,
  width,
  compact
}: {
  value: T
  options: Option<T>[]
  onChange: (v: T) => void
  label: string
  trigger?: ReactNode
  disabled?: boolean
  align?: 'left' | 'right'
  up?: boolean
  width?: number
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLSpanElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const [dropUp, setDropUp] = useState(!!up)
  const filterable = options.length > 8
  const shown = useMemo(() => options.filter((o) => !q || `${o.label} ${o.hint ?? ''} ${o.group ?? ''}`.toLowerCase().includes(q.toLowerCase())), [options, q])
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const r = btn.current?.getBoundingClientRect()
    if (up === undefined && r) setDropUp(window.innerHeight - r.bottom < 320 && r.top > 320)
    setActive(Math.max(0, shown.findIndex((o) => o.value === value)))
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const pick = (o: Option<T>) => {
    if (o.disabled) return
    onChange(o.value)
    setOpen(false)
    setQ('')
    btn.current?.focus()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      btn.current?.focus()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(shown.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (shown[active]) pick(shown[active])
    } else if (e.key === 'Tab') setOpen(false)
  }

  let lastGroup: string | undefined
  return (
    <span ref={root} style={{ position: 'relative', display: 'inline-flex' }} onKeyDown={onKey}>
      <button ref={btn} type="button" className={`dd ${compact ? 'dd-sm' : ''}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current?.label ?? value}`} disabled={disabled} onClick={() => setOpen(!open)}>
        {trigger ?? (
          <>
            {current?.icon}
            <span className="dd-label">{current?.label ?? String(value)}</span>
            {!disabled && <I n="chev" s={12} w={2.2} style={{ opacity: 0.7 }} />}
          </>
        )}
      </button>
      {open && (
        <div className="pop rise" role="listbox" aria-label={label} style={{ [dropUp ? 'bottom' : 'top']: 'calc(100% + 4px)', [align]: 0, minWidth: width ?? 220 }}>
          {filterable && (
            <input autoFocus className="inp" style={{ height: 30, marginBottom: 4 }} placeholder="Filter…" value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} aria-label="Filter options" />
          )}
          {shown.map((o, i) => {
            const header = o.group && o.group !== lastGroup ? o.group : null
            lastGroup = o.group
            return (
              <div key={String(o.value)}>
                {header && <div className="ph">{header}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  className={i === active ? 'ck' : ''}
                  disabled={o.disabled}
                  autoFocus={!filterable && i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o)}
                  style={{ alignItems: o.hint ? 'flex-start' : 'center', padding: o.hint ? '6px 10px' : undefined, opacity: o.disabled ? 0.5 : 1 }}
                >
                  {o.icon && <span style={{ display: 'inline-flex', marginTop: o.hint ? 2 : 0 }}>{o.icon}</span>}
                  <span style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0 }}>
                    <span>{o.label}</span>
                    {o.hint && <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{o.hint}</span>}
                  </span>
                  {o.right}
                  <span style={{ width: 14, display: 'inline-flex' }}>{o.value === value && <I n="check" s={13} />}</span>
                </button>
              </div>
            )
          })}
          {shown.length === 0 && <div className="empty" style={{ padding: 12 }}>No match</div>}
        </div>
      )}
    </span>
  )
}
