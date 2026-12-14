import type { EngineId, SubtaskKind, Tier, Usage, UsageRange } from '../shared/types'
import { HEAVY_EQUIVALENT } from './catalog'

export function weightedTokens(u: Usage): number {
  return u.inputTokens + 0.1 * u.cacheReadTokens + 1.25 * u.cacheWriteTokens + 5 * u.outputTokens
}

export function heavyEquivalent(u: Usage, tier: Tier): number {
  return weightedTokens(u) * HEAVY_EQUIVALENT[tier]
}

const DEFAULT_WEIGHTED: Record<SubtaskKind, [number, number]> = {
  connector_read: [8_000, 40_000],
  connector_write: [8_000, 40_000],
  search_code: [10_000, 60_000],
  summarize: [8_000, 40_000],
  extract: [8_000, 40_000],
  edit_small: [20_000, 120_000],
  edit_multi: [80_000, 400_000],
  refactor: [80_000, 500_000],
  debug_hard: [100_000, 600_000],
  test_write: [30_000, 200_000],
  docs: [15_000, 90_000],
  review: [40_000, 200_000],
  answer: [5_000, 30_000]
}

export const DEFAULT_TOKENS_PER_PERCENT: Record<EngineId, number> = { claude: 60_000, codex: 30_000 }

export interface HistorySample {
  kind: SubtaskKind
  model: string
  projectId: string | null
  heavyEq: number
}

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

export function confidenceFor(n: number): UsageRange['confidence'] {
  return n >= 20 ? 'high' : n >= 5 ? 'medium' : 'low'
}

export interface EstimateInput {
  kind: SubtaskKind
  model: string
  tier: Tier
  engine: EngineId
  projectId: string | null
  inputScale?: number
  history: HistorySample[]
  tokensPerPercent: Record<EngineId, number>
  accuracy?: number
}

export function estimateSubtask(e: EstimateInput): UsageRange {
  const sameProject = e.history.filter((h) => h.kind === e.kind && h.model === e.model && h.projectId === e.projectId)
  const pool = sameProject.length >= 5 ? sameProject : e.history.filter((h) => h.kind === e.kind && h.model === e.model)
  let low: number
  let high: number
  const conf = confidenceFor(pool.length)
  if (pool.length >= 3) {
    const sorted = pool.map((h) => h.heavyEq).sort((a, b) => a - b)
    low = percentile(sorted, 0.1)
    high = percentile(sorted, 0.9)
  } else {
    const [l, h] = DEFAULT_WEIGHTED[e.kind]
    low = l * HEAVY_EQUIVALENT[e.tier]
    high = h * HEAVY_EQUIVALENT[e.tier]
  }
  const scale = Math.max(0.5, Math.min(4, e.inputScale ?? 1))
  low *= scale
  high *= scale
  if (conf === 'low') high *= 1.5
  if (e.accuracy && e.accuracy > 0) {
    low *= e.accuracy
    high *= e.accuracy
  }
  const tpp = e.tokensPerPercent[e.engine] || DEFAULT_TOKENS_PER_PERCENT[e.engine]
  return { low: round2(low / tpp), high: round2(Math.max(high, low) / tpp), confidence: conf }
}

export function sumRanges(ranges: UsageRange[]): UsageRange {
  if (!ranges.length) return { low: 0, high: 0, confidence: 'high' }
  const order = { low: 0, medium: 1, high: 2 }
  const worst = ranges.reduce((w, r) => (order[r.confidence] < order[w] ? r.confidence : w), 'high' as UsageRange['confidence'])
  return { low: round2(ranges.reduce((a, r) => a + r.low, 0)), high: round2(ranges.reduce((a, r) => a + r.high, 0)), confidence: worst }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export class TokensPerPercentCalibrator {
  private lastPercent: number | null = null
  private tokensSince = 0
  value: number

  constructor(initial: number) {
    this.value = initial
  }

  addUsage(heavyEq: number): void {
    this.tokensSince += heavyEq
  }

  observePercent(usedPercent: number): number | null {
    if (this.lastPercent === null || usedPercent < this.lastPercent) {
      this.lastPercent = usedPercent
      this.tokensSince = 0
      return null
    }
    const delta = usedPercent - this.lastPercent
    if (delta < 1 || this.tokensSince <= 0) return null
    const sample = this.tokensSince / delta
    this.value = this.value * 0.7 + sample * 0.3
    this.lastPercent = usedPercent
    this.tokensSince = 0
    return sample
  }
}

export function formatRange(r: UsageRange): string {
  const f = (n: number) => (n < 1 ? n.toFixed(1) : String(Math.round(n)))
  return r.low === r.high ? `${f(r.low)}%` : `${f(r.low)}–${f(r.high)}%`
}
