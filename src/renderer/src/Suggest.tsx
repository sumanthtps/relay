import { useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { navigationIndex } from './navigation'
import { usePopover } from './popover'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'list'> & {
  value: string
  onChange: (value: string) => void
  options: string[]
  // Several values with commas between them: suggests for the one being typed.
  many?: boolean
  // Where a long list opens when nothing in it is chosen.
  from?: string
  onPick?: (value: string) => void
}

// A text field with suggestions under it. Anything can be typed.
export function Suggest({ value, onChange, options, many, from, onPick, onKeyDown, ...rest }: Props) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [active, setActive] = useState(-1)
  const id = useId()
  const box = useRef<HTMLSpanElement | null>(null)
  const parts = many ? value.split(',') : [value]
  const q = parts.at(-1)!.trim().toLowerCase()
  const used = many ? parts.slice(0, -1).map((p) => p.trim()) : []
  const shown = options.filter((o) => !used.includes(o) && (!typed && !many || o.toLowerCase().includes(q)) && !(many && o === parts.at(-1)!.trim()))
  const up = open && shown.length > 0
  const ref = usePopover(up, (v) => setOpen(v))
  const at = active < shown.length ? active : -1
  useLayoutEffect(() => { if (up && at >= 0) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' }) }, [up, at])
  // Opens with what is chosen in the middle.
  useLayoutEffect(() => {
    const row = up && document.getElementById(`${id}-${at >= 0 ? at : shown.indexOf(from ?? '')}`), list = row && row.closest('.pop')
    if (list) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
  }, [up])
  const show = () => { if (open) return; setTyped(false); setActive(many ? -1 : options.indexOf(value)); setOpen(true) }
  const pick = (o: string) => {
    const next = many ? [...used, o].join(', ') : o
    setOpen(false)
    onChange(next)
    onPick?.(next)
  }
  return <span ref={(el) => { box.current = el; ref.current = el }} className="suggest">
    <input {...rest} type="text" role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={up} aria-controls={up ? id : undefined} aria-activedescendant={up && at >= 0 ? `${id}-${at}` : undefined}
      value={value} onClick={show} onChange={(e) => { onChange(e.target.value); setTyped(true); setActive(-1); setOpen(true) }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (!up && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show(); return }
        if (up && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault()
          setActive(at < 0 ? e.key === 'ArrowDown' ? 0 : shown.length - 1 : navigationIndex(e.key, at, shown.length)!)
          return
        }
        if (up && at >= 0 && e.key === 'Enter') { e.preventDefault(); pick(shown[at]!); return }
        if (e.key === 'Enter') setOpen(false)
        onKeyDown?.(e)
      }} />
    {up && <div className="pop dd-menu" style={{ top: '100%', left: 0, minWidth: box.current?.offsetWidth }}>
      <div role="listbox" id={id} aria-label={rest['aria-label']}>{shown.map((o, i) => <button key={o} id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === at} className={i === at ? 'ck' : ''}
        onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== at) setActive(i) }} onClick={() => pick(o)}><span className="dd-option-label">{o}</span></button>)}</div>
    </div>}
  </span>
}
