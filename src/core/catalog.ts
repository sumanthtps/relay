import type { Effort, EngineId, ModelInfo, Tier } from '../shared/types'

export const ALL_EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export const CLAUDE_CATALOG: ModelInfo[] = [
  { engine: 'claude', id: 'haiku', label: 'Haiku 5.5', tier: 'light', efforts: ALL_EFFORTS, defaultEffort: 'low', images: true },
  { engine: 'claude', id: 'sonnet', label: 'Sonnet 5.5', tier: 'mid', efforts: ALL_EFFORTS, defaultEffort: 'medium', images: true, isDefault: true },
  { engine: 'claude', id: 'opus', label: 'Opus 5.5', tier: 'heavy', efforts: ALL_EFFORTS, defaultEffort: 'high', images: true }
]

export function codexTier(id: string): Tier {
  const s = id.toLowerCase()
  if (/luna|mini|nano/.test(s)) return 'light'
  if (/astra|pro\b|max\b/.test(s)) return 'heavy'
  return 'mid'
}

export interface CodexModelLike {
  id: string
  displayName: string
  hidden: boolean
  isDefault: boolean
  defaultReasoningEffort: string
  supportedReasoningEfforts: Array<{ reasoningEffort?: string } | string>
  inputModalities: string[]
}

export function codexCatalog(models: CodexModelLike[]): ModelInfo[] {
  return models
    .filter((m) => !m.hidden)
    .map((m) => {
      const efforts = m.supportedReasoningEfforts
        .map((e) => (typeof e === 'string' ? e : (e.reasoningEffort ?? '')))
        .filter((e): e is Effort => (ALL_EFFORTS as string[]).includes(e))
      return {
        engine: 'codex' as const,
        id: m.id,
        label: m.displayName.replace(/-/g, ' ').replace(/^GPT /, 'GPT-'),
        tier: codexTier(m.id),
        efforts: efforts.length ? efforts : ALL_EFFORTS,
        defaultEffort: ((ALL_EFFORTS as string[]).includes(m.defaultReasoningEffort) ? m.defaultReasoningEffort : 'medium') as Effort,
        images: m.inputModalities.includes('image'),
        isDefault: m.isDefault
      }
    })
}

export const FALLBACK_CODEX_CATALOG: ModelInfo[] = [
  { engine: 'codex', id: 'gpt-6-luna', label: 'GPT-6 Luna', tier: 'light', efforts: ALL_EFFORTS, defaultEffort: 'medium', images: true },
  { engine: 'codex', id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', tier: 'mid', efforts: ALL_EFFORTS, defaultEffort: 'low', images: true, isDefault: true },
  { engine: 'codex', id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', tier: 'heavy', efforts: ALL_EFFORTS, defaultEffort: 'low', images: true }
]

const TIER_RANK: Record<Tier, number> = { light: 0, mid: 1, heavy: 2 }

export function preferredModel(catalog: ModelInfo[], engine: EngineId, tier: Tier): ModelInfo | null {
  const pool = catalog.filter((m) => m.engine === engine && m.tier === tier)
  if (!pool.length) return null
  const order = engine === 'codex' ? ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-luna', 'gpt-6.1-terra'] : []
  for (const id of order) {
    const hit = pool.find((m) => m.id === id)
    if (hit) return hit
  }
  return pool[0]
}

export function tierUp(t: Tier): Tier | null {
  return t === 'light' ? 'mid' : t === 'mid' ? 'heavy' : null
}

export function compareTier(a: Tier, b: Tier): number {
  return TIER_RANK[a] - TIER_RANK[b]
}

export const HEAVY_EQUIVALENT: Record<Tier, number> = { light: 1 / 40, mid: 1 / 2, heavy: 1 }

export function effortForTier(tier: Tier, difficulty: number): Effort {
  if (tier === 'light') return 'low'
  if (tier === 'mid') return difficulty >= 4 ? 'high' : 'medium'
  return difficulty >= 5 ? 'xhigh' : 'high'
}

export function findModel(catalog: ModelInfo[], id: string): ModelInfo | null {
  return catalog.find((m) => m.id === id) ?? null
}

export function supportedEffort(model: ModelInfo | null, requested: Effort): Effort {
  if (!model || model.efforts.includes(requested)) return requested
  return model.efforts.includes(model.defaultEffort) ? model.defaultEffort : model.efforts[0] ?? 'medium'
}
