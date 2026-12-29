import { useEffect, useMemo, useState } from 'react'
import { holds } from '../../shared/focus'
import { needs, type Need } from '../../shared/sidebar'
import { useStore } from './store'

export function useNow(every = 30000): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(t)
  }, [every])
  return now
}

// Everything that waits, also what focus time holds back.
function useAll(): Need[] {
  const now = useNow()
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const plans = useStore((s) => s.plans)
  const approvals = useStore((s) => s.approvals)
  const reviews = useStore((s) => s.reviewAsks)
  const tickets = useStore((s) => s.tickets)
  const later = useStore((s) => s.later)
  const metas = useStore((s) => s.projectMeta)
  return useMemo(() => needs({ projects, sessions, plans, approvals, reviews, tickets, later, now: Math.max(now, Date.now()) }).filter((n) => !n.projectId || !metas[n.projectId]?.archived),
    [now, projects, sessions, plans, approvals, reviews, tickets, later, metas])
}

export function useNeeds(): Need[] {
  const all = useAll(), focus = useStore((s) => s.focus)
  return useMemo(() => focus ? all.filter((n) => !holds(focus, n)) : all, [all, focus])
}

export function useHeld(): number {
  const all = useAll(), focus = useStore((s) => s.focus)
  return all.filter((n) => holds(focus, n)).length
}
