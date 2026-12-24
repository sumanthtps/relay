import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { clock } from '../../../shared/dia-day'
import { JOBS, type JobId, type JobModel } from '../../../shared/jobModels'
import type { EngineId, EngineStatus, ModelInfo, PermMode, Settings } from '../../../shared/types'
import type { WindowPace } from '../../../shared/pace'
import { CODE_THEMES, FONTS } from './kit'

// Each page has one picture that acts out its main setting.

// The app sets this class from the Motion setting and the Mac's own.
const still = () => !!document.querySelector('.reduce-motion')

/* Permissions: six actions reach a gate. */
type Way = 'go' | 'ask' | 'no'
const ACTS = ['Read a file', 'Edit a file', 'Run the tests', 'Delete a folder', 'Send a message', 'Push a secret']
const OUT: Record<Way, string> = { go: 'Goes ahead', ask: 'Asks, and waits', no: 'Won’t do it' }
const HOW: Record<string, Way[]> = { manual: ['go', 'ask', 'ask', 'ask', 'ask', 'ask'], auto: ['go', 'go', 'go', 'ask', 'ask', 'ask'], plan: ['go', 'no', 'no', 'no', 'no', 'no'], full: ['go', 'go', 'go', 'go', 'go', 'go'] }

export function Gate({ mode }: { mode: PermMode }) {
  const m = mode === 'acceptEdits' ? 'auto' : mode
  return <ul className="st-gate" key={m}>
    {ACTS.map((act, i) => <li key={act} className={HOW[m][i]} style={{ '--n': i } as CSSProperties}><span>{act}</span><i /><em>{m === 'auto' && HOW[m][i] === 'ask' && i < 5 ? 'Asks, 30 s in a chat' : OUT[HOW[m][i]]}</em></li>)}
  </ul>
}

/* A handle that slides with the pointer or the arrow keys, and saves when let go. */
function useDrag(at: (e: PointerEvent) => number, move: (v: number) => void, done: () => void) {
  return {
    onPointerDown: (e: PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId) },
    onPointerMove: (e: PointerEvent) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(at(e)) },
    onLostPointerCapture: done,
    onBlur: done
  }
}
const arrow = (e: KeyboardEvent) => ({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 })[e.key] ?? 0

/* Dia: her day as a bar, from 5 in the morning to midnight. */
export type DiaTime = 'quietEnd' | 'morning' | 'digest' | 'summary' | 'quietStart'
const START = 300, END = 1440
const TIMES: { key: DiaTime; name: string; side: 'up' | 'dn'; quiet?: boolean; low: number; high: number }[] = [
  { key: 'quietEnd', name: 'Quiet until', side: 'dn', quiet: true, low: 300, high: 720 },
  { key: 'morning', name: 'Brief', side: 'up', low: 300, high: 780 },
  { key: 'digest', name: 'Digest', side: 'dn', low: 300, high: 1260 },
  { key: 'summary', name: 'Summary', side: 'up', low: 780, high: 1425 },
  { key: 'quietStart', name: 'Quiet from', side: 'dn', quiet: true, low: 1020, high: 1425 }
]
const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const spot = (m: number) => Math.max(0, Math.min(100, (m - START) / (END - START) * 100))

export function DiaBar({ times, on, digest, live, done }: { times: Record<DiaTime, string>; on: boolean; digest: boolean; live: (k: DiaTime, v: string) => void; done: (k: DiaTime) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  const held = useRef<(typeof TIMES)[number] | null>(null)
  const now = new Date()
  const place = (t: (typeof TIMES)[number]) => { const m = minutes(times[t.key]); return t.key === 'quietStart' && m < START ? 100 : spot(m) }
  const move = (t: (typeof TIMES)[number], m: number) => live(t.key, text(Math.round(Math.max(t.low, Math.min(t.high, m)) / 15) * 15))
  // Two times can sit almost on top of each other. The nearest one moves, and above or below the bar settles a tie.
  const grab = (e: PointerEvent<HTMLDivElement>) => {
    const r = bar.current!.getBoundingClientRect(), x = e.clientX - r.left, up = e.clientY < r.top + r.height / 2
    const near = TIMES.map((t) => ({ t, far: Math.abs(place(t) / 100 * r.width - x), off: (t.side === 'up') !== up })).filter((n) => n.far < 24).sort((a, b) => Math.abs(a.far - b.far) < 6 ? Number(a.off) - Number(b.off) : a.far - b.far)[0]
    if (!near) return
    held.current = near.t
    e.currentTarget.setPointerCapture(e.pointerId)
    e.preventDefault()
    bar.current!.querySelector<HTMLElement>(`[data-time="${near.t.key}"]`)?.focus({ preventScroll: true })
  }
  const drag = (e: PointerEvent<HTMLDivElement>) => { if (held.current) { const r = bar.current!.getBoundingClientRect(); move(held.current, START + (e.clientX - r.left) / r.width * (END - START)) } }
  const drop = () => { if (held.current) done(held.current.key); held.current = null }
  // Quiet hours that start after midnight sit at the far right.
  const from = minutes(times.quietStart), night = from < START ? 100 : spot(from)
  return <div className={`st-day${on ? '' : ' off'}`} ref={bar} onPointerDown={grab} onPointerMove={drag} onLostPointerCapture={drop}>
    <div className="st-bar" />
    <div className="st-quiet" style={{ left: 0, width: `${spot(minutes(times.quietEnd))}%` }} />
    <div className="st-quiet" style={{ left: `${night}%`, right: 0 }} />
    {on && <i className="st-orb" aria-hidden="true" style={{ left: `${spot(now.getHours() * 60 + now.getMinutes())}%` }} />}
    {TIMES.map((t) => <Handle key={t.key} t={t} value={times[t.key]} left={place(t)} faint={t.key === 'digest' && !digest} move={(m) => move(t, m)} done={() => done(t.key)} />)}
  </div>
}

function Handle({ t, value, left, faint, move, done }: { t: (typeof TIMES)[number]; value: string; left: number; faint: boolean; move: (m: number) => void; done: () => void }) {
  const at = minutes(value)
  return <>
    <span className={`st-time ${t.side}${left > 86 ? ' l' : left < 9 ? ' r' : t.key === 'quietEnd' ? ' l out' : t.key === 'quietStart' ? ' r out' : ''}${faint ? ' faint' : ''}`} style={{ left: `${left}%` }} aria-hidden="true"><b>{value}</b>{t.name}</span>
    <button type="button" role="slider" className={`st-knob${t.quiet ? ' q' : ''}`} style={{ left: `${left}%` }} aria-label={t.name} aria-valuemin={t.low} aria-valuemax={t.high} aria-valuenow={at} aria-valuetext={value} data-time={t.key} onBlur={done}
      onKeyDown={(e) => { const d = arrow(e); if (d) { e.preventDefault(); move(at + d * 15) } }} onKeyUp={done} />
  </>
}

/* Models: each job runs along a wire to its model. */
export function Wires({ jobs, catalog, job, pick, choose }: { jobs: JobModel[]; catalog: ModelInfo[]; job: JobId | null; pick: (j: JobId | null) => void; choose: (model: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useLayoutEffect(() => {
    const read = () => { if (box.current) setW(box.current.clientWidth) }
    read()
    const watch = new ResizeObserver(read)
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const used = new Set(jobs.map((j) => j.model))
  const newest = (['light', 'mid', 'heavy'] as const).flatMap((tier) => (['codex', 'claude'] as const).flatMap((e) => catalog.find((m) => m.engine === e && m.tier === tier) ?? []))
  const models = [...newest, ...catalog.filter((m) => used.has(m.id) && !newest.includes(m))].slice(0, 7)
  const H = 216, y = (i: number, n: number) => H * (i + 0.5) / n, side = w < 480 ? 126 : 176, L = side + 18, R = w - side - 18
  const calm = still()
  return <div className={`st-wires${job ? ' armed' : ''}`} ref={box}>
    <svg aria-hidden="true">{jobs.map((j, i) => {
      const a = y(i, jobs.length), b = y(Math.max(0, models.findIndex((m) => m.id === j.model)), models.length), c = (L + R) / 2
      const d = `M${L} ${a}C${c} ${a} ${c} ${b} ${R} ${b}`
      return <g key={j.id}><path id={`wire-${j.id}`} d={d} style={{ d: `path("${d}")` } as CSSProperties} className={job === j.id ? 'on' : ''} />
        {!calm && [0, 1].map((n) => <circle key={n} r="4.5"><animateMotion dur={`${[1.6, 2.4, 4, 3][i]}s`} begin={`${-n * [0.8, 1.2, 2, 1.5][i]}s`} repeatCount="indefinite"><mpath href={`#wire-${j.id}`} /></animateMotion></circle>)}</g>
    })}</svg>
    {jobs.map((j, i) => <button key={j.id} type="button" className="st-node l" aria-pressed={job === j.id} style={{ top: y(i, jobs.length), width: side }} onClick={() => pick(job === j.id ? null : j.id)}>{JOBS.find((x) => x.id === j.id)!.name}{j.yours && <span className="dot" title="You chose this model" />}</button>)}
    {models.map((m, i) => <button key={m.id} type="button" className="st-node r" disabled={!job} style={{ top: y(i, models.length), width: side, height: Math.min(40, H / models.length - 5) }} onClick={() => choose(m.id)}><span>{m.label}</span><span className={`dot ${m.engine}`} /></button>)}
  </div>
}

/* Plans: two tanks with what is left, and work dropping into one of them. */
const TOP = 34, FOOT = 48
const lowOf = (near: number) => 100 - near
export interface Tank { engine: EngineId; left: number | null; note: string; pace: WindowPace | null; reset: number | null; back: string }
export function tankOf(st: EngineStatus | undefined, engine: EngineId, pace: WindowPace[]): Tank {
  const w = st?.windows.find((x) => !x.label.startsWith('Weekly')) ?? st?.windows[0]
  const out = st?.state === 'exhausted'
  return {
    engine, left: !st?.signedIn ? null : out ? 0 : w ? Math.max(0, 100 - w.usedPercent) / 100 : null,
    note: !st?.signedIn ? 'Signed out' : w || out ? '' : 'No reading yet',
    pace: pace.find((p) => p.engine === engine && p.label === w?.label) ?? null, reset: w?.resetsAt ?? null,
    back: out ? (st!.resetsAt ? `Back at ${clock(st!.resetsAt)}` : 'Used up') : ''
  }
}

export function Tanks({ tanks, s, live, done }: { tanks: Tank[]; s: Settings; live: (near: number) => void; done: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null)
  const now = useRef({ tanks, s })
  now.current = { tanks, s }
  const poke = useRef(() => {})
  const low = lowOf(s.nearLimitPercent)
  useEffect(() => {
    const cv = canvas.current!, c = cv.getContext('2d')!
    let raf = 0, last = 0, next = 0, colours: Record<string, string> = {}, dots: { i: number; k: number }[] = []
    const level = now.current.tanks.map((t) => t.left ?? 0)
    const paint = () => { const st = getComputedStyle(cv); for (const n of ['cl', 'cx', 'tx', 'tx2', 'ln2', 'warm', 'bg', 'pn']) { const probe = document.createElement('i'); probe.style.color = `var(--${n})`; cv.parentElement!.append(probe); colours[n] = getComputedStyle(probe).color; probe.remove() } colours.font = st.fontFamily }
    const frame = (t: number) => {
      raf = 0
      const { tanks, s } = now.current, calm = still()
      const dt = Math.min(0.05, (t - last) / 1000 || 0.016), w = cv.clientWidth, h = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1)
      last = t
      if (!w) return
      if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d) }
      c.setTransform(d, 0, 0, d, 0, 0)
      c.clearRect(0, 0, w, h)
      const tw = Math.min(260, w * 0.38), xs = [w * 0.26 - tw / 2, w * 0.74 - tw / 2], H = h - TOP - FOOT, low = lowOf(s.nearLimitPercent)
      const open = tanks.map((k) => k.left !== null ? k.left > 0 : !k.note.startsWith('Signed')), isLow = tanks.map((k) => k.left !== null && k.left * 100 <= low)
      const font = (size: number, weight = 400) => { c.font = `${weight} ${size}px ${colours.font}` }
      // Where new work goes, by the same rules the app uses.
      const to = !open[0] || !open[1] ? (open[0] ? 0 : open[1] ? 1 : null) : s.failover && isLow[0] !== isLow[1] ? (isLow[0] ? 1 : 0) : s.balancePlans !== false && tanks[0].left !== null && tanks[1].left !== null ? (tanks[0].left > tanks[1].left ? 0 : 1) : Math.random() < 0.5 ? 0 : 1
      if (t > next && to !== null && !calm) { next = t + 560; dots.push({ i: to, k: 0 }) }
      xs.forEach((x, i) => {
        const k = tanks[i], warm = isLow[i]
        level[i] += ((k.left ?? 0) - level[i]) * (calm ? 1 : 1 - Math.exp(-dt * 4))
        c.save(); c.beginPath(); c.roundRect(x, TOP, tw, H, 13); c.fillStyle = colours.pn; c.fill(); c.clip()
        const y = TOP + H * (1 - level[i])
        c.beginPath(); c.moveTo(x, h)
        for (let q = 0; q <= 20; q++) c.lineTo(x + tw * q / 20, y + (calm || level[i] < 0.01 ? 0 : Math.sin(q * 0.55 + t / 500 + i * 2) * 2.6))
        c.lineTo(x + tw, h); c.fillStyle = colours[k.engine === 'claude' ? 'cl' : 'cx']; c.globalAlpha = 0.82; c.fill(); c.restore()
        c.beginPath(); c.roundRect(x + 1, TOP + 1, tw - 2, H - 2, 12); c.lineWidth = 2; c.strokeStyle = warm ? colours.warm : colours.ln2; c.stroke()
        c.textAlign = 'left'; c.fillStyle = colours.tx; font(15, 600); c.fillText(k.engine === 'claude' ? 'Claude' : 'Codex', x + 2, TOP - 10)
        c.textAlign = 'right'; c.fillStyle = warm ? colours.warm : colours.tx2; font(14); c.fillText(k.left === null ? k.note : `${Math.round(k.left * 100)}%${tw < 170 ? '' : ' left'}`, x + tw - 2, TOP - 10)
        if (k.back) { c.textAlign = 'center'; c.fillStyle = colours.tx; font(16, 600); c.fillText(k.back, x + tw / 2, TOP + H * 0.4) }
        else if (k.left !== null) {
          const p = k.pace, out = p?.out ?? null, at = Date.now(), by = h - 32
          const part = out && k.reset ? Math.max(0.03, Math.min(1, (out - at) / (k.reset - at))) : p?.known ? 1 : 0
          c.fillStyle = colours.ln2; c.beginPath(); c.roundRect(x, by, tw, 6, 3); c.fill()
          if (part) { c.fillStyle = out ? colours.warm : colours[k.engine === 'claude' ? 'cl' : 'cx']; c.beginPath(); c.roundRect(x, by, tw * part, 6, 3); c.fill() }
          c.textAlign = 'left'; c.fillStyle = out ? colours.warm : colours.tx; font(13.5, 600); c.fillText(out ? `Empty at ${clock(out)}` : p?.known ? 'Lasts' : 'Too early to tell', x + 2, h - 9)
          if (k.reset && tw >= 200) { c.textAlign = 'right'; c.fillStyle = colours.tx2; font(13.5); c.fillText(`Resets ${clock(k.reset)}`, x + tw - 2, h - 9) }
        }
      })
      dots = dots.filter((p) => p.k < 1)
      for (const p of dots) {
        p.k += dt / 1.15
        const x1 = xs[p.i] + tw / 2, y1 = TOP + H * (1 - level[p.i]), q = Math.min(1, p.k / 0.5), f = Math.max(0, (p.k - 0.5) / 0.5)
        c.globalAlpha = Math.max(0, Math.min(1, (1 - p.k) * 6)); c.fillStyle = colours.tx; c.beginPath(); c.arc(w / 2 + (x1 - w / 2) * q * (2 - q), 7 + (y1 - 7) * f * f, 5, 0, 7); c.fill(); c.globalAlpha = 1
      }
      const ly = TOP + H * (1 - low / 100)
      c.setLineDash([7, 6]); c.lineWidth = 2; c.strokeStyle = colours.tx; c.beginPath(); c.moveTo(14, ly); c.lineTo(w - 14, ly); c.stroke(); c.setLineDash([])
      c.beginPath(); c.roundRect(w / 2 - 25, ly - 13, 50, 26, 13); c.fillStyle = colours.tx; c.fill(); c.fillStyle = colours.bg; c.textAlign = 'center'; font(14, 600); c.fillText('Low', w / 2, ly + 5)
      if (!calm && !document.hidden) raf = requestAnimationFrame(frame)
    }
    poke.current = () => { paint(); if (!raf) raf = requestAnimationFrame(frame) }
    poke.current()
    const wake = () => poke.current()
    const size = new ResizeObserver(wake)
    size.observe(cv)
    document.addEventListener('visibilitychange', wake)
    return () => { cancelAnimationFrame(raf); size.disconnect(); document.removeEventListener('visibilitychange', wake) }
  }, [])
  useEffect(() => poke.current(), [tanks, s])
  const move = (v: number) => live(100 - Math.round(Math.max(5, Math.min(60, v)) / 5) * 5)
  const drag = useDrag((e) => { const r = box.current!.getBoundingClientRect(), z = r.height / box.current!.clientHeight; return (1 - (e.clientY - r.top - TOP * z) / (r.height - (TOP + FOOT) * z)) * 100 }, move, done)
  return <div ref={box} style={{ position: 'absolute', inset: 0 }}>
    <canvas ref={canvas} role="img" aria-label={tanks.map((k) => `${k.engine === 'claude' ? 'Claude' : 'Codex'}: ${k.back || (k.left === null ? k.note : `${Math.round(k.left * 100)}% left${k.pace?.out ? `, empty at ${clock(k.pace.out)}` : ''}`)}`).join('. ')} />
    <button type="button" role="slider" className="st-low" aria-label="Drag the low line" aria-valuemin={5} aria-valuemax={60} aria-valuenow={low} aria-valuetext={`${low}% left`} style={{ top: `calc(${TOP}px + (100% - ${TOP + FOOT}px) * ${1 - low / 100})` }} {...drag}
      onKeyDown={(e) => { const d = arrow(e); if (d) { e.preventDefault(); move(low + d * 5) } }} onKeyUp={done} />
  </div>
}

/* You: the page every chat starts with. */
export function Paper({ lines }: { lines: string[] }) {
  const seen = useRef<Set<string> | null>(null)
  const fresh = lines.filter((l) => seen.current && !seen.current.has(l))
  useEffect(() => { seen.current = new Set(lines) })
  return <div className="st-paper">{lines.length ? lines.map((l) => <p key={l} className={fresh.includes(l) ? 'new' : ''}>{l}</p>) : <p className="none">Empty for now. Tell them your name, or how you like answers.</p>}</div>
}

/* Appearance: a small window that follows every choice. */
export function Mini({ s }: { s: Settings }) {
  const z = s.zoom / 100, dark = !!document.querySelector('.app.dk') || !!document.querySelector('.dk')
  const code = CODE_THEMES[dark ? s.codeThemeDark : s.codeThemeLight]?.vars ?? CODE_THEMES['relay-night'].vars
  return <div className="st-mini" aria-hidden="true">
    <aside><i /><i /><i /><i /><i /></aside>
    <section><div style={{ fontSize: 14 * z, maxWidth: { narrow: 330, medium: 470, wide: 900 }[s.transcriptWidth], fontFamily: FONTS[s.responseFont === 'match' ? s.interfaceFont : s.responseFont] }}>
      <q>Why did the login test fail?</q>The token had expired. I made it refresh first, and the test passes now.
      <pre style={{ fontSize: s.codeFontSize * z, background: code.bg, color: code.fg, fontFamily: s.codeFont ? `"${s.codeFont}", ${FONTS.mono}` : FONTS.mono }}><span style={{ color: code.kw }}>if</span> (<span style={{ color: code.fn }}>expired</span>(token)) <span style={{ color: code.kw }}>await</span> <span style={{ color: code.fn }}>refresh</span>(token)</pre>
    </div></section>
  </div>
}

/* This Mac: one night, with work still running. */
const at = (h: number) => `${(h - 21.5) / 10 * 100}%`
export function Night({ awake }: { awake: Settings['keepAwake'] }) {
  const on = awake !== 'never'
  const [go, setGo] = useState(false)
  useEffect(() => { const id = requestAnimationFrame(() => requestAnimationFrame(() => setGo(true))); return () => cancelAnimationFrame(id) }, [])
  const end = on ? 26 : 22.67
  return <div className="st-night" aria-hidden="true">
    <div className="job" style={{ left: at(22), width: '40%' }}><i style={{ width: go ? (on ? '100%' : '17%') : 0 }} /><span>Login tests</span></div>
    <div className="zz" style={{ left: at(go ? end : 22) }} />
    <span className="say" style={{ left: `calc(${at(end)} + 12px)` }}><b>{on ? 'Done at 02:00' : 'Asleep at 22:40'}</b>{on ? 'Now the Mac sleeps' : 'The rest waits for morning'}</span>
    {[22, 24, 26, 28, 30].map((h) => <span key={h} className="hr" style={{ left: at(h) }}>{String(h % 24).padStart(2, '0')}:00</span>)}
  </div>
}
