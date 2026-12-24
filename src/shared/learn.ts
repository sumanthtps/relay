import { JOBS, type JobId } from './jobModels'
import type { SubtaskKind } from './types'

// Auto compares models only on work they have already done on this Mac. It asks before it uses what it found.
export const LEARN_MIN = 10
const LOOK_BACK = 30
const LESS = 0.75
export const LEARN_DAYS = 90

export type LearnGroup = JobId | `${JobId}-hard`
export interface Outcome { group: string; model: string; ok: boolean; usd: number }
export interface LearnAsk { group: LearnGroup; name: string; model: string; over: string; tries: number; finished: number; overTries: number; overFinished: number; less: number }
export interface LearnView { on: boolean; count: number; choices: { group: LearnGroup; name: string; model: string }[]; ask: LearnAsk | null }

const HARD: Record<JobId, string> = { quick: 'Harder questions', edits: 'Harder edits', bugs: 'Hard bugs', review: 'Harder reviews' }
export const groupName = (g: LearnGroup): string => {
  const job = JOBS.find((j) => j.id === g.replace(/-hard$/, ''))!
  return g.endsWith('-hard') ? HARD[job.id] : job.id === 'bugs' ? 'Smaller bugs' : job.name
}
// Hard steps are counted apart, so a model that only gets easy ones does not look better than it is.
export function groupOf(kind: SubtaskKind, difficulty: number): LearnGroup | null {
  const job = JOBS.find((j) => (j.kinds as readonly SubtaskKind[]).includes(kind))
  return job ? difficulty >= 4 ? `${job.id}-hard` : job.id : null
}

export interface ModelRecord { tries: number; finished: number; rate: number; cost: number }
// What one finished piece of work cost, counting the tries that failed. Newest first.
export function recordOf(list: Outcome[], group: string, model: string): ModelRecord {
  const mine = list.filter((o) => o.group === group && o.model === model).slice(0, LOOK_BACK)
  const finished = mine.filter((o) => o.ok).length
  return { tries: mine.length, finished, rate: mine.length ? finished / mine.length : 0, cost: finished ? mine.reduce((n, o) => n + o.usd, 0) / finished : Infinity }
}

// A model that finishes as much for clearly less, or null while there is too little to go on.
export function findBetter(list: Outcome[], group: LearnGroup, current: string, models: string[], refused: (model: string, tries: number) => boolean): LearnAsk | null {
  const now = recordOf(list, group, current)
  if (now.tries < LEARN_MIN || now.cost === Infinity || now.cost <= 0) return null
  const best = models.filter((m) => m !== current).map((model) => ({ model, ...recordOf(list, group, model) }))
    .filter((r) => r.tries >= LEARN_MIN && r.rate >= now.rate && r.cost <= now.cost * LESS)
    .filter((r) => !refused(r.model, list.filter((o) => o.group === group && o.model === r.model).length))
    .sort((a, b) => a.cost - b.cost)[0]
  if (!best) return null
  return { group, name: groupName(group), model: best.model, over: current, tries: best.tries, finished: best.finished, overTries: now.tries, overFinished: now.finished, less: Math.round((1 - best.cost / now.cost) * 20) * 5 }
}
