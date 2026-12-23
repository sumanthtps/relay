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

export const LOCAL_CHECK_PROMPT = 'A JavaScript loop reads items[i] with for (let i = 0; i <= items.length; i++). Reply with only the corrected loop condition, without explanation.'

export const LOCAL_CODING_CASES = [
  { id: 'loop', label: 'Loop boundary', prompt: LOCAL_CHECK_PROMPT, answers: ['i<items.length'] },
  { id: 'defaults', label: 'Preserve zero', prompt: 'In TypeScript, retries can be null, undefined or a number. Replace retries || 3 with a single expression that uses 3 only for null or undefined. Reply with only the expression.', answers: ['retries??3'] },
  { id: 'updates', label: 'React state update', prompt: 'In React, replace setCount(count + 1) with a functional state update that increments the previous value. Reply with only the expression; name the updater parameter prev.', answers: ['setCount(prev=>prev+1)', 'setCount((prev)=>prev+1)'] },
  { id: 'null', label: 'SQL NULL check', prompt: 'In SQL, replace the condition deleted_at = NULL with a matching NULL test. Return only the condition, without WHERE.', answers: ['deleted_atisnull'] }
] as const

export function matchesCodingCase(id: string, raw: string) {
  const entry = LOCAL_CODING_CASES.find((item) => item.id === id)
  if (!entry) return false
  const oneLine = raw.trim().replace(/^```[^\n]*\n([\s\S]*?)\n```$/, '$1').trim().replace(/^`([^`]+)`$/, '$1').trim()
  if (/\n/.test(oneLine)) return false
  const normalized = oneLine.replace(/\s+/g, '').replace(/;$/, '')
  return entry.answers.some((answer) => answer === (id === 'null' ? normalized.toLowerCase() : normalized))
}

export function commandWarnings(text: string): string[] {
  const warnings: string[] = []
  if (/\b(?:rm\s+-[^\n]*[rf]|git\s+(?:reset\s+--hard|clean\s+-|push\s+[^\n]*(?:--force|-f\b)))\b/i.test(text)) warnings.push('Possible destructive file or Git command')
  if (/\b(?:sudo|doas)\s+/i.test(text)) warnings.push('Possible elevated-permission command')
  if (/\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|fi)?sh\b/i.test(text)) warnings.push('Possible download-and-execute command')
  return warnings
}

export function changedLines(original: string, replacement: string) {
  const before = original.split('\n')
  const after = replacement.split('\n')
  let head = 0
  let tail = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  while (tail < before.length - head && tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return { start: head + 1, removed: before.slice(head, before.length - tail), added: after.slice(head, after.length - tail) }
}
