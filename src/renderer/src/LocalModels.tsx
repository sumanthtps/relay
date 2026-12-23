import { useEffect, useRef, useState } from 'react'
import { GiB, LOCAL_MODELS, localModelInfo, modelFit } from '../../shared/localModels'
import { api, set } from './store'
import './local-models.css'

type Status = Awaited<ReturnType<typeof api.call<'localModelsStatus'>>>
type Job = { id: string; name: string; cancelled?: boolean }
const gb = (bytes: number) => (bytes / 1e9).toFixed(1) + ' GB'

export function LocalModelsPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [downloading, setDownloading] = useState('')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const active = useRef<Job | null>(null)
  const mounted = useRef(false)
  const showError = (e: unknown) => { if (mounted.current) setError(e instanceof Error ? e.message : String(e)) }

  async function refresh() {
    setRefreshing(true)
    try {
      const info = await api.call('localModelsStatus')
      if (!mounted.current) return
      setStatus(info)
      set({ localModels: info.models })
    } catch (e) { showError(e) }
    finally { if (mounted.current) setRefreshing(false) }
  }

  useEffect(() => {
    mounted.current = true
    const unsubscribe = api.on(({ type, data }) => {
      const job = active.current
      if (type === 'local-model-progress' && job && data?.id === job.id && !job.cancelled && typeof data.status === 'string') setProgress(data.status)
    })
    void refresh()
    return () => {
      mounted.current = false
      unsubscribe()
      stop()
    }
  }, [])

  async function install(name: string) {
    if (active.current) return
    const job: Job = { id: crypto.randomUUID(), name }
    active.current = job
    setDownloading(name)
    setError('')
    setProgress('Contacting Ollama…')
    try {
      await api.call('localModelPull', job.id, name)
      if (mounted.current) await refresh()
    } catch (e) { if (!job.cancelled) showError(e) }
    finally {
      active.current = null
      if (mounted.current) setDownloading('')
    }
  }

  function stop() {
    const job = active.current
    if (!job) return
    job.cancelled = true
    if (mounted.current) setProgress('Stopping…')
    void api.call('localModelStop', job.id).catch(showError)
  }

  const installed = status?.models ?? []
  const available = status ? LOCAL_MODELS.filter((entry) => !installed.some((m) => m.name === entry.name))
    .map((entry) => ({ entry, fit: modelFit(entry, status.ram, status.disk, false) })) : []

  return (
    <section className="local-models" aria-label="Local Models">
      <div className="local-models-row">
        <button type="button" className="btn" disabled={refreshing || !!downloading} onClick={() => void refresh()}>{refreshing ? 'Checking…' : 'Refresh'}</button>
        {status && <span>{(status.ram / GiB).toFixed(0)} GB memory · {status.disk === null ? 'disk space unknown' : gb(status.disk) + ' free'}</span>}
      </div>
      {status?.error && <p role="status">{status.error} <button type="button" className="btn" onClick={() => void api.call('openExternal', 'https://ollama.com/download/mac').catch(showError)}>Get Ollama for Mac</button></p>}
      {error && <p className="local-model-error" role="alert">{error}</p>}
      {status && !status.error && <section aria-label="Installed models">
        <h2>Installed</h2>
        <p>Pick one in any chat’s model menu. Thunder never switches to it on its own.</p>
        {installed.map((m) => <div className="local-model-card" key={m.name}>
          <div><strong>{localModelInfo(m.name).label}</strong><small>{m.name} · {gb(m.size)}</small></div>
        </div>)}
        {!installed.length && <p>No local models yet.</p>}
      </section>}
      {available.length > 0 && <section aria-label="Models to download">
        <h2>Download</h2>
        {available.map(({ entry, fit }) => (
          <div className="local-model-card" key={entry.name}>
            <div><strong>{entry.label}</strong>
              <small>{entry.use} · {gb(entry.bytes)} · needs {entry.ram} GB memory{fit === 'Fits' ? '' : ' · ' + fit}</small></div>
            {downloading === entry.name
              ? <div className="local-models-row"><span role="status">{progress}</span><button type="button" className="btn" onClick={stop}>Stop</button></div>
              : <button type="button" className="btn" aria-label={'Download ' + entry.label} disabled={!!downloading || refreshing || !!status?.error || fit !== 'Fits'} onClick={() => void install(entry.name)}>Download</button>}
          </div>
        ))}
      </section>}
    </section>
  )
}
