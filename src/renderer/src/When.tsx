import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { I } from './icons'
import { usePopover } from './popover'
import { Suggest } from './Suggest'
import { addDays, addMonths, dayKey, dayOf, halfHours, monthDays, parseTime } from '../../shared/when'

const words = (key: string, how: Intl.DateTimeFormatOptions) => dayOf(key).toLocaleDateString(undefined, how)

// A day, picked from a month. `from` is where it opens when empty. `icon` shows only a calendar button.
export function DateField({ value, onChange, label, empty = 'Pick a day', from, icon, title }: { value: string; onChange: (day: string) => void; label: string; empty?: string; from?: string; icon?: boolean; title?: string }) {
  const [open, setOpen] = useState(false)
  const today = dayKey(new Date())
  const [at, setAt] = useState(value || today)
  const follow = useRef(true)
  const box = useRef<HTMLSpanElement | null>(null)
  const ref = usePopover(open, setOpen)
  // The keyboard goes with the day, but stays on the arrows when those were pressed.
  useLayoutEffect(() => { if (open && follow.current) box.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: true }) }, [open, at])
  const go = (day: string, focus = true) => { follow.current = focus; setAt(day) }
  const pick = (day: string) => { setOpen(false); box.current?.querySelector('button')?.focus({ preventScroll: true }); if (day !== value) onChange(day) }
  const said = value ? words(value, { day: 'numeric', month: 'short', ...(value.slice(0, 4) === today.slice(0, 4) ? { weekday: 'short' } : { year: 'numeric' }) }) : empty
  const days = monthDays(at)
  return <span ref={(el) => { box.current = el; ref.current = el }} className="when">
    <button type="button" className={icon ? 'ib' : `dd${value ? '' : ' none'}`} title={title ?? (icon ? label : undefined)} aria-label={icon ? label : `${label}: ${said}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => { go(value || from || today); setOpen(!open) }}>
      {icon ? <I n="scheduled" s={16} /> : <><span className="dd-label">{said}</span><I n="chev" s={12} w={2.2} style={{ opacity: 0.7 }} /></>}
    </button>
    {open && <div className="pop rise cal" role="dialog" aria-label={label} style={{ top: '100%', left: 0 }}>
      <div className="cal-top"><button type="button" aria-label="Month before" onClick={() => go(addMonths(at, -1), false)}><I n="back" s={14} /></button><strong aria-live="polite">{words(at, { month: 'long', year: 'numeric' })}</strong><button type="button" aria-label="Month after" onClick={() => go(addMonths(at, 1), false)}><I n="chevr" s={14} /></button></div>
      <div className="cal-days" onKeyDown={(e) => {
        const week = (dayOf(at).getDay() + 6) % 7
        const next = { ArrowLeft: () => addDays(at, -1), ArrowRight: () => addDays(at, 1), ArrowUp: () => addDays(at, -7), ArrowDown: () => addDays(at, 7), Home: () => addDays(at, -week), End: () => addDays(at, 6 - week), PageUp: () => addMonths(at, -1), PageDown: () => addMonths(at, 1) }[e.key]
        if (next) { e.preventDefault(); go(next()) }
      }}>
        {days.slice(0, 7).map((d) => <span key={d} aria-hidden="true">{words(d, { weekday: 'narrow' })}</span>)}
        {days.map((d) => <button key={d} type="button" data-day={d} tabIndex={d === at ? 0 : -1} aria-label={words(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} aria-pressed={d === value} aria-current={d === today ? 'date' : undefined}
          className={d.slice(0, 7) === at.slice(0, 7) ? undefined : 'out'} onClick={() => pick(d)}>{dayOf(d).getDate()}</button>)}
      </div>
      <div className="cal-end"><button type="button" onClick={() => pick(today)}>Today</button>{value && <button type="button" onClick={() => pick('')}>Clear</button>}</div>
    </div>}
  </span>
}

const show = (time: string) => { const [h, m] = time.split(':').map(Number); return new Date(2026, 0, 5, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }

// A time, typed or picked. Words that are not a time go back to what was there.
export function TimeField({ value, onChange, label, optional, disabled, title, className = 'inp' }: { value: string; onChange: (time: string) => void; label: string; optional?: boolean; disabled?: boolean; title?: string; className?: string }) {
  const [text, setText] = useState(value && show(value))
  useEffect(() => setText(value && show(value)), [value])
  const keep = (said: string) => {
    const time = said.trim() ? halfHours.find((t) => show(t) === said) ?? parseTime(said) : optional ? '' : null
    setText(time === null ? value && show(value) : time && show(time))
    if (time !== null && time !== value) onChange(time)
  }
  return <Suggest className={className} aria-label={label} title={title} placeholder="No time" disabled={disabled} value={text} onChange={setText} options={halfHours.map(show)} from={show('09:00')} onPick={keep} onBlur={() => keep(text)}
    onKeyDown={(e) => { if (e.key === 'Enter') keep(text) }} />
}
