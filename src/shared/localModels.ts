import type { ModelInfo, PlanRow, PlanSubtask } from './types'

export type LocalMessage = { role: 'system' | 'user' | 'assistant'; content: string; images?: string[] }
export type InstalledModel = { name: string; size: number; context?: number; images?: boolean; thinking?: boolean; digest?: string }
export type ChatModelInfo = ModelInfo | (Omit<ModelInfo, 'engine'> & { engine: 'ollama' })
export type LocalStats = { elapsedMs: number; tokensPerSecond: number | null }
// auto: load when something needs the model. Off means only a press on Load does.
export type LocalPrefs = { ctx: number; keep: boolean; auto: boolean }
export type LocalChecks = { passed: boolean[]; seconds: number; at: number }
export type LocalDownload = { name: string; done: number; total: number; perSecond: number; state: 'running' | 'paused' | 'failed'; error?: string }
export type LoadedModel = { name: string; bytes: number; context: number; expiresAt: string | null }
export type LocalModel = InstalledModel & { need: number; prefs: LocalPrefs; checks: LocalChecks | null }
export type LocalStatus = {
  models: LocalModel[]; loaded: LoadedModel[]; download: LocalDownload | null
  error: string | null; ram: number; used: number | null; disk: number | null; working: string | null; opensOllama: boolean
}
export type LocalFind = { name: string; bytes: number }

export const GiB = 1024 ** 3
export const LOCAL_CONTEXT = 8192
export const LOCAL_CONTEXTS = [8192, 16384, 32768]
export const LOCAL_PREFS: LocalPrefs = { ctx: LOCAL_CONTEXT, keep: false, auto: true }
export const LOCAL_OUTPUT = 2048
export const LOCAL_CHECKS = ['Find a wrong total', 'Find a double refund', 'Fill in a form'] as const

// Code runs to about 2.3 characters a token, so this leaves room for the answer.
export const localInputChars = (ctx: number) => Math.round((ctx - LOCAL_OUTPUT) / (LOCAL_CONTEXT - LOCAL_OUTPUT) * 14000)
export const localPages = (ctx: number) => Math.round(localInputChars(ctx) / 3000)

// Sizes are the sum of each model's files on registry.ollama.ai, read 2026-12-24.
export const SUGGESTED = [
  { name: 'devstral-small-2:24b', bytes: 15177373679, use: 'Code and images' },
  { name: 'gemma4:12b', bytes: 8021618699, use: 'Writing and images' },
  { name: 'qwen3.5:9b', bytes: 6550825373, use: 'Long documents and images' },
  { name: 'granite4.1:8b', bytes: 5347932600, use: 'Text only' },
  { name: 'qwen3.5:4b', bytes: 3324173757, use: 'Small and quick' },
  { name: 'qwen3.5:2b', bytes: 2683396637, use: 'The smallest' }
] as const

// Found by search only. Read the same day, from the same place.
export const KNOWN = [
  ...SUGGESTED,
  { name: 'qwen2.5-coder:14b', bytes: 8988124298, use: 'Code, text only' },
  { name: 'qwen2.5-coder:7b', bytes: 4683087561, use: 'Code, text only' },
  { name: 'qwen2.5-coder:1.5b', bytes: 986062089, use: 'Code, small and quick, text only' },
  { name: 'gemma4:26b', bytes: 18731025629, use: 'Writing and images' },
  { name: 'qwen3.6:27b', bytes: 17769076933, use: 'Code and images' },
  { name: 'qwen3.8:27b', bytes: 17741872154, use: 'Code and images' }
]

// By name or by job: every word has to match something.
export function searchModels(query: string, have: string[] = []): typeof KNOWN {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return KNOWN.filter((m) => !have.includes(m.name) && words.every((w) => `${localLabel(m.name)} ${m.name} ${m.use}`.toLowerCase().includes(w)))
}

const LABELS: Record<string, string> = {
  'qwen2.5-coder:1.5b': 'Qwen 2.5 Coder 1.5B', 'qwen2.5-coder:3b': 'Qwen 2.5 Coder 3B', 'qwen2.5-coder:7b': 'Qwen 2.5 Coder 7B',
  'qwen2.5-coder:14b': 'Qwen 2.5 Coder 14B', 'qwen2.5-coder:32b': 'Qwen 2.5 Coder 32B', 'devstral-small-2:24b': 'Devstral Small 2',
  'gemma4:12b': 'Gemma 4 12B', 'qwen3.5:9b': 'Qwen 3.5 9B', 'granite4.1:8b': 'Granite 4.1 8B', 'qwen3.5:4b': 'Qwen 3.5 4B', 'qwen3.5:2b': 'Qwen 3.5 2B',
  'gemma4:26b': 'Gemma 4 26B', 'qwen3.6:27b': 'Qwen 3.6 27B', 'qwen3.8:27b': 'Qwen 3.8 27B'
}

const LOCAL_MODEL_PREFIX = 'ollama:'
export const localModelName = (id?: string) => id?.startsWith(LOCAL_MODEL_PREFIX) ? id.slice(LOCAL_MODEL_PREFIX.length) : undefined
export const localLabel = (name: string) => LABELS[name] ?? name

export function localModelInfo(name: string, images = false): ChatModelInfo {
  return { id: LOCAL_MODEL_PREFIX + name, label: localLabel(name), engine: 'ollama', tier: 'light', efforts: ['low'], defaultEffort: 'low', images }
}

export function canRunLocalStep(step: PlanSubtask & Pick<Partial<PlanRow>, 'role'>): boolean {
  return !step.role && step.difficulty <= 2 && !step.toolsNeeded.length && ['answer', 'summarize', 'extract'].includes(step.kind)
}

// Bytes a model takes in memory: its files plus room for what it reads. Without the model's own figures, 200 KB a token is a cautious guess.
export const memoryNeed = (size: number, ctx = LOCAL_CONTEXT, perToken = 200_000) => size + ctx * perToken

// macOS lets a model use about three quarters of the memory.
export type Fit = 'fits' | 'tight' | 'big'
export function modelFit(need: number, ram: number, used: number | null): Fit {
  return need > ram * 0.75 ? 'big' : (used ?? 0) + need > ram ? 'tight' : 'fits'
}

export const suggestions = (ram: number, have: string[]) =>
  SUGGESTED.filter((m) => modelFit(memoryNeed(m.bytes), ram, null) === 'fits').slice(0, 3).filter((m) => !have.includes(m.name))
