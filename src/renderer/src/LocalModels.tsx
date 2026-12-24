import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { LOCAL_CHECKS, LOCAL_CONTEXT, LOCAL_CONTEXTS, localLabel, localModelInfo, localPages, memoryNeed, modelFit, searchModels, suggestions, type LocalDownload, type LocalFind, type LocalModel, type LocalPrefs, type LocalStatus } from '../../shared/localModels'
import { I } from './icons'
import { gb, MemoryPicture } from './localMemory'
import { api, newChat, getState, safe, set, toast, useStore } from './store'
import './local-models.css'

type Check = { passed: boolean[]; running: boolean; seconds?: number }
const disk = (bytes: number) => `${(bytes / 1e9).toFixed(1).replace(/\.0$/, '')} GB`
const LEFT = (d: LocalDownload) => {
  if (!d.perSecond || !d.total) return ''
  const minutes = Math.ceil((d.total - d.done) / d.perSecond / 60)
  return minutes > 90 ? `, about ${Math.round(minutes / 60)} hours left` : `, ${minutes} min left`
}

export function useLocalDownload(): LocalDownload | null {
  const [download, setDownload] = useState<LocalDownload | null>(null)
  useEffect(() => {
    const off = api.on(({ type, data }) => { if (type === 'local-download') setDownload(data ?? null) })
    void api.call('localDownload').then((d) => setDownload(d ?? null)).catch(() => undefined)
    return off
  }, [])
  return download
}

export function LocalDownloadMark() {
  const d = useLocalDownload()
  if (!d) return null
  return <small className="lm-mark">{d.state === 'failed' ? 'Stopped' : d.total ? `${Math.floor(d.done / d.total * 100)}%` : ''}</small>
}

export function LocalModelsPage() {
  const [status, setStatus] = useState<LocalStatus | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [sure, setSure] = useState<string | null>(null)
  const [found, setFound] = useState<LocalFind[]>([])
  const [loading, setLoading] = useState<string | null>(null)
  const [checks, setChecks] = useState<Record<string, Check>>({})
  const [readers, setReaders] = useState<{ model: string; effort: string }[]>([])
  const [typed, setTyped] = useState('')
  const [note, setNote] = useState('')
  const [looking, setLooking] = useState(false)
  const [opening, setOpening] = useState(false)
  const theme = useStore((s) => s.settings?.theme)
  const download = useLocalDownload()
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<(HTMLElement | null)[]>([])
  const picture = useRef<MemoryPicture | null>(null)
  const alive = useRef(true)
  // How many looks in a row have failed. One miss after a good look is no news, three are.
  const [misses, setMisses] = useState(0)

  const refresh = async () => {
    const next = await api.call('localModelsStatus').catch(() => null)
    if (!alive.current) return
    if (!next) return setMisses((n) => n + 1)
    setMisses(0)
    setStatus(next)
    if (!next.error) { set({ localModels: next.models }); setOpening(false) } else setHover(null)
  }
  useEffect(() => {
    alive.current = true
    void refresh()
    void api.call('crConfig').then((cfg) => { if (alive.current) setReaders(cfg.reviewers) }).catch(() => undefined)
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, 2500)
    const off = api.on(({ type, data }) => {
      if (type === 'local-download' && !data) void refresh()
      if (type === 'local-check' && data?.name) setChecks((c) => ({ ...c, [data.name]: { passed: data.passed, running: true } }))
    })
    return () => { alive.current = false; clearInterval(timer); off() }
  }, [])

  const models = status?.models ?? []
  const have = models.map((m) => m.name)
  const query = typed.trim()
  // Searching looks through the known models by name or job. Anything else needs its exact name.
  const listed: LocalFind[] = !status ? [] : query ? searchModels(query, have) : suggestions(status.ram, have)
  const offers = status ? [...listed, ...found.filter((f) => !have.includes(f.name) && !listed.some((s) => s.name === f.name) && (!query || `${localLabel(f.name)} ${f.name}`.toLowerCase().includes(query.toLowerCase())))] : []
  if (download && !have.includes(download.name) && !offers.some((o) => o.name === download.name)) offers.push({ name: download.name, bytes: download.total })
  const needOf = (name: string) => models.find((m) => m.name === name)?.need ?? memoryNeed(offers.find((o) => o.name === name)?.bytes ?? 0)
  const loadedNames = status?.loaded.map((m) => m.name) ?? []
  const main = loading ?? loadedNames[0] ?? null
  const held = loading ? needOf(loading) : status?.loaded.reduce((sum, m) => sum + m.bytes, 0) ?? 0
  const seen = [hover, picked, open].find((n) => n && (have.includes(n) || offers.some((o) => o.name === n))) ?? null
  const preview = seen && seen !== main && !loadedNames.includes(seen) && !status?.error ? { name: localLabel(seen), bytes: needOf(seen) } : null
  const checking = Object.keys(checks).find((n) => checks[n].running) ?? null
  const busy = loading ? 'load' as const : checking || status?.working ? 'work' as const : null
  const mainLabel = main ? localLabel(main) + (loadedNames.length > 1 && !loading ? ` and ${loadedNames.length - 1} more` : '') : ''

  useEffect(() => {
    if (!canvas.current || !status) return
    picture.current ??= new MemoryPicture(canvas.current, labels.current as HTMLElement[])
    picture.current.show({ ram: status.ram, used: status.used ?? 0, loaded: main && !status.error ? { name: mainLabel, bytes: held } : null, preview, busy })
  }, [status, main, mainLabel, held, preview?.name, preview?.bytes, busy, theme])
  useEffect(() => () => { picture.current?.stop(); picture.current = null }, [])

  const act = async (work: Promise<unknown>) => { const ok = await work.then(() => true, (e: Error) => { toast(e.message); return false }); await refresh(); return ok }
  const load = async (name: string) => { setLoading(name); setPicked(null); await act(api.call('localLoad', name)); if (alive.current) setLoading(null) }
  const change = async (name: string, patch: Partial<LocalPrefs>) => {
    setStatus((s) => s && { ...s, models: s.models.map((m) => m.name === name ? { ...m, prefs: { ...m.prefs, ...patch } } : m) })
    await act(api.call('localSet', name, patch))
  }
  const check = async (name: string) => {
    setChecks((c) => ({ ...c, [name]: { passed: [], running: true } }))
    const result = await api.call('localCheck', name).catch((e: Error) => { if (alive.current) toast(e.message); return null })
    if (!alive.current) return
    setChecks((c) => { const { [name]: _, ...rest } = c; return result ? { ...rest, [name]: { passed: result.passed, seconds: result.seconds, running: false } } : rest })
    void refresh()
  }
  const chat = async (name: string) => {
    set({ settingsOpen: false })
    await newChat(null)
    const id = getState().currentSessionId
    if (id) await safe(api.call('updateSession', id, { model: localModelInfo(name).id, effort: 'low' }))
  }
  const review = async (name: string) => {
    const id = localModelInfo(name).id
    const on = readers.some((r) => r.model === id)
    if (!on && readers.length >= 6) return toast('Six reviewers is the limit')
    const cfg = await safe(api.call('crSetConfig', { reviewers: on ? readers.filter((r) => r.model !== id) : [...readers, { model: id, effort: 'low' }] } as Parameters<typeof api.call<'crSetConfig'>>[1]))
    if (cfg) setReaders(cfg.reviewers)
  }
  const remove = async (name: string) => { setSure(null); if (await act(api.call('localRemove', name))) { setOpen(null); setPicked(null); toast(`${localLabel(name)} is gone`) } }
  const look = async (e: FormEvent | MouseEvent) => {
    e.preventDefault()
    if (!query || looking || offers.length) return
    setLooking(true); setNote('')
    try {
      const hit = await api.call('localFind', typed)
      setFound((f) => [...f.filter((x) => x.name !== hit.name), hit])
      setPicked(hit.name); setHover(null); setTyped('')
      if (have.includes(hit.name)) setNote('You already have it.')
    } catch (error) { setNote((error as Error).message) }
    finally { setLooking(false) }
  }

  const again = <button type="button" className="btn sm" onClick={() => { setMisses(0); void refresh() }}>Try again</button>
  if (!status) return misses ? <p className="lm-wait" role="alert">Could not look at this Mac. {again}</p> : <p className="lm-wait" role="status">Looking at this Mac…</p>
  const say = words()
  function words(): { title: string; sub: string; bad?: boolean; button?: ReactNode } {
    const s = status!
    if (s.error) return {
      title: s.opensOllama ? 'Ollama is closed' : 'Ollama is not installed', sub: 'Local models run through it.',
      button: s.opensOllama ? <button type="button" className="btn" disabled={opening} onClick={() => { setOpening(true); void act(api.call('openOllama')) }}>{opening ? 'Opening' : 'Open Ollama'}</button>
        : <button type="button" className="btn" onClick={() => void safe(api.call('openExternal', 'https://ollama.com/download/mac'))}>Get Ollama</button>
    }
    if (preview && seen) {
      const fit = modelFit(preview.bytes, s.ram, s.used)
      const spare = s.ram - (s.used ?? 0) - preview.bytes
      const button = have.includes(seen) ? <button type="button" className="btn" disabled={!!busy} onClick={() => void load(seen)}>Load</button> : undefined
      if (fit === 'big') return { title: `${preview.name} is too big`, sub: `It needs about ${gb(preview.bytes)}. This Mac can give a model about ${gb(s.ram * 0.75)}.`, bad: true }
      return fit === 'tight' ? { title: `${preview.name} is a tight fit`, sub: `Close about ${gb(-spare)} of apps first, or it may run slowly.`, bad: true, button } : { title: `${preview.name} fits`, sub: `About ${gb(spare)} stays free.`, button }
    }
    if (!main) return { title: 'No model is loaded', sub: s.models.length && !s.models.some((m) => m.prefs.auto) ? 'Load one before you use it.' : 'One loads by itself when you need it.' }
    if (loading) return { title: `Loading ${mainLabel}`, sub: 'Only the first answer waits for this.' }
    const over = (s.used ?? 0) + held - s.ram
    const button = busy ? undefined : <button type="button" className="btn" onClick={() => void act(Promise.all(loadedNames.map((n) => api.call('localUnload', n))))}>Unload</button>
    if (over > 0) return { title: `${mainLabel} is loaded, but tight`, sub: `It takes ${gb(over)} more than is free, so it may run slowly.`, bad: true, button }
    if (busy) return { title: `${mainLabel} is working`, sub: 'Nothing leaves this Mac.' }
    return { title: `${mainLabel} is ready`, sub: models.find((m) => m.name === main)?.prefs.keep ? 'Stays loaded until you unload it.' : 'Unloads after 5 quiet minutes.', button }
  }
  const point = (name: string) => ({
    // Not pointerenter: it also fires when the list moves under a mouse that is resting.
    onPointerMove: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') setHover(name) },
    onPointerLeave: () => setHover((h) => h === name ? null : h)
  })

  return (
    <section className="lm" aria-label="Local Models">
      {misses > 2 && <p className="lm-wait" role="alert">This may be out of date: could not look at this Mac. {again}</p>}
      <div className="lm-top">
        <div className="lm-say">
          <div role="status"><h3 className={say.bad ? 'bad' : ''}>{say.title}</h3><p>{say.sub}</p></div>
          {say.button}
        </div>
        <div className="lm-mem" role="img" aria-label={`Memory of this Mac, ${gb(status.ram)}. ${status.used === null ? '' : `Mac and apps use ${gb(status.used)}. `}${say.title}. ${say.sub}`}>
          <canvas ref={canvas} />
          {[0, 1, 2].map((i) => <div key={i} className={`lm-l l${i}`} ref={(el) => { labels.current[i] = el }} aria-hidden="true"><b /><span /></div>)}
          <div className="lm-cap" aria-hidden="true"><span>This Mac’s memory, </span>{gb(status.ram)}</div>
        </div>
      </div>
      {!status.error && <>
        <h4>On this Mac</h4>
        {models.map((m) => <Installed key={m.name} m={m} open={open === m.name} loaded={loadedNames.includes(m.name)} busy={busy !== null && main === m.name} locked={!!busy || !!status.working}
          check={checks[m.name] ?? (m.checks && { ...m.checks, running: false })} reader={readers.some((r) => r.model === localModelInfo(m.name).id)} sure={sure === m.name} point={point(m.name)} see={seen === m.name && !!preview}
          toggle={() => { setOpen(open === m.name ? null : m.name); setPicked(null); setSure(null) }} change={(p) => void change(m.name, p)} onCheck={() => void check(m.name)} onChat={() => void chat(m.name)} onReview={() => void review(m.name)}
          ask={(v) => setSure(v ? m.name : null)} remove={() => void remove(m.name)} />)}
        {!models.length && <p className="lm-none">None yet. Get one below.</p>}
        <h4>Get another{status.disk !== null && <span>{disk(status.disk)} of disk free</span>}</h4>
        <form className="lm-add" role="search" onSubmit={look}>
          <input id="lm-name" type="search" aria-label="Search models" placeholder="A name, or what it’s for: images, code, long" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => { setTyped(e.target.value); setNote(''); setPicked(null) }} />
        </form>
        {offers.map((o) => <Offer key={o.name} o={o} status={status} download={download?.name === o.name ? download : null} other={!!download && download.name !== o.name} see={seen === o.name && !!preview} point={point(o.name)}
          pick={() => setPicked(picked === o.name ? null : o.name)} act={(work) => void act(work)} />)}
        {!!query && !offers.length && <div className="lm-m"><div className="lm-r">
          <span className="lm-n"><b>Nothing here called “{query}”</b><small>If you know its exact name, look it up on ollama.com.</small></span>
          <button type="button" className="btn" disabled={looking} onClick={look}>{looking ? 'Looking' : 'Look up'}</button>
        </div></div>}
        <p className="lm-err" role="status">{note}</p>
      </>}
    </section>
  )
}

function Offer({ o, status, download: d, other, see, point, pick, act }: { o: LocalFind & { use?: string }; status: LocalStatus; download: LocalDownload | null; other: boolean; see: boolean; point: object; pick: () => void; act: (work: Promise<unknown>) => void }) {
  const fit = modelFit(memoryNeed(o.bytes), status.ram, status.used)
  const room = status.disk === null || status.disk > o.bytes + 2e9
  const label = localLabel(o.name)
  const line = !d ? o.use ?? (label === o.name ? 'From ollama.com' : o.name) : d.state === 'failed' ? d.error : `${d.state === 'paused' ? 'Paused at ' : ''}${disk(d.done)}${d.total ? ` of ${disk(d.total)}` : ''}${d.state === 'running' ? LEFT(d) : ''}`
  return <div className={`lm-m${see ? ' see' : ''}`} {...point}>
    {d && <div className="lm-fill" style={{ width: `calc(${d.total ? d.done / d.total * 100 : 0}% + 20px)` }} />}
    <div className="lm-r">
      <button type="button" className="lm-n" onClick={pick}><b>{label}</b><small className={d?.state === 'failed' ? 'bad' : ''} role={d ? 'status' : undefined}>{line}</small></button>
      {d ? <>
        {d.state === 'running' ? <button type="button" className="btn" onClick={() => act(api.call('localPause'))}>Pause</button>
          : <button type="button" className="btn" onClick={() => act(api.call('localPull', o.name, o.bytes))}>{d.state === 'paused' ? 'Resume' : 'Try again'}</button>}
        <button type="button" className="btn" onClick={() => act(api.call('localStop'))}>Stop</button>
      </> : <>
        <span className={`lm-w ${fit}`}>{fit !== 'tight' && <I n={fit === 'fits' ? 'check' : 'x'} s={14} />}{room || fit === 'big' ? { fits: 'Fits', tight: 'Tight', big: 'Too big' }[fit] : 'Not enough disk'}</span>
        {fit !== 'big' && room && <button type="button" className="btn" aria-label={`Get, ${disk(o.bytes)}, ${label}`} disabled={other} onClick={() => act(api.call('localPull', o.name, o.bytes))}>Get, {disk(o.bytes)}</button>}
      </>}
    </div>
  </div>
}

function Installed({ m, open, loaded, busy, locked, check, reader, sure, see, point, toggle, change, onCheck, onChat, onReview, ask, remove }: {
  m: LocalModel; open: boolean; loaded: boolean; busy: boolean; locked: boolean; check: Check | null; reader: boolean; sure: boolean; see: boolean; point: object
  toggle: () => void; change: (p: Partial<LocalPrefs>) => void; onCheck: () => void; onChat: () => void; onReview: () => void; ask: (v: boolean) => void; remove: () => void
}) {
  const label = localLabel(m.name)
  const missed = check && !check.running && (check.passed[0] === false || check.passed[1] === false)
  return <div className={`lm-m${see ? ' see' : ''}`} {...point}>
    <div className="lm-r">
      <button type="button" className="lm-n x" aria-expanded={open} onClick={toggle}><I n="chevr" s={15} /><span><b>{label}</b><small>{m.images ? 'Text and images' : 'Text only'} · {disk(m.size)}</small></span></button>
      <span className="lm-w fits">{busy ? <span className="lm-dots" role="img" aria-label="Working"><i /><i /><i /></span> : loaded && <><I n="check" s={14} />Loaded</>}</span>
      <button type="button" className="btn" aria-label={`Chat with ${label}`} onClick={onChat}>Chat</button>
    </div>
    <div className={`lm-more${open ? ' o' : ''}`} inert={!open}><div>
      <div className="lm-o"><span>Reads at once<small>More pages take more memory</small></span>
        <Choice label="Reads at once" disabled={locked} value={m.prefs.ctx} options={LOCAL_CONTEXTS.filter((c) => c === LOCAL_CONTEXT || !m.context || c <= m.context).map((c) => [c, `${localPages(c)} pages`])} pick={(ctx) => change({ ctx })} /></div>
      <div className="lm-o"><span>Loads when needed<small>{m.prefs.auto ? 'Starts as you write to it, or when a review needs it' : 'Only loads when you press Load'}</small></span>
        <label className="sw"><input type="checkbox" role="switch" aria-label={`${label} loads when needed`} checked={m.prefs.auto} onChange={() => change({ auto: !m.prefs.auto })} /><span className="tr"><span className="kn" /></span></label></div>
      <div className="lm-o"><span>Stays loaded</span>
        <Choice label="Stays loaded" disabled={locked} value={Number(m.prefs.keep)} options={[[0, '5 minutes'], [1, 'Until I unload it']]} pick={(v) => change({ keep: !!v })} /></div>
      <div className="lm-o"><span>Extra reader in Code review<small>{missed ? 'It missed a bug in the checks, so keep your other reviewers' : 'Never replaces your other reviewers'}</small></span>
        <label className="sw"><input type="checkbox" role="switch" aria-label={`${label} reads in Code review`} checked={reader} onChange={onReview} /><span className="tr"><span className="kn" /></span></label></div>
      <div className="lm-o"><span>Three short checks<small>{check?.running ? 'Running on this Mac' : check ? `Took ${check.seconds} seconds` : 'Real jobs, on this Mac'}</small></span>
        <button type="button" className="btn" disabled={locked && !check?.running} onClick={() => check?.running ? void api.call('localCheckStop') : onCheck()}>{check?.running ? 'Stop' : check ? 'Check again' : 'Check it'}</button></div>
      {check && <div className="lm-k" aria-live="polite">{LOCAL_CHECKS.map((job, i) => {
        const ok = check.passed[i]
        return <div key={job}><b>{job}</b>{ok === undefined ? <span>{check.running && i === check.passed.length ? 'Trying' : 'Next'}</span> : ok ? <span className="fits">{i === 2 ? 'Did it right' : 'Found it'}</span> : <span className="bad">{i === 2 ? 'Got it wrong' : 'Missed it'}</span>}</div>
      })}</div>}
      <div className="lm-o">{sure
        ? <><span>Remove it? To use it again, you download {disk(m.size)}.</span><button type="button" className="btn pr" onClick={remove}>Remove</button><button type="button" className="btn" onClick={() => ask(false)}>Keep</button></>
        : <><span /><button type="button" className="btn gh" disabled={busy} onClick={() => ask(true)}>Remove, frees {disk(m.size)}</button></>}</div>
    </div></div>
  </div>
}

function Choice({ label, value, options, pick, disabled }: { label: string; value: number; options: [number, string][]; pick: (v: number) => void; disabled: boolean }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) =>
    <button key={v} type="button" aria-pressed={v === value} className={v === value ? 'on' : ''} disabled={disabled} onClick={() => { if (v !== value) pick(v) }}>{text}</button>)}</div>
}
