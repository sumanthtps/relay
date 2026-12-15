import { useState } from 'react'

const KEY = (k: string) => `relay:width:${k}`

export function usePanelWidth(key: string, def: number): [number, (w: number) => void] {
  const [w, setW] = useState(() => Number(localStorage.getItem(KEY(key))) || def)
  return [w, (v: number) => { setW(v); localStorage.setItem(KEY(key), String(Math.round(v))) }]
}

export function Resizer({ side, label, width, setWidth, min, max, def }: { side: 'left' | 'right'; label: string; width: number; setWidth: (w: number) => void; min: number; max: () => number; def: number }) {
  const clamp = (v: number) => Math.max(min, Math.min(Math.max(min, max()), v))
  const start = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const zoom = Number(document.body.style.zoom) || 1
    const x0 = e.clientX
    const w0 = width
    document.body.classList.add('resizing')
    const onMove = (m: MouseEvent) => {
      const dx = (m.clientX - x0) / zoom
      setWidth(clamp(side === 'right' ? w0 + dx : w0 - dx))
    }
    const onUp = () => {
      document.body.classList.remove('resizing')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 10
    const grow = side === 'right' ? 'ArrowRight' : 'ArrowLeft'
    const shrink = side === 'right' ? 'ArrowLeft' : 'ArrowRight'
    if (e.key === grow) { e.preventDefault(); setWidth(clamp(width + step)) }
    if (e.key === shrink) { e.preventDefault(); setWidth(clamp(width - step)) }
    if (e.key === 'Enter') { e.preventDefault(); setWidth(clamp(def)) }
  }
  return (
    <div
      className={`resizer ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={Math.round(max())}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onMouseDown={start}
      onDoubleClick={() => setWidth(clamp(def))}
      onKeyDown={onKey}
    />
  )
}
