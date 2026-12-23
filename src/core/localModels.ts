import { localLabel, LOCAL_OUTPUT, LOCAL_PREFS, localInputChars, type InstalledModel, type LoadedModel, type LocalFind, type LocalMessage, type LocalPrefs, type LocalStats } from '../shared/localModels'
import type { Usage } from '../shared/types'

const BASE = 'http://127.0.0.1:11434'
const MODEL_NAME = /^[a-z\d][a-z\d./_:-]{0,127}$/i
const PULL_NAME = /^[a-z\d][\w.-]*(?:\/[a-z\d][\w.-]*)?:[\w.-]+$/i
const CLOUD_TAG = /(?:^|[:_-])cloud(?:$|[:_-])/i

const validModel = (name: unknown): name is string =>
  typeof name === 'string' && MODEL_NAME.test(name) && !CLOUD_TAG.test(name)

type Path = '/api/tags' | '/api/pull' | '/api/chat' | '/api/ps' | '/api/show' | '/api/generate' | '/api/delete'
async function request(path: Path, signal: AbortSignal, payload?: object) {
  let response: Response
  try {
    response = await fetch(BASE + path, {
      signal, redirect: 'error', cache: 'no-store',
      ...(payload && { method: path === '/api/delete' ? 'DELETE' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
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
      !model.remote_model && !model.remote_host ? [describe(name, model.size, model)] : []
  })
}

function describe(name: string, size: number, model: Record<string, unknown>): InstalledModel {
  const can = Array.isArray(model.capabilities) ? model.capabilities : []
  const context = (model.details as { context_length?: unknown } | undefined)?.context_length
  return {
    name, size,
    ...(typeof context === 'number' && context > 0 && { context }),
    ...(can.includes('vision') && { images: true }),
    ...(can.includes('thinking') && { thinking: true }),
    ...(typeof model.digest === 'string' && { digest: model.digest })
  }
}

export async function loadedModels(signal = AbortSignal.timeout(4000)): Promise<LoadedModel[]> {
  const result = await (await request('/api/ps', signal)).json()
  if (!Array.isArray(result.models)) return []
  return result.models.flatMap((m: Record<string, unknown> | null) => {
    const name = m?.name ?? m?.model
    if (!validModel(name)) return []
    const bytes = Math.max(Number(m?.size) || 0, Number(m?.size_vram) || 0)
    return [{ name, bytes, context: Number(m?.context_length) || 0, expiresAt: typeof m?.expires_at === 'string' ? m.expires_at : null }]
  })
}

const perToken = new Map<string, number>()
// What one more token of reading costs in memory, from the model's own shape.
export async function tokenBytes(model: InstalledModel): Promise<number | undefined> {
  const key = model.digest ?? model.name
  if (perToken.has(key)) return perToken.get(key)
  const { model_info: info } = await (await request('/api/show', AbortSignal.timeout(4000), { model: model.name })).json()
  const arch = info?.['general.architecture']
  const read = (k: string) => { const v = info?.[`${arch}.${k}`]; return typeof v === 'number' && v > 0 ? v : 0 }
  const heads = read('attention.head_count')
  const size = 2 * read('block_count') * read('attention.head_count_kv') * (read('attention.key_length') || (heads ? read('embedding_length') / heads : 0)) * 2
  if (!size) return undefined
  perToken.set(key, size)
  return size
}

const keepAlive = (prefs: LocalPrefs) => prefs.keep ? -1 : '5m'

const loading = new Set<string>()
export async function loadModel(name: string, prefs: LocalPrefs, signal = AbortSignal.timeout(180_000)): Promise<void> {
  if (!validModel(name)) throw new Error('Select an installed local model.')
  loading.add(name)
  try { await (await request('/api/generate', signal, { model: name, stream: false, keep_alive: keepAlive(prefs), options: { num_ctx: prefs.ctx } })).json() }
  finally { loading.delete(name) }
}

export async function unloadModel(name: string): Promise<void> {
  if (!validModel(name)) throw new Error('Select an installed local model.')
  await (await request('/api/generate', AbortSignal.timeout(20_000), { model: name, stream: false, keep_alive: 0 })).json()
}

export async function deleteModel(name: string): Promise<void> {
  if (!validModel(name)) throw new Error('Select an installed local model.')
  await request('/api/delete', AbortSignal.timeout(20_000), { model: name })
}

// Reads a model's size from Ollama's public registry. Only the model's name leaves this Mac.
export async function findModelOnline(typed: string, signal = AbortSignal.timeout(8000)): Promise<LocalFind> {
  const asked = typed.trim().toLowerCase().replace(/^ollama\s+(?:pull|run)\s+/, '').replace(/^(?:https?:\/\/)?(?:www\.)?ollama\.com\/(?:library\/)?/, '')
  const [, path, tag = 'latest'] = /^([a-z\d][a-z\d._-]*(?:\/[a-z\d][a-z\d._-]*)?)(?::([a-z\d][a-z\d._-]*))?$/.exec(asked) ?? []
  const name = `${path}:${tag}`
  if (!path || !validModel(name)) throw new Error('Type a name as Ollama writes it, like gemma4:12b.')
  let response: Response
  try { response = await fetch(`https://registry.ollama.ai/v2/${path.includes('/') ? path : `library/${path}`}/manifests/${tag}`, { signal, redirect: 'error', cache: 'no-store' }) }
  catch { throw new Error('Could not reach ollama.com. Check your connection.') }
  if (response.status === 404) throw new Error(`Ollama has no model called ${asked}.`)
  if (!response.ok) throw new Error(`ollama.com answered with an error (${response.status}).`)
  const manifest = await response.json().catch(() => null)
  const bytes = Array.isArray(manifest?.layers) ? manifest.layers.reduce((sum: number, l: { size?: unknown }) => sum + (Number(l?.size) || 0), 0) : 0
  if (bytes < 10e6) throw new Error(`${asked} runs only in Ollama's cloud, not on a Mac.`)
  return { name, bytes }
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

export async function pullModel(name: string, signal: AbortSignal, onProgress: (done: number, total: number) => void) {
  if (!validModel(name) || !PULL_NAME.test(name)) throw new Error('Choose a model from the list, or look one up by name.')
  let success = false
  const layers = new Map<string, { total: number; completed: number }>()
  await records(await request('/api/pull', signal, { model: name, stream: true }), (r) => {
    if (r.status === 'success') success = true
    if (typeof r.digest !== 'string' || typeof r.total !== 'number' || r.total <= 0) return
    const completed = Math.max(layers.get(r.digest)?.completed ?? 0, typeof r.completed === 'number' ? r.completed : 0)
    layers.set(r.digest, { total: r.total, completed })
    const all = [...layers.values()]
    onProgress(all.reduce((sum, l) => sum + l.completed, 0), all.reduce((sum, l) => sum + l.total, 0))
  })
  if (!success) throw new Error('Ollama did not finish the download. Try again to carry on from here.')
}

const running = new Map<string, number>()
export const workingModel = () => [...running.keys()][0] ?? null

export async function chatLocal(name: string, messages: LocalMessage[], signal: AbortSignal, onText: (text: string) => void, format?: object, prefs: LocalPrefs = LOCAL_PREFS): Promise<LocalStats & { text: string; usage?: Usage }> {
  if (!validModel(name)) throw new Error('Select an installed local model.')
  if (!Array.isArray(messages) || !messages.length || messages.length > 20 ||
      messages.some((m) => !m || !['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content.trim()) ||
      messages.reduce((sum, m) => sum + m.content.length, 0) > localInputChars(prefs.ctx)) throw new Error('Local chat context is too large or invalid. Start a new chat or shorten the snippet.')
  const installed = (await installedModels(AbortSignal.any([signal, AbortSignal.timeout(4000)]))).find((m) => m.name === name)
  if (!installed) throw new Error('This model is not installed locally. Choose another in Settings, Local models.')
  if (messages.some((m) => m.images?.length) && !installed.images) throw new Error('This local model reads text only.')
  if (!prefs.auto && !loading.has(name) && !(await loadedModels(AbortSignal.any([signal, AbortSignal.timeout(4000)]))).some((m) => m.name === name)) throw new Error(`${localLabel(name)} is not loaded. Load it in Settings, Local models, or let it load when needed.`)
  const start = Date.now()
  let done = false
  let text = ''
  let tokensPerSecond: number | null = null
  let usage: Usage | undefined
  // Thinking is off, because it would use up the short answer it is allowed.
  running.set(name, (running.get(name) ?? 0) + 1)
  try { await records(await request('/api/chat', signal, { model: name, messages: messages.map(({ role, content, images }) => ({ role, content, ...(images?.length && { images }) })), stream: true, keep_alive: keepAlive(prefs), ...(installed.thinking && { think: false }), ...(format && { format }), options: { num_ctx: prefs.ctx, num_predict: LOCAL_OUTPUT, ...(format && { temperature: 0 }) } }), (r) => {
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
  }) } finally {
    const left = (running.get(name) ?? 1) - 1
    if (left) running.set(name, left); else running.delete(name)
  }
  if (!done || !text.trim()) throw new Error('The local model did not return a complete text answer.')
  return { text, elapsedMs: Date.now() - start, tokensPerSecond, usage }
}
