import type { EngineId, EngineStatus, LimitWindow, Plan } from './types'
import { canMerge } from './threadState'

const MIN = 60_000, HOUR = 60 * MIN
// What is left this close to a reset would be lost, so it is free to use.
export const LAST_HOUR = HOUR
export const LAST_DAY = 12 * HOUR
export const KEEPS = [10, 25, 50] as const

export interface LaterJob {
  id: string
  title: string
  prompt: string
  projectId: string | null
  // Null takes whichever plan has some left first.
  model: string | null
  at: number
  state: 'waiting' | 'running' | 'done' | 'failed'
  sessionId: string | null
  planId?: string | null
  ranAt?: number
  says?: string
}
export interface LaterPrefs { on: boolean; keep: number }
export interface Spare {
  engine: EngineId
  ready: boolean
  // How much is left in the limit that resets first, and when it does.
  left: number | null
  resetsAt: number | null
  // When it may start, if what is left stays as it is.
  from: number | null
  why: 'ready' | 'soon' | 'low' | 'weekly' | 'unknown' | 'out'
}
export interface Later { jobs: LaterJob[]; prefs: LaterPrefs; spare: Spare[] }

const isWeek = (w: LimitWindow) => (w.windowMins ?? (w.label.startsWith('Weekly') ? 10080 : 300)) > 24 * 60
const known = (w: LimitWindow | undefined, now: number): w is LimitWindow & { resetsAt: number } => !!w?.resetsAt && !w.resetGuessed && w.resetsAt > now
const left = (w: LimitWindow) => Math.max(0, Math.round(100 - w.usedPercent))

// Whether a plan has something over that its reset would take away. `fast` means the week runs out early at this pace.
export function spareOf(st: Pick<EngineStatus, 'engine' | 'signedIn' | 'state' | 'windows' | 'credits'>, keep: number, now: number, fast = false): Spare {
  const say = (why: Spare['why'], w?: LimitWindow, from: number | null = null): Spare => ({ engine: st.engine, ready: why === 'ready', left: w ? left(w) : null, resetsAt: w?.resetsAt ?? null, from, why })
  if (!st.signedIn || st.state !== 'available' && st.state !== 'near_limit' || st.credits?.using) return say('out')
  // A limit for one model alone, such as "Weekly Opus", says nothing about the others.
  const week = st.windows.find((w) => isWeek(w) && w.label === 'Weekly') ?? st.windows.find((w) => isWeek(w) && !w.label.startsWith('Weekly '))
  const short = st.windows.find((w) => !isWeek(w))
  const weekEnds = known(week, now) && week.resetsAt - now <= LAST_DAY
  if (week && !weekEnds && (left(week) < keep || fast)) return say('weekly', week)
  if (weekEnds && left(week!) < 10) return say('weekly', week)
  // Work that starts in the last minutes would mostly run after the reset.
  const open = (w: { resetsAt: number }) => w.resetsAt - now >= 5 * MIN
  if (weekEnds && left(week!) >= keep && open(week as { resetsAt: number }) && (!short || left(short) >= keep)) return say('ready', week)
  if (!known(short, now)) return known(week, now) && !short ? say(left(week) < keep ? 'low' : 'soon', week, week.resetsAt - LAST_DAY) : say('unknown')
  if (left(short) < keep) return say('low', short)
  return short.resetsAt - now <= LAST_HOUR ? open(short) ? say('ready', short) : say('soon', short) : say('soon', short, short.resetsAt - LAST_HOUR)
}

// What became of work that was done in a copy of the project.
export function planResult(p: Plan): string {
  if (p.mergedAt) return 'Merged'
  if (p.waitUntil) return 'Reached the limit. It carries on after the reset.'
  if (p.status === 'draft' || p.status === 'paused') return 'Waiting for you'
  if (p.status === 'cancelled') return 'Stopped'
  if (p.checks?.state === 'running') return 'Running its checks'
  if (p.status === 'running' || p.status === 'approved') return 'Running'
  const n = p.diff?.files.length ?? 0, files = `${n} ${n === 1 ? 'file' : 'files'}`
  if (p.status === 'failed') return n ? `Did not finish · ${files} changed` : 'Did not finish'
  if (!n) return 'Nothing to change'
  const checks = p.checks?.state
  if (checks === 'failed') return `${files} changed · a check fails`
  const tested = checks === 'passed' ? 'checks passed' : 'not tested'
  return `${canMerge(p) ? 'Ready to merge' : 'Changed'} · ${files} · ${tested}`
}
