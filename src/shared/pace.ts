import type { EngineId } from './types'

export interface Reading { used: number; at: number }
export interface WindowPace {
  engine: EngineId
  label: string
  used: number
  resetsAt: number | null
  // When it runs out at this pace. Null when it lasts until the reset, or when there is too little to go on.
  out: number | null
  known: boolean
}

const minute = 60_000
// The 5-hour limit follows the last hour. One busy hour says little about a week, so that one follows the last day.
export const paceSpan = (label: string) => (label.startsWith('Weekly') ? 24 * 60 : 60) * minute
const settle = (label: string) => (label.startsWith('Weekly') ? 3 * 60 : 10) * minute

export function pace(engine: EngineId, label: string, readings: Reading[], used: number, resetsAt: number | null, now: number): WindowPace {
  const row = { engine, label, used, resetsAt, out: null, known: false }
  if (used >= 100) return { ...row, out: now, known: true }
  const sorted = readings.filter((r) => r.at <= now).sort((a, b) => a.at - b.at)
  // A drop means the limit was reset, so only what came after it counts.
  let from = 0
  for (let i = 1; i < sorted.length; i++) if (sorted[i].used < sorted[i - 1].used - 1) from = i
  const since = sorted.slice(from), start = now - paceSpan(label)
  // The last reading before the span still tells where the span began.
  const before = since.findLast((r) => r.at <= start)
  const first = before ? { used: before.used, at: start } : since[0]
  if (!first || now - first.at < settle(label)) return row
  const grown = used - first.used
  if (grown <= 0) return { ...row, known: true }
  const out = now + (100 - used) / grown * (now - first.at)
  return { ...row, known: true, out: resetsAt && out >= resetsAt ? null : Math.round(out) }
}

export const firstOut = (list: WindowPace[]) => list.reduce<WindowPace | null>((a, b) => (b.out !== null && (!a || b.out < a.out!) ? b : a), null)
