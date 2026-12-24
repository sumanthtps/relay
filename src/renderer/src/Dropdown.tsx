import { navigationIndex } from './navigation'
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { I } from './icons'
import { usePopover } from './popover'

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
  compact,
  id: own,
  className = ''
}: {
  value: T
  options: Option<T>[]
  onChange: (v: T) => void
  label: string
  trigger?: ReactNode
  disabled?: boolean
  align?: 'left' | 'right'
  up?: boolean
  compact?: boolean
  // For a label elsewhere on the page.
  id?: string
  // `fill` takes the full width of its place.
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLSpanElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const id = useId()
  const filterable = options.length > 8
  const shown = useMemo(() => options.filter((o) => !q || `${o.label} ${o.hint ?? ''} ${o.group ?? ''}`.toLowerCase().includes(q.toLowerCase())), [options, q])
  const current = options.find((o) => o.value === value)

  const pref = usePopover(open, setOpen)
  const enabled = shown.flatMap((o, i) => o.disabled ? [] : [i])
  const activeIndex = enabled.includes(active) ? active : enabled[0] ?? -1
  useLayoutEffect(() => {
    if (!open) { setQ(''); return }
    setActive(options.findIndex(o => o.value === value))
  }, [open])
  useLayoutEffect(() => {
    if (!open) return
    const item = document.getElementById(id + '-' + activeIndex)
    if (filterable) root.current?.querySelector('input')?.focus()
    else (item ?? document.getElementById(id))?.focus({ preventScroll: true })
    item?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, filterable, id, q])

  const pick = (o: Option<T>) => {
    if (o.disabled) return
    onChange(o.value)
    setOpen(false)
    setQ('')
    btn.current?.focus()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setOpen(true)
      }
      return
    }
    if (e.key === 'Enter' || (!filterable && e.key === ' ')) {
      e.preventDefault()
      if (shown[activeIndex]) pick(shown[activeIndex])
    } else if (e.key === 'Tab') {
      btn.current?.focus()
      setOpen(false)
    } else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      const next = navigationIndex(e.key, enabled.indexOf(activeIndex), enabled.length)
      if (next !== null) { e.preventDefault(); setActive(enabled[next]) }
    } else if (!filterable && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // A letter goes to the next option that starts with it.
      const from = enabled.indexOf(activeIndex) + 1
      const hit = [...enabled.slice(from), ...enabled.slice(0, from)].find((i) => shown[i]!.label.toLowerCase().startsWith(e.key.toLowerCase()))
      if (hit !== undefined) { e.preventDefault(); setActive(hit) }
    }
  }

  let lastGroup: string | undefined
  return (
    <span className={`dd-root ${className}`} ref={(el) => { root.current = el; pref.current = el }} onKeyDown={onKey}>
      <button ref={btn} id={own} type="button" className={`dd ${compact ? 'dd-sm' : ''}`} aria-haspopup="listbox" aria-controls={open ? id : undefined} aria-expanded={open} aria-label={`${label}: ${current?.label ?? value}`} disabled={disabled} onClick={() => setOpen(!open)}>
        {trigger ?? (
          <>
            {current?.icon}
            <span className="dd-label">{current?.label ?? String(value)}</span>
            {!disabled && <I n="chev" s={12} w={2.2} style={{ opacity: 0.7 }} />}
          </>
        )}
      </button>
      {open && (
        <div className="pop dd-menu rise" style={{ [up ? 'bottom' : 'top']: 'calc(100% + 4px)', [align]: 0 }}>
          {filterable && (
            <input role="combobox" aria-autocomplete="list" aria-controls={id} aria-expanded="true"
              aria-activedescendant={activeIndex < 0 ? undefined : id + '-' + activeIndex} className="inp" style={{ height: 28, marginBottom: 4, fontSize: 13 }} placeholder="Filter…" value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} aria-label="Filter options" />
          )}
          <div role="listbox" id={id} tabIndex={-1} aria-label={label}>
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
                  className={i === activeIndex ? 'ck' : ''}
                  disabled={o.disabled}
                  id={id + '-' + i} tabIndex={-1}
                  onMouseMove={() => { if (!o.disabled && i !== activeIndex) setActive(i) }}
                  onClick={() => pick(o)}
                  title={o.hint}
                  style={{ opacity: o.disabled ? 0.5 : 1 }}
                >
                  {o.icon && <span className="dd-option-icon">{o.icon}</span>}
                  <span className="dd-option-label">{o.label}</span>
                  {o.right}
                  <span className="pop-check">{o.value === value && <I n="check" s={13} />}</span>
                </button>
              </div>
            )
          })}
          </div>
          {shown.length === 0 && <div role="status" className="empty" style={{ padding: 12 }}>No match</div>}
        </div>
      )}
    </span>
  )
}
