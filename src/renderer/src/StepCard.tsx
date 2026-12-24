import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { StepStatus } from './Chat'
import { threadSteps } from '../../shared/steps'
import type { Plan } from '../../shared/types'

// The same three dots the sidebar shows for a working thread.
export const WorkDots = () => <span className="work work-dots" aria-hidden="true"><span className="sb-dot"><i /><i /><i /></span></span>

export const working = (p?: Plan): boolean => p?.status === 'running'

export function StepCard({ plan, at, line, id }: { plan: Plan; at: DOMRect; line?: string; id?: string }) {
  const card = useRef<HTMLDivElement>(null)
  const steps = threadSteps(plan)
  const key = JSON.stringify(steps)
  useLayoutEffect(() => {
    const el = card.current!
    const [w, h] = [el.offsetWidth, el.offsetHeight]
    const below = at.bottom + 6 + h <= innerHeight - 10
    el.style.left = Math.max(10, Math.min(at.left, innerWidth - w - 10)) + 'px'
    el.style.top = Math.max(10, below ? at.bottom + 6 : at.top - h - 6) + 'px'
    el.querySelector('.pc-ic.spin')?.scrollIntoView({ block: 'nearest' })
  }, [at, key])
  const app = document.querySelector('.app') ?? document.body
  return createPortal(
    <div ref={card} id={id} className="step-card" role="tooltip">
      {steps.length ? <ol>{steps.map((s, i) => <li key={i} className={`${s.status}${s.sub ? ' sub' : ''}`}><StepStatus status={s.status} /><span>{s.text}</span></li>)}</ol>
        : <ol><li className="running"><StepStatus status="running" /><span>{line || 'Working'}<small>No steps listed for this one</small></span></li></ol>}
    </div>, app)
}

// Shows a working thread's steps while the pointer rests on it, or while it has keyboard focus.
export function useSteps(plan: Plan | undefined, line?: string): { bind: Record<string, unknown>; card: ReactNode } {
  const [at, setAt] = useState<DOMRect | null>(null)
  const timer = useRef(0)
  const id = useId()
  const live = working(plan)
  const close = () => { clearTimeout(timer.current); setAt(null) }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { if (!live) close() }, [live])
  useEffect(() => {
    if (!at) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    addEventListener('keydown', key, true)
    addEventListener('wheel', close, { passive: true, capture: true })
    return () => { removeEventListener('keydown', key, true); removeEventListener('wheel', close, true) }
  }, [at])
  const open = (el: Element, wait: number) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setAt(el.getBoundingClientRect()), wait) }
  return {
    bind: live ? {
      onPointerEnter: (e: React.PointerEvent) => open(e.currentTarget, 220), onPointerLeave: close,
      onFocus: (e: React.FocusEvent) => { if (e.target.matches(':focus-visible')) open(e.currentTarget, 0) }, onBlur: close,
      'aria-describedby': at ? id : undefined
    } : {},
    card: live && plan && at ? <StepCard plan={plan} at={at} line={line} id={id} /> : null
  }
}
