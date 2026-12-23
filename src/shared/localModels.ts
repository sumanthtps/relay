import type { ModelInfo, PlanRow, PlanSubtask } from './types'

export type LocalMessage = { role: 'system' | 'user' | 'assistant'; content: string }
export type InstalledModel = { name: string; size: number }
export type ChatModelInfo = ModelInfo | (Omit<ModelInfo, 'engine'> & { engine: 'ollama' })
export type LocalStats = { elapsedMs: number; tokensPerSecond: number | null }
export const GiB = 1024 ** 3
export const LOCAL_CONTEXT = 8192
export const LOCAL_INPUT_CHARS = 14000

// Conservative starting points at an 8K context, not exact runtime requirements.
export const LOCAL_MODELS = [
  { name: 'qwen2.5-coder:1.5b', label: 'Qwen 2.5 Coder 1.5B', bytes: 986e6, ram: 8, use: 'Quick explanations and short snippets' },
  { name: 'qwen2.5-coder:3b', label: 'Qwen 2.5 Coder 3B', bytes: 1.9e9, ram: 8, use: 'Lightweight drafting and small tests' },
  { name: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder 7B', bytes: 4.7e9, ram: 16, use: 'Everyday code review, tests, and small fixes' },
  { name: 'qwen2.5-coder:14b', label: 'Qwen 2.5 Coder 14B', bytes: 9e9, ram: 24, use: 'More involved code reasoning' },
  { name: 'qwen2.5-coder:32b', label: 'Qwen 2.5 Coder 32B', bytes: 20e9, ram: 48, use: 'Larger local tasks when memory allows' }
] as const

const LOCAL_MODEL_PREFIX = 'ollama:'
export const localModelName = (id?: string) => id?.startsWith(LOCAL_MODEL_PREFIX) ? id.slice(LOCAL_MODEL_PREFIX.length) : undefined

export function localModelInfo(name: string): ChatModelInfo {
  return {
    id: LOCAL_MODEL_PREFIX + name,
    label: LOCAL_MODELS.find((model) => model.name === name)?.label ?? name,
    engine: 'ollama', tier: 'light', efforts: ['low'], defaultEffort: 'low', images: false
  }
}

export function canRunLocalStep(step: PlanSubtask & Pick<Partial<PlanRow>, 'role'>): boolean {
  return !step.role && step.difficulty <= 2 && !step.toolsNeeded.length && ['answer', 'summarize', 'extract'].includes(step.kind)
}

export function modelFit(model: (typeof LOCAL_MODELS)[number], ramBytes: number, diskBytes: number | null, installed: boolean) {
  if (ramBytes < model.ram * GiB) return 'Memory limited' as const
  if (!installed && diskBytes !== null && diskBytes < model.bytes + 2 * GiB) return 'Disk limited' as const
  if (!installed && diskBytes === null) return 'Check disk space' as const
  return 'Fits' as const
}
