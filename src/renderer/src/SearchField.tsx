import { useRef } from 'react'
import { I } from './icons'

export function SearchField({ label, value, onChange, autoFocus }: {
  label: string
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="inline-search">
      <I n="search" s={15} />
      <input ref={input} className="inp" type="text" aria-label={label} placeholder={label} value={value} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !value || e.nativeEvent.isComposing) return
          e.preventDefault()
          e.stopPropagation()
          onChange('')
        }} />
      {value && <button type="button" className="ib sm" aria-label="Clear search" title="Clear search" onClick={() => { onChange(''); input.current?.focus() }}><I n="x" s={14} /></button>}
    </div>
  )
}
