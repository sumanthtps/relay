import { statfs } from 'node:fs/promises'
import { arch, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { installedModels, pullModel } from '../core/localModels'

export function localModelsApi(emit: (sender: number, type: string, data: unknown) => void) {
  let active: { id: string; sender: number; controller: AbortController } | null = null
  async function job<T>(id: string, sender: number, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid local model job.')
    if (active) throw new Error('A local model job is already running.')
    const controller = new AbortController()
    active = { id, sender, controller }
    try {
      return await work(AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]))
    } finally {
      active = null
    }
  }
  return {
    localModelsStatus: async () => {
      const modelsDir = process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models')
      const fs = await statfs(modelsDir).catch(() => process.env.OLLAMA_MODELS ? null : statfs(homedir()).catch(() => null))
      let models: Awaited<ReturnType<typeof installedModels>> = []
      let error: string | null = null
      try { models = await installedModels() } catch (e) { error = e instanceof Error ? e.message : String(e) }
      return { models, error, ram: totalmem(), disk: fs ? fs.bsize * fs.bavail : null, arch: arch() }
    },
    localModelPull: (id: string, model: string, sender = -1) => job(id, sender, 2 * 60 * 60 * 1000, (signal) =>
      pullModel(model, signal, (status) => emit(sender, 'local-model-progress', { id, status }))),
    localModelStop: (id: string, sender = -1) => {
      if (active?.id === id && active.sender === sender) active.controller.abort()
    }
  }
}
