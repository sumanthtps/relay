import { useEffect, useRef, useState, type FormEvent } from 'react'
import { GiB, LOCAL_CHECK_PROMPT, LOCAL_INPUT_CHARS, LOCAL_MODELS, changedLines, commandWarnings, modelFit, type LocalMessage, type LocalStats } from '../../shared/localModels'
import { api } from './store'
import './local-models.css'

type Status = Awaited<ReturnType<typeof api.call<'localModelsStatus'>>>
type Source = NonNullable<Awaited<ReturnType<typeof api.call<'localModelPickSource'>>>>
type Job = { id: string; kind: 'download' | 'chat' | 'check' | 'draft'; output: string; cancelled?: boolean }
const gb = (bytes: number) => (bytes / 1e9).toFixed(1)

export function LocalModelsPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [model, setModel] = useState('')
  const selectedModel = useRef('')
  const [prompt, setPrompt] = useState('')
  const [source, setSource] = useState<Source | null>(null)
  const [history, setHistory] = useState<LocalMessage[]>([])
  const [results, setResults] = useState<Record<string, { matched: boolean; stats: LocalStats }>>({})
  const [output, setOutput] = useState('')
  const [progress, setProgress] = useState('')
  const [patch, setPatch] = useState<{ id: string; original: string; replacement: string } | null>(null)
  const [fileAction, setFileAction] = useState(false)
  const [checkOutput, setCheckOutput] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<Job['kind'] | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const active = useRef<Job | null>(null)
  const mounted = useRef(false)
  const showError = (e: unknown) => { if (mounted.current) setError(e instanceof Error ? e.message : String(e)) }

  async function refresh() {
    setRefreshing(true)
    try {
      const info = await api.call('localModelsStatus')
      if (!mounted.current) return
      setStatus(info)
      const current = selectedModel.current
      if (info.models.some((m) => m.name === current)) return
      if (info.error && current) {
        // Keep the transcript across an outage and show that running is unavailable.
        return
      }
      choose(info.models[0]?.name ?? '')
    } catch (e) { showError(e) }
    finally { if (mounted.current) setRefreshing(false) }
  }

  useEffect(() => {
    mounted.current = true
    const unsubscribe = api.on(({ type, data }) => {
      const job = active.current
      if (type !== 'local-model-progress' || !job || data?.id !== job.id || job.cancelled) return
      if (typeof data.status === 'string') setProgress(data.status)
      if (typeof data.text === 'string') {
        job.output += data.text
        if (job.kind === 'chat') setOutput(job.output)
      }
    })
    void refresh()
    return () => {
      mounted.current = false
      unsubscribe()
      const job = active.current
      if (job) {
        job.cancelled = true
        void api.call('localModelStop', job.id).catch(() => undefined)
      }
    }
  }, [])

  async function run(kind: Job['kind'], work: (job: Job) => Promise<void>) {
    if (active.current) return
    const job: Job = { id: crypto.randomUUID(), kind, output: '' }
    active.current = job
    setBusy(kind)
    setError('')
    setOutput('')
    setProgress(kind === 'download' ? 'Contacting Ollama…' : 'Waiting for the local model…')
    try { await work(job) }
    catch (e) { if (!job.cancelled) showError(e) }
    finally {
      active.current = null
      if (mounted.current) {
        setBusy(null)
        setProgress('')
        setOutput('')
      }
    }
  }

  async function install(name: string) {
    await run('download', async (job) => {
      await api.call('localModelPull', job.id, name)
      if (job.cancelled || !mounted.current) return
      await refresh()
      if (mounted.current && !job.cancelled) choose(name)
    })
  }

  function choose(name: string) {
    if (selectedModel.current === name) return
    selectedModel.current = name
    setModel(name)
    setHistory([])
    setPatch(null)
    setCheckOutput('')
    setError('')
  }

  async function addSource() {
    try {
      const picked = await api.call('localModelPickSource')
      if (picked && mounted.current) { setSource(picked); setPatch(null); setCheckOutput('') }
    } catch (e) { showError(e) }
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    if (!prompt.trim() || !model || busy) return
    const question = prompt.trim()
    const content = source ? question + '\n\nAttached source: ' + source.name + '\n' + source.source : question
    if (content.length > LOCAL_INPUT_CHARS) { setError('Shorten the prompt or attach a smaller snippet for this local run.'); return }
    const candidates: LocalMessage[] = [...history.slice(-18), { role: 'user', content }]
    while (candidates.length > 1 && candidates.reduce((sum, msg) => sum + msg.content.length, 0) > LOCAL_INPUT_CHARS) {
      candidates.splice(0, Math.min(2, candidates.length - 1))
    }
    await run('chat', async (job) => {
      const result = await api.call('localModelChat', job.id, model, candidates)
      if (job.cancelled || !mounted.current) return
      setHistory([...candidates, { role: 'assistant', content: result.text }])
      setPrompt('')
    })
  }

  async function check() {
    const name = model
    if (!name) return
    await run('check', async (job) => {
      const { text, ...stats } = await api.call('localModelChat', job.id, name, [{ role: 'user', content: LOCAL_CHECK_PROMPT }])
      if (!job.cancelled && mounted.current) {
        const normalized = text.trim().replace(/^`+|`+$/g, '').replace(/\s+/g, '').replace(/;$/, '')
        setResults((prior) => ({ ...prior, [name]: { stats, matched: normalized === 'i<items.length' } }))
      }
    })
  }

  async function draftEdit() {
    if (!source || !prompt.trim() || !model || busy) return
    const selected = source
    const content = 'Draft a replacement for this single source file. Return only the complete replacement file, without Markdown or explanation. Make the smallest change and keep all unrelated code. Do not suggest commands.\nRequested change: ' + prompt.trim() + '\n\nFile: ' + selected.name + '\n' + selected.source
    if (content.length > LOCAL_INPUT_CHARS) { setError('Shorten the edit request or choose a smaller source file.'); return }
    setPatch(null)
    setCheckOutput('')
    await run('draft', async (job) => {
      const result = await api.call('localModelChat', job.id, model, [{ role: 'user', content }])
      if (job.cancelled || !mounted.current) return
      const fenced = result.text.match(/^\s*```[^\n]*\n([\s\S]*?)\n```\s*$/)
      setPatch({ id: selected.id, original: selected.source, replacement: fenced ? fenced[1] + '\n' : result.text })
    })
  }

  async function fileOperation(action: 'check' | 'apply') {
    if (!source || fileAction) return
    const current = source
    const candidate = patch?.id === current.id ? patch : null
    setFileAction(true)
    setError('')
    setCheckOutput('')
    try {
      if (action === 'check') {
        const result = await api.call('localModelCheckFile', current.id, candidate?.replacement ?? current.source)
        if (mounted.current) setCheckOutput((result.ok ? 'Passed: ' : 'Failed: ') + result.output)
      } else if (candidate) {
        const updated = await api.call('localModelApply', current.id, candidate.original, candidate.replacement)
        if (mounted.current) { setSource(updated); setPatch(null); setCheckOutput('Saved ' + updated.name + '.') }
      }
    } catch (e) { showError(e) }
    finally { if (mounted.current) setFileAction(false) }
  }

  const installed = status?.models ?? []
  const picks = status ? LOCAL_MODELS.map((entry) => {
    const present = installed.some((m) => m.name === entry.name)
    return { entry, present, fit: modelFit(entry, status.ram, status.disk, present) }
  }) : []
  const best = picks.filter(({ fit }) => fit === 'Fits').at(-1)
  const checkResult = results[model]
  const diff = patch ? changedLines(patch.original, patch.replacement) : null
  const warningLabels = [...new Set([
    ...history.filter((message) => message.role === 'assistant').flatMap((message) => commandWarnings(message.content)),
    ...commandWarnings(output),
    ...commandWarnings(patch?.replacement ?? '')
  ])]

  return (
    <section className="local-models scroll" aria-label="Local Models">
      <header className="surface-heading"><h1>Local Models</h1><p>Run open models with Ollama. No Claude or Codex fallback.</p></header>
      <div className="local-models-row">
        <button type="button" className="btn" disabled={refreshing || !!busy || fileAction} onClick={() => void refresh()}>{refreshing ? 'Checking…' : 'Refresh Ollama'}</button>
        {status && <span>{status.arch} · {(status.ram / GiB).toFixed(0)} GB memory · {status.disk === null ? 'disk space unknown' : `${gb(status.disk)} GB free on model volume`}</span>}
      </div>
      {status?.error && <p role="status">{status.error} <button type="button" className="btn" onClick={() => void api.call('openExternal', 'https://ollama.com/download/mac').catch(showError)}>Get Ollama for Mac</button></p>}
      {error && <p className="local-model-error" role="alert">{error}</p>}
      <section aria-label="Model recommendations">
        <h2>Best fit for this Mac</h2>
        <p>Estimates for an 8K context. Other apps and longer prompts can raise memory use. Download size is not RAM usage.</p>
        {picks.map(({ entry, present, fit }) => (
          <div className="local-model-card" key={entry.name}>
            <div><strong>{entry.label}</strong>{best?.entry.name === entry.name && <span className="pill">Best fit</span>}
              <small>{entry.use} · {gb(entry.bytes)} GB download · {entry.ram} GB suggested memory · {fit}</small></div>
            {present ? <button type="button" className="btn" disabled={!!busy || fileAction || model === entry.name} onClick={() => choose(entry.name)}>{model === entry.name ? 'Selected' : 'Use model'}</button> :
              <button type="button" className="btn" disabled={!!busy || fileAction || refreshing || !!status?.error || fit !== 'Fits'} onClick={() => void install(entry.name)}>Download</button>}
          </div>
        ))}
      </section>
      <section aria-label="Coding chat">
        <h2>Local coding chat</h2>
        <p>Draft tests, explain code, or fix one attached file. Nothing is saved until you approve the replacement. Arbitrary shell commands are blocked.</p>
        <div className="local-models-row">
          <label>Installed model <select value={model} disabled={!!busy || fileAction || !installed.length} onChange={(e) => choose(e.target.value)}>
            {!installed.length && <option value={model}>{model || 'No local models found'}</option>}
            {installed.map((m) => <option value={m.name} key={m.name}>{m.name}</option>)}
          </select></label>
          <button type="button" className="btn" disabled={!!busy || fileAction || !model || refreshing || !!status?.error} onClick={() => void check()}>Try a coding check</button>
          <button type="button" className="btn" disabled={!!busy || !history.length} onClick={() => setHistory([])}>New chat</button>
        </div>
        {checkResult && <p role="status">Loop check: {checkResult.matched ? 'matched expected answer' : 'did not match expected answer'} · {(checkResult.stats.elapsedMs / 1000).toFixed(1)}s{checkResult.stats.tokensPerSecond !== null ? ` · ${checkResult.stats.tokensPerSecond.toFixed(1)} tokens/s` : ''}. One short check, not a quality benchmark.</p>}
        {warningLabels.length > 0 && <p role="alert" className="local-model-error">{warningLabels.join(' · ')}. Not executed.</p>}
        {history.map((message, i) => <div className="local-model-message" key={i}><strong>{message.role === 'user' ? 'You' : 'Local model'}</strong><pre>{message.content}</pre></div>)}
        {output && <div className="local-model-message"><strong>Local model</strong><pre>{output}</pre></div>}
        <form onSubmit={(e) => void send(e)}>
          <label htmlFor="local-model-prompt">Coding prompt</label>
          <textarea id="local-model-prompt" value={prompt} maxLength={12000} disabled={!!busy} onChange={(e) => setPrompt(e.target.value)} placeholder="Draft tests for this function…" />
          <div className="local-models-row">
            <button type="button" className="btn" disabled={!!busy || fileAction} onClick={() => void addSource()}>Attach source file</button>
            {source && <button type="button" className="btn" disabled={!!busy || fileAction} onClick={() => { setSource(null); setPatch(null); setCheckOutput('') }} aria-label={`Remove ${source.name}`}>{source.name} ×</button>}
            <button type="submit" className="btn" disabled={!!busy || fileAction || refreshing || !!status?.error || !model || !prompt.trim()}>Ask locally</button>
            <button type="button" className="btn" disabled={!!busy || fileAction || refreshing || !!status?.error || !source || !model || !prompt.trim()} onClick={() => void draftEdit()}>Draft file edit</button>
          </div>
        </form>
      </section>
      {source && <section aria-label="Review local changes">
        <h2>Review changes to {source.name}</h2>
        <p>Commands suggested by the model are untrusted text. Relay never runs them. The approved JavaScript check parses text only.</p>
        {patch && <>
          {diff && <div className="local-model-message"><strong>Changes from line {diff.start}</strong><pre aria-label="Proposed diff">
            {diff.removed.map((line, i) => <span className="local-diff-remove" key={i}>{'- ' + line + '\n'}</span>)}
            {diff.added.map((line, i) => <span className="local-diff-add" key={i}>{'+ ' + line + '\n'}</span>)}
          </pre></div>}
          <label htmlFor="local-replacement">Proposed replacement (editable)</label>
          <textarea id="local-replacement" value={patch.replacement} maxLength={12000} disabled={!!busy || fileAction} onChange={(e) => { setCheckOutput(''); setPatch({ ...patch, replacement: e.target.value }) }} />
          <button type="button" className="btn" disabled={!!busy || fileAction || !patch.replacement.trim() || patch.replacement === patch.original} onClick={() => void fileOperation('apply')}>Approve and write file</button>
        </>}
        {source.canCheck && <button type="button" className="btn" disabled={!!busy || fileAction || (patch !== null && !patch.replacement.trim())} onClick={() => void fileOperation('check')}>Run only node --check{patch ? ' on draft' : ''}</button>}
        {checkOutput && <pre className="local-model-message" role="status">{checkOutput}</pre>}
      </section>}
      {busy && <div className="local-model-job"><span role="status">{progress}</span><button type="button" className="btn" onClick={() => {
        const job = active.current
        if (!job) return
        job.cancelled = true
        setProgress('Stopping…')
        void api.call('localModelStop', job.id).catch(showError)
      }}>Stop</button></div>}
    </section>
  )
}
