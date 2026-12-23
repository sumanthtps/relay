import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { deleteModel, findModelOnline, installedModels, loadedModels, loadModel, pullModel, tokenBytes, unloadModel, workingModel } from '../core/localModels'
import { checkLocal } from '../core/reviewLocal'
import { LOCAL_CONTEXTS, memoryNeed, type LoadedModel, type LocalChecks, type LocalDownload, type LocalModel, type LocalPrefs, type LocalStatus } from '../shared/localModels'

interface Host {
  emit: (type: string, data: unknown) => void
  prefs: (name: string) => LocalPrefs
  read: <T>(key: string) => T | null
  write: (key: string, value: unknown) => void
  removed: (name: string) => void
}
const run = promisify(execFile)
const APPS = ['/Applications/Ollama.app', join(homedir(), 'Applications/Ollama.app')]

// What Activity Monitor calls memory used: app, wired and compressed.
export function memoryUsed(stat: string): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(stat)?.[1])
  const pages = (label: string) => Number(new RegExp(`^${label}:\\s+(\\d+)`, 'm').exec(stat)?.[1] ?? NaN)
  const total = pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')
  return Number.isFinite(total * page) ? total * page : null
}

export function localModelsApi(host: Host) {
  let download: (LocalDownload & { controller: AbortController }) | null = null
  let checking: AbortController | null = null
  const shown = (): LocalDownload | null => {
    if (!download) return null
    const { controller: _, ...rest } = download
    return rest
  }
  const tell = () => host.emit('local-download', shown())

  async function pull(name: string, total = 0): Promise<void> {
    if (download && (download.name !== name || download.state === 'running')) throw new Error('One download at a time. Pause or stop the other one first.')
    const job = download = { name, done: download?.done ?? 0, total: download?.total || total, perSecond: 0, state: 'running' as LocalDownload['state'], error: undefined as string | undefined, controller: new AbortController() }
    tell()
    let told = 0
    const marks: [number, number][] = []
    try {
      await pullModel(name, job.controller.signal, (done, size) => {
        if (download !== job) return
        job.done = Math.max(job.done, done)
        job.total = Math.max(size, job.total)
        const now = Date.now()
        if (now - told < 400) return
        told = now
        marks.push([now, done])
        if (marks.length > 20) marks.shift()
        const [at, from] = marks[0]
        job.perSecond = now > at ? Math.max(0, (done - from) * 1000 / (now - at)) : 0
        tell()
      })
      if (download === job) download = null
    } catch (error) {
      if (download !== job || job.controller.signal.aborted) return
      job.state = 'failed'
      job.error = (error as Error).message
    }
    tell()
  }

  async function status(): Promise<LocalStatus> {
    const modelsDir = process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models')
    const [fs, vm, found, loaded] = await Promise.all([
      statfs(modelsDir).catch(() => process.env.OLLAMA_MODELS ? null : statfs(homedir()).catch(() => null)),
      process.platform === 'darwin' ? run('/usr/bin/vm_stat').then((r) => memoryUsed(r.stdout)).catch(() => null) : null,
      installedModels().then((models) => ({ models, error: null as string | null }), (e: Error) => ({ models: [], error: e.message })),
      loadedModels().catch((): LoadedModel[] => [])
    ])
    const checks = host.read<Record<string, LocalChecks>>('local-checks') ?? {}
    const models: LocalModel[] = await Promise.all(found.models.map(async (m) => {
      const prefs = host.prefs(m.name)
      return { ...m, prefs, need: memoryNeed(m.size, prefs.ctx, await tokenBytes(m).catch(() => undefined)), checks: checks[m.name] ?? null }
    }))
    const held = loaded.reduce((sum, m) => sum + m.bytes, 0)
    return {
      models, loaded, download: shown(), error: found.error, ram: totalmem(), used: vm === null ? null : Math.max(0, vm - held),
      disk: fs ? fs.bsize * fs.bavail : null, working: workingModel(), opensOllama: APPS.some((p) => existsSync(p))
    }
  }

  async function load(name: string): Promise<void> {
    for (const other of await loadedModels()) if (other.name !== name && other.name !== workingModel()) await unloadModel(other.name)
    await loadModel(name, host.prefs(name))
  }

  return {
    localModelsStatus: status,
    localDownload: shown,
    localPull: (name: string, total?: number) => { const job = pull(name, total); void job.catch(() => undefined); return Promise.race([job, Promise.resolve()]) },
    localPause: () => { if (download?.state === 'running') { download.state = 'paused'; download.perSecond = 0; download.controller.abort(); tell() } },
    localStop: () => { const job = download; download = null; job?.controller.abort(); tell() },
    localFind: (name: string) => findModelOnline(String(name)),
    localLoad: load,
    localReady: async (name: string) => ({ loaded: (await loadedModels()).some((m) => m.name === name), auto: host.prefs(name).auto }),
    localUnload: (name: string) => unloadModel(name),
    localSet: async (name: string, patch: Partial<LocalPrefs>) => {
      const next = { ...host.prefs(name), ...(LOCAL_CONTEXTS.includes(patch.ctx ?? 0) && { ctx: patch.ctx! }), ...(typeof patch.keep === 'boolean' && { keep: patch.keep }), ...(typeof patch.auto === 'boolean' && { auto: patch.auto }) }
      host.write('local-models', { ...host.read<Record<string, LocalPrefs>>('local-models'), [name]: next })
      if (patch.auto === undefined && (await loadedModels().catch(() => [])).some((m) => m.name === name)) await loadModel(name, next)
    },
    localRemove: async (name: string) => { await deleteModel(name); host.removed(name) },
    localCheck: async (name: string): Promise<LocalChecks> => {
      if (checking) throw new Error('Another model is being checked.')
      checking = new AbortController()
      try {
        const result = await checkLocal(name, host.prefs(name), AbortSignal.any([checking.signal, AbortSignal.timeout(600_000)]), (passed) => host.emit('local-check', { name, passed }))
        const saved = { ...result, at: Date.now() }
        host.write('local-checks', { ...host.read<Record<string, LocalChecks>>('local-checks'), [name]: saved })
        return saved
      } finally { checking = null }
    },
    localCheckStop: () => checking?.abort(),
    openOllama: async () => { await run('/usr/bin/open', ['-g', '-a', 'Ollama']) }
  }
}
