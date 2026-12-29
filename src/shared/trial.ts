import type { EngineId } from './types'

export type Better = 'old' | 'new' | 'same'
export interface TrialAnswer { text: string; seconds: number | null; usd: number | null }
export interface PastTask { id: string; ask: string; model: string; engine: EngineId; at: number; old: TrialAnswer }
export interface TrialTask extends PastTask {
  state: 'waiting' | 'running' | 'comparing' | 'done' | 'failed'
  now?: TrialAnswer
  better?: Better
  why?: string
  // The person's own choice, which wins over the comparison.
  mine?: Better
  error?: string
}
export interface Trial {
  id: string
  at: number
  model: string
  engine: EngineId
  // The skill being tried, as it is typed.
  skill: string | null
  judge: string
  state: 'running' | 'done' | 'stopped'
  note?: string
  tasks: TrialTask[]
}
export interface TrialPick { taskIds: string[]; model: string | null; skill: string | null }
// Shares of each plan's 5-hour limit, in percent.
export interface TrialCost { runs: number; plans: { engine: EngineId; low: number; high: number }[]; judge: string }

export const verdict = (t: TrialTask): Better | undefined => t.mine ?? t.better
const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`

export function trialSummary(t: Trial, name: string): { title: string; sub: string } {
  const done = t.tasks.filter((x) => x.state === 'done'), judged = done.filter(verdict)
  const count = (b: Better) => judged.filter((x) => verdict(x) === b).length
  const better = count('new'), worse = count('old')
  const title = t.state === 'running' ? `Testing ${name}` : !judged.length ? 'Nothing to compare'
    : better === worse ? `${name} did about as well` : better > worse ? `${name} did better` : `${name} did worse`
  const both = done.filter((x) => x.now?.usd != null && x.old.usd != null), timed = done.filter((x) => x.now?.seconds != null && x.old.seconds != null)
  const ratio = (of: TrialTask[], k: 'usd' | 'seconds') => { const old = of.reduce((s, x) => s + x.old[k]!, 0); return old > 0 ? of.reduce((s, x) => s + x.now![k]!, 0) / old : null }
  const times = (r: number | null, more: string, less: string) => r === null || (r > 0.85 && r < 1.18) ? null : r > 1 ? `${r < 10 ? r.toFixed(1) : Math.round(r)} times ${more}` : `${Math.round((1 - r) * 100)}% ${less}`
  const facts = [
    judged.length ? `Better on ${better}, the same on ${count('same')}, worse on ${worse}` : null,
    times(ratio(both, 'usd'), 'the cost', 'cheaper'), times(ratio(timed, 'seconds'), 'as long', 'quicker')
  ].filter(Boolean)
  return { title, sub: `${facts.length ? `${facts.join(', ')}. ` : ''}${t.state === 'running' ? `${n(done.length, 'task')} of ${t.tasks.length} finished.` : judged.length ? `${n(judged.length, 'task')} ${judged.length === 1 ? 'is' : 'are'} only a small test, so read the answers too.` : ''}`.trim() }
}

const f = (x: number) => (x < 1 ? '1' : String(Math.round(x)))
export function costLine(c: TrialCost): string {
  if (!c.runs) return 'Choose at least one task.'
  const plans = c.plans.map((p) => p.high < 1 ? `less than 1% of ${p.engine === 'claude' ? 'Claude’s' : 'ChatGPT’s'}` : `${f(p.low) === f(p.high) ? `about ${f(p.high)}%` : `about ${f(p.low)} to ${f(p.high)}%`} of ${p.engine === 'claude' ? 'Claude’s' : 'ChatGPT’s'}`)
  return `This uses ${plans.join(' and ')} 5-hour limit${plans.length > 1 ? 's' : ''}. A guess from what these tasks used before.`
}
