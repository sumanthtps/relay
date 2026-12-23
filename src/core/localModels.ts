import { LOCAL_CONTEXT, LOCAL_INPUT_CHARS, LOCAL_MODELS, type InstalledModel, type LocalMessage, type LocalStats } from '../shared/localModels'
import type { Usage } from '../shared/types'

const BASE = 'http://127.0.0.1:11434'
const MODEL_NAME = /^[a-z\d][a-z\d./_:-]{0,127}$/i
const CLOUD_TAG = /(?:^|[:_-])cloud(?:$|[:_-])/i

const validModel = (name: unknown): name is string =>
  typeof name === 'string' && MODEL_NAME.test(name) && !CLOUD_TAG.test(name)

async function request(path: '/api/tags' | '/api/pull' | '/api/chat', signal: AbortSignal, payload?: object) {
  let response: Response
  try {
    response = await fetch(BASE + path, {
      signal, redirect: 'error', cache: 'no-store',
      ...(payload && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error('Could not reach the local Ollama app. Open Ollama and try again.')
  }
  if (!response.ok) {
    const message = (await response.json().catch(() => null))?.error
    throw new Error(typeof message === 'string' ? message.slice(0, 400) : `Ollama returned HTTP ${response.status}.`)
  }
  return response
}

export async function installedModels(signal = AbortSignal.timeout(4000)): Promise<InstalledModel[]> {
  const response = await request('/api/tags', signal)
  const result = await response.json()
  if (!Array.isArray(result.models)) throw new Error('Unexpected response from Ollama.')
  // Remote entries have no local weights. Do not offer cloud IDs in local chat.
  return result.models.flatMap((model: Record<string, unknown> | null) => {
    const name = model?.name ?? model?.model
    return validModel(name) && typeof model?.size === 'number' && Number.isFinite(model.size) && model.size > 0 &&
      !model.remote_model && !model.remote_host ? [{ name, size: model.size }] : []
  })
}

export async function automaticLocalModel(signal: AbortSignal) {
  const models = await installedModels(AbortSignal.any([signal, AbortSignal.timeout(1200)])).catch(() => [])
  return models.sort((a, b) => a.size - b.size || a.name.localeCompare(b.name))[0]?.name
}

async function records(response: Response, onRecord: (record: Record<string, unknown>) => void) {
  if (!response.body) throw new Error('Ollama returned an empty response.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  function parse(line: string) {
    if (!line.trim()) return
    const record = JSON.parse(line)
    if (typeof record?.error === 'string') throw new Error(record.error.slice(0, 400))
    if (!record || typeof record !== 'object') throw new Error('Unexpected response from Ollama.')
    onRecord(record)
  }
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      pending += decoder.decode(next.value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) parse(line)
      if (pending.length > 1024 * 1024) throw new Error('Ollama sent a response record that was too large.')
    }
    parse(pending + decoder.decode())
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export async function pullModel(name: string, signal: AbortSignal, onStatus: (status: string) => void) {
  if (!LOCAL_MODELS.some((model) => model.name === name)) throw new Error('Select a model from the local recommendations.')
  let success = false
  const layers = new Map<string, { total: number; completed: number }>()
  await records(await request('/api/pull', signal, { model: name, stream: true }), (r) => {
    if (r.status === 'success') success = true
    if (typeof r.digest === 'string' && typeof r.total === 'number' && typeof r.completed === 'number' && r.total > 0) {
      const previous = layers.get(r.digest)
      if (!previous || r.completed >= previous.completed) layers.set(r.digest, { total: r.total, completed: r.completed })
      const complete = [...layers.values()].reduce((sum, layer) => sum + layer.completed, 0)
      onStatus(`Downloading: ${(complete / 1e9).toFixed(2)} GB received`)
    } else if (typeof r.status === 'string') onStatus(r.status.slice(0, 120))
  })
  if (!success) throw new Error('Ollama did not confirm the download. Refresh to check installed models.')
}

export async function chatLocal(name: string, messages: LocalMessage[], signal: AbortSignal, onText: (text: string) => void): Promise<LocalStats & { text: string; usage?: Usage }> {
  if (!validModel(name)) throw new Error('Select an installed local model.')
  if (!Array.isArray(messages) || !messages.length || messages.length > 20 ||
      messages.some((m) => !m || !['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim()) ||
      messages.reduce((sum, m) => sum + m.content.length, 0) > LOCAL_INPUT_CHARS) throw new Error('Local chat context is too large or invalid. Start a new chat or shorten the snippet.')
  if (!(await installedModels(AbortSignal.any([signal, AbortSignal.timeout(4000)]))).some((m) => m.name === name)) {
    throw new Error('This model is not installed locally. Refresh the list and choose a local model.')
  }
  const start = Date.now()
  let done = false
  let text = ''
  let tokensPerSecond: number | null = null
  let usage: Usage | undefined
  await records(await request('/api/chat', signal, { model: name, messages: messages.map(({ role, content }) => ({ role, content })), stream: true, options: { num_ctx: LOCAL_CONTEXT, num_predict: 2048 } }), (r) => {
    const message = r.message as { content?: unknown } | undefined
    if (typeof message?.content === 'string' && message.content) {
      text += message.content
      if (text.length > 32000) throw new Error('Local response exceeded the output limit.')
      onText(message.content)
    }
    if (r.done === true) {
      done = true
      if (typeof r.eval_count === 'number' && typeof r.eval_duration === 'number' && r.eval_count > 0 && r.eval_duration > 0) tokensPerSecond = r.eval_count * 1e9 / r.eval_duration
      const { prompt_eval_count: input, eval_count: output, prompt_eval_cached_count: cached } = r
      if (typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 &&
          typeof output === 'number' && Number.isSafeInteger(output) && output >= 0) {
        const cacheReadTokens = typeof cached === 'number' && Number.isSafeInteger(cached) && cached >= 0 && cached <= input ? cached : 0
        usage = { inputTokens: input - cacheReadTokens, outputTokens: output, cacheReadTokens, cacheWriteTokens: 0 }
      }
    }
  })
  if (!done || !text.trim()) throw new Error('The local model did not return a complete text answer.')
  return { text, elapsedMs: Date.now() - start, tokensPerSecond, usage }
}
