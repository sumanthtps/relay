import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, CornerDownRight, Mic, RotateCcw, Search, Settings2, Trash2, Volume2, VolumeX, X } from 'lucide-react'
import type { Api } from '../../preload/api'
import type { DiaRun } from '../../shared/dia-light'
import { DROPS, fragment, vertex } from './light/shader'
import { api, openSession, safe, set, useStore } from './store'
import './dia-home.css'

type Setup = Awaited<ReturnType<Api['diaSetup']>>
type Prefs = Awaited<ReturnType<Api['diaPrefs']>>

function useDiaData() {
  const [runs, setRuns] = useState<DiaRun[]>()
  const [prefs, setPrefs] = useState<Prefs>()
  const [setup, setSetup] = useState<Setup>()
  const [tasks, setTasks] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    const access = () => void safe(api.call('diaSetup')).then((x) => { if (alive && x) setSetup(x) })
    const load = () => {
      void safe(api.call('diaRuns')).then((x) => { if (alive && x) setRuns(x) })
      void safe(api.call('diaPrefs')).then((x) => { if (alive && x) setPrefs(x) })
      void safe(api.call('diaState')).then((x) => { if (alive && x) setTasks(x.settings.tasks ?? []) })
    }
    load()
    access()
    const off = api.on((e) => { if (e.type === 'dia') load(); if (e.type === 'status') access() })
    window.addEventListener('focus', access)
    return () => { alive = false; off(); window.removeEventListener('focus', access) }
  }, [])
  return { runs, prefs, setup, tasks }
}

// The same light that hangs from the top of the screen. It leans towards the pointer.
function Light() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current!
    const gl = el.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false })
    if (!gl) return
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const a = gl.getAttribLocation(program, 'a')
    gl.enableVertexAttribArray(a)
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
    const u = (name: string) => gl.getUniformLocation(program, name)
    const at = Object.fromEntries(['R', 'P', 'T', 'D', 'A', 'K', 'L', 'S', 'Q', 'b', 'z', 'mv'].map((n) => [n, u(n)]))
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    const W = 340, H = 190, ratio = Math.min(devicePixelRatio || 1, 2)
    el.width = W * ratio
    el.height = H * ratio
    gl.viewport(0, 0, el.width, el.height)
    const spot = { x: W / 2, y: H / 2, vx: 0, vy: 0 }, to = { x: W / 2, y: H / 2 }
    const lean = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2), far = Math.hypot(dx, dy) || 1, pull = Math.min(26, far / 14)
      to.x = W / 2 + (dx / far) * pull
      to.y = H / 2 + (dy / far) * pull * 0.6
    }
    addEventListener('pointermove', lean)
    let id = 0, last = 0
    const draw = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000)
      last = now
      for (const k of ['x', 'y'] as const) { const v = k === 'x' ? 'vx' : 'vy'; spot[v] += ((to[k] - spot[k]) * 60 - spot[v] * 9) * dt; spot[k] += spot[v] * dt }
      const dark = !!el.closest('.dk')
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(at.R, W, H)
      for (const [n, v] of [['P', ratio], ['T', calm.matches ? 4 : now / 1000], ['D', dark ? 1 : 0], ['A', 0], ['K', 0], ['L', 1], ['S', 1], ['Q', 0]] as const) gl.uniform1f(at[n], v)
      gl.uniform4fv(at.b, Array.from({ length: DROPS }, (_, i) => (i ? [0, 0, 0, 0] : [spot.x, spot.y, 46, 0])).flat())
      gl.uniform2f(at.z, 1, 1)
      gl.uniform3f(at.mv, 0, 0, 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (!calm.matches) id = requestAnimationFrame(draw)
    }
    id = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(id); removeEventListener('pointermove', lean); gl.getExtension('WEBGL_lose_context')?.loseContext() }
  }, [])
  return <canvas ref={canvas} className="dh-light" aria-hidden="true" />
}

const access = [
  { key: 'accessibility', name: 'Accessibility', why: 'to click and type for you', open: () => api.call('diaAccessibility', true).then((ok) => (ok ? undefined : api.call('diaOpenAccessibilitySettings'))) },
  { key: 'screen', name: 'Screen Recording', why: 'to see apps that hide their buttons', open: () => api.call('diaOpenScreenSettings') },
  { key: 'microphone', name: 'Microphone', why: 'to hear you', open: () => api.call('diaRequestMicrophone').then((ok) => (ok ? undefined : api.call('diaOpenMicrophoneSettings'))) }
] as const
const allowed = (setup: Setup, key: (typeof access)[number]['key']) => (key === 'accessibility' ? setup.accessibility : setup[key] === 'granted')

function day(at: number) {
  const start = new Date().setHours(0, 0, 0, 0)
  if (at >= start) return 'Today'
  if (at >= start - 86400000) return 'Yesterday'
  return new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
}
const examples = ['Tidy the files on my desktop into folders', 'Show me where to change my display name', 'In the background, compare three noise-cancelling headphones']

export function DiaHome() {
  const { runs, prefs, setup, tasks } = useDiaData()
  const sessions = useStore((s) => s.sessions)
  const approvals = useStore((s) => s.approvals)
  const [text, setText] = useState('')
  const [after, setAfter] = useState<DiaRun>()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const ask = (task: string, from?: string) => {
    if (!task.trim()) return
    void safe(api.call('diaLightFrom', task.trim(), from))
    setText('')
    setAfter(undefined)
  }
  const missing = setup ? access.filter((a) => a.key !== 'microphone' && !allowed(setup, a.key)) : []
  const signedOut = setup && setup.codex !== 'ready' && setup.claude !== 'ready'
  const rows = tasks.flatMap((id) => sessions.find((s) => s.id === id) ?? []).map((s) => ({
    id: s.id, title: s.title.replace(/^Dia · /, ''),
    state: approvals.some((a) => a.sessionId === s.id) || s.status === 'awaiting_approval' ? 'needs' : s.status === 'running' || s.status === 'planning' ? 'working' : s.status === 'error' ? 'failed' : 'done'
  }))
  const days = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out: [string, DiaRun[]][] = []
    for (const r of runs ?? []) {
      if (q && !JSON.stringify([r.task, r.say, r.steps, r.notes]).toLowerCase().includes(q)) continue
      const name = day(r.at)
      if (out.at(-1)?.[0] !== name) out.push([name, []])
      out.at(-1)![1].push(r)
    }
    return out
  }, [runs, query])
  return (
    <div className="dia-home scroll">
      <header className="drag">{prefs && <button className="ib nodrag" aria-label="Dia’s voice" aria-pressed={prefs.voice} title={prefs.voice ? 'Mute her voice' : 'Turn her voice on'} onClick={() => void safe(api.call('diaSetPrefs', { voice: !prefs.voice }))}>{prefs.voice ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>}
        <button className="ib nodrag" aria-label="Dia settings" title="Dia settings" onClick={() => set({ settingsOpen: true, settingsTab: 'dia' })}><Settings2 size={16} /></button></header>
      <main>
        <Light />
        <form className="dh-ask" onSubmit={(e) => { e.preventDefault(); ask(text, after?.id) }}>
          {after && <div className="dh-after"><CornerDownRight size={14} /><span>{after.task}</span><button type="button" className="ib" aria-label="Start fresh" title="Start fresh" onClick={() => setAfter(undefined)}><X size={14} /></button></div>}
          <textarea ref={box} rows={1} value={text} aria-label="Ask Dia" placeholder={after ? 'What next?' : 'What should I do?'} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text, after?.id) } }} />
          {text.trim() ? <button className="dh-go" aria-label="Ask" title="Ask"><ArrowUp size={18} /></button>
            : <button type="button" className="dh-go" aria-label="Talk to Dia" title="Talk" onClick={() => void safe(api.call('diaLightTalk'))}><Mic size={18} /></button>}
        </form>
        <p className="dh-hint">{prefs?.wake && prefs.listening ? 'Say “Hey Dia” or press ⌘⇧J, in any app' : 'Press ⌘⇧J in any app'}</p>

        {(missing.length > 0 || signedOut) && <section className="dh-need">
          {signedOut && <div><span>Dia needs Codex or Claude Code signed in.</span><button className="btn" onClick={() => set({ settingsOpen: true, settingsTab: 'accounts' })}>Sign in</button></div>}
          {missing.map((a) => <div key={a.key}><span>Dia needs {a.name} {a.why}.</span><button className="btn" onClick={() => void safe(a.open())}>Allow</button></div>)}
        </section>}

        {rows.length > 0 && <section>
          <h2>In the background</h2>
          {rows.map((r) => <div key={r.id} className={'dh-task ' + r.state}>
            <button className="dh-main" onClick={() => void openSession(r.id)}><span>{r.title}</span><small>{{ needs: 'Needs you', working: 'Working', failed: 'Failed', done: 'Done' }[r.state]}</small></button>
            <button className="ib" aria-label="Remove from list" title="Remove from list" onClick={() => void safe(api.call('diaTrackAssistantTask', r.id, false))}><X size={14} /></button>
          </div>)}
        </section>}

        {runs && runs.length > 6 && <label className="dh-find"><Search size={15} /><input value={query} placeholder="Search what Dia did" aria-label="Search what Dia did" onChange={(e) => setQuery(e.target.value)} /></label>}
        {days.map(([name, list]) => <section key={name}>
          <h2>{name}</h2>
          <ol>
            {list.map((r) => {
              const apps = [...new Set(r.steps.map((s) => s.app))].filter(Boolean)
              const shown = open === r.id
              return <li key={r.id} className={r.ok ? '' : 'off'}>
                <button className="dh-main" aria-expanded={shown} onClick={() => setOpen(shown ? '' : r.id)}>
                  <span>{r.task}</span>
                  <small>{r.say}</small>
                </button>
                <div className="dh-do">
                  <button className="ib" aria-label="Follow up" title="Follow up" onClick={() => { setAfter(r); box.current?.focus() }}><CornerDownRight size={15} /></button>
                  <button className="ib" aria-label="Do again" title="Do again" onClick={() => ask(r.task)}><RotateCcw size={15} /></button>
                  <button className="ib" aria-label="Details" title="Details" aria-expanded={shown} onClick={() => setOpen(shown ? '' : r.id)}><ChevronRight size={15} className={shown ? 'down' : ''} /></button>
                </div>
                {shown && <div className="dh-more">
                  {r.notes?.map((n, i) => <article key={i}>{n.title && <b>{n.title}</b>}<p>{n.text}</p></article>)}
                  {r.steps.length > 0 && <ul>{r.steps.map((s, i) => <li key={i}>{s.say}{s.held && <em>you said yes</em>}<small>{s.app}</small></li>)}</ul>}
                  <footer><span>{new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {Math.max(1, Math.round(r.ms / 1000))} s{apps.length > 0 && ' · ' + apps.join(', ')}</span>
                    <button className="ib" aria-label="Delete" title="Delete" onClick={() => void safe(api.call('diaForgetRun', r.id))}><Trash2 size={14} /></button></footer>
                </div>}
              </li>
            })}
          </ol>
        </section>)}
        {runs && query && !days.length && <p className="dh-hint">Nothing matches “{query}”.</p>}
        {runs && !runs.length && !rows.length && <section className="dh-try"><h2>Try</h2>
          {examples.map((x) => <button key={x} className="dh-main" onClick={() => { setText(x); box.current?.focus() }}><span>{x}</span></button>)}
        </section>}
      </main>
    </div>
  )
}

export function DiaAssistantSettings() {
  const { prefs, setup, runs } = useDiaData()
  const [clearing, setClearing] = useState(false)
  if (!prefs || !setup) return null
  const change = (patch: Parameters<Api['diaSetPrefs']>[0]) => void safe(api.call('diaSetPrefs', patch))
  const toggle = (key: 'wake' | 'talk' | 'voice', name: string, why: string) => (
    <label className="dh-set"><span>{name}<small>{why}</small></span>
      <span className="sw"><input type="checkbox" aria-label={name} checked={prefs[key]} onChange={async (e) => {
        const on = e.target.checked
        if (on && key !== 'voice' && setup.microphone !== 'granted' && !(await safe(api.call('diaRequestMicrophone')))) { void api.call('diaOpenMicrophoneSettings'); return }
        change({ [key]: on })
      }} /><span className="tr"><span className="kn" /></span></span></label>
  )
  return (
    <div className="dh-settings">
      {toggle('wake', 'Wake with “Hey Dia”', prefs.error || 'She listens on this Mac only. Nothing is sent until you wake her.')}
      {toggle('talk', 'Start listening when she opens', setup.codex === 'ready' ? 'Her live voice uses your Codex plan.' : 'Sign in to Codex for her live voice. Until then she uses your Mac’s.')}
      {toggle('voice', 'Speak out loud', 'When off, she still hears you, and her words and questions show on screen.')}
      <label className="dh-set"><span>Works through<small>Automatic picks the plan with room left.</small></span>
        <select value={prefs.engine} onChange={(e) => change({ engine: e.target.value as Prefs['engine'] })}>
          <option value="auto">Automatic</option>
          <option value="codex">Codex{setup.codex !== 'ready' ? ' (signed out)' : ''}</option>
          <option value="claude">Claude{setup.claude !== 'ready' ? ' (signed out)' : ''}</option>
        </select></label>
      <h3>Permissions</h3>
      {access.map((a) => <div key={a.key} className="dh-set"><span>{a.name}<small>{a.why[0].toUpperCase() + a.why.slice(1)}</small></span>
        {allowed(setup, a.key) ? <span className="dh-ok">On</span> : <button className="btn" onClick={() => void safe(a.open())}>Allow</button>}</div>)}
      <h3>History</h3>
      <div className="dh-set"><span>{runs?.length ?? 0} tasks on this Mac<small>Dia keeps the last 200.</small></span>
        {clearing ? <span className="dh-pair"><button className="btn dn" onClick={() => { void safe(api.call('diaForgetRun')); setClearing(false) }}>Clear all</button><button className="btn gh" onClick={() => setClearing(false)}>Keep</button></span>
          : <button className="btn" disabled={!runs?.length} onClick={() => setClearing(true)}>Clear</button>}</div>
    </div>
  )
}
