import { dateKey } from '../../../shared/dia'
import { fragment, vertex } from './shader'

export type Zoom = 'day' | 'week' | 'month' | 'quarter'
export interface SceneWork { id: string; done: boolean }
export interface SceneData {
  now: number; from: number; to: number
  meetings: { start: number; end: number }[]
  stops: { id: string; at: number }[]
  work: SceneWork[]
  days: Record<string, number>
  // Planned to-dos on the day's arc, and how much each coming day already holds.
  planned: { start: number; end: number }[]
  ahead: Record<string, number>
  done: number
}
export interface SceneEvents { moved: (t: number, still: boolean) => void; label: (text: string, spoken: string) => void }
type Point = [number, number]
interface Drop { id: string; x: number; y: number; vy: number; r: number; slot: number; mode: 'float' | 'fall' | 'rise'; tint: number }

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const ease = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2)
const rgb = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255)
const SKY: [number, number, number][] = [[0, 0x050d1a, 0x12263a], [5, 0x14233f, 0x5a4a66], [6, 0x3d5a80, 0xf4b592], [8.5, 0x8fc3d4, 0xf9dcc0], [12, 0x6db3cf, 0xdcf0f0], [16, 0x7fb2c9, 0xf8dfb2], [18, 0x4d5f8c, 0xf79b6b], [19, 0x27365c, 0xb8687a], [20, 0x0a1a2e, 0x2a4b66], [24, 0x050d1a, 0x12263a]]
function sky(h: number) {
  let i = 0
  while (i < SKY.length - 2 && h > SKY[i + 1][0]) i++
  const a = SKY[i], b = SKY[i + 1], k = clamp((h - a[0]) / (b[0] - a[0]), 0, 1)
  return [1, 2].map((j) => rgb(a[j]).map((v, c) => mix(v, rgb(b[j])[c], k)))
}
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)

// Draws the day and moves its light. React owns the words; this owns everything that moves.
export class Scene {
  time: number
  zoom: Zoom = 'day'
  other: number | null = null
  data: SceneData
  // How strongly the waterline follows a voice, from 0 to 1.
  voice = 0
  private gl: WebGLRenderingContext | null
  private at: Record<string, WebGLUniformLocation | null> = {}
  private ink: CanvasRenderingContext2D
  private W = 1
  private H = 1
  private water = 0
  private ratio = 1
  private dark = 0
  private page = [1, 1, 1]
  private cam = { a: 0, b: 1 }
  private move?: { from: { a: number; b: number }; to: { a: number; b: number }; at: number }
  private tween = 0
  private drift?: number
  private amp = 0
  private drops: Drop[] = []
  private ripples: Point[] = []
  private force: number[] = []
  private frame = 0
  private last = 0
  private drawn = 0
  private began = performance.now()
  private words = ''
  private calm = matchMedia('(prefers-reduced-motion: reduce)')
  private watch: ResizeObserver
  private theme: MutationObserver

  constructor(private el: { box: HTMLElement; gl: HTMLCanvasElement; arc: HTMLCanvasElement; sun: HTMLElement; stops: HTMLElement; work: HTMLElement; page: HTMLElement }, data: SceneData, private on: SceneEvents) {
    this.data = data
    this.time = clamp(data.now, data.from, data.to)
    this.cam = this.view('day')
    this.gl = el.gl.getContext('webgl', { antialias: false })
    this.ink = el.arc.getContext('2d')!
    this.program()
    this.size()
    this.watch = new ResizeObserver(() => this.size())
    this.watch.observe(el.box)
    this.theme = new MutationObserver(() => this.paint())
    this.theme.observe(document.querySelector('.app') ?? document.documentElement, { attributes: true, attributeFilter: ['class'] })
    this.frame = requestAnimationFrame(this.draw)
  }

  close() {
    cancelAnimationFrame(this.frame)
    cancelAnimationFrame(this.tween)
    this.watch.disconnect()
    this.theme.disconnect()
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  // The camera is one line of days counted from the start of the quarter.
  private get base() { const d = new Date(this.data.now); return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1) }
  private index(t: number) { return Math.round((midnight(t) - +this.base) / 86400000) }
  private date(d: number) { const b = this.base; return new Date(b.getFullYear(), b.getMonth(), 1 + d) }
  get today() { return this.index(this.data.now) }
  private view(zoom: Zoom, day = this.today) {
    const d = this.date(day), y = d.getFullYear(), m = d.getMonth(), days = (from: Date, to: Date) => ({ a: this.index(+from), b: this.index(+to) })
    if (zoom === 'week') { const monday = day - ((d.getDay() + 6) % 7); return { a: monday, b: monday + 7 } }
    if (zoom === 'month') return days(new Date(y, m, 1), new Date(y, m + 1, 1))
    if (zoom === 'quarter') { const q = Math.floor(m / 3) * 3; return days(new Date(y, q, 1), new Date(y, q + 3, 1)) }
    return { a: day - 0.035, b: day + 1.035 }
  }
  show(zoom: Zoom, day: number | null = null) {
    cancelAnimationFrame(this.tween)
    this.zoom = zoom
    this.other = day === null || this.index(day) === this.today ? null : this.index(day)
    this.move = { from: { ...this.cam }, to: this.view(zoom, this.other ?? undefined), at: performance.now() }
    this.words = ''
  }
  dayAt(clientX: number) { return +this.date(Math.floor(mix(this.cam.a, this.cam.b, (clientX - this.el.box.getBoundingClientRect().left) / this.W))) }

  set(data: SceneData) {
    const before = new Map(this.data.work.map((w) => [w.id, w]))
    this.data = data
    data.work.forEach((w, slot) => {
      let drop = this.drops.find((d) => d.id === w.id)
      if (!drop) {
        const free = this.drops.find((d) => d.r < 0.5 && !data.work.some((x) => x.id === d.id))
        if (free) this.drops.splice(this.drops.indexOf(free), 1)
        this.drops.push((drop = { id: w.id, x: this.slot(slot), y: before.size ? this.water + 8 : 0, vy: 0, r: 0, slot, mode: before.size ? 'rise' : 'float', tint: slot === 0 ? 0.75 : 0 }))
      }
      drop.slot = slot
      const was = before.get(w.id)
      if (w.done && was && !was.done) this.fall(drop)
      if (!w.done && was?.done) { drop.mode = 'rise'; drop.y = this.water + 8; this.ripple(this.slot(slot), 0.8) }
    })
    for (const drop of this.drops) if (before.has(drop.id) && !data.work.some((w) => w.id === drop.id) && drop.mode !== 'fall') drop.mode = 'float'
  }
  // Work that is done sinks. The page calls this first when finishing takes the drop off the list at once.
  sink(id: string) { const d = this.drops.find((x) => x.id === id); if (d) this.fall(d); else this.ripple(0.5, 1) }
  private fall(d: Drop) { if (d.mode === 'fall' || d.r < 0.5) return; d.mode = 'fall'; d.vy = -150 }
  ripple(x: number, strength: number) {
    this.ripples.unshift([x, 0])
    this.force.unshift(strength)
    this.ripples.length = this.force.length = Math.min(this.ripples.length, 4)
  }
  touch(id: string) { const d = this.drops.find((x) => x.id === id); if (d) this.ripple(d.x, 0.7) }

  seek(clientX: number) {
    const g = this.geom(this.today), x = clientX - this.el.box.getBoundingClientRect().left
    this.stop()
    this.put(mix(this.data.from, this.data.to, clamp((x - g.x0) / (g.x1 - g.x0), 0, 1)), true)
  }
  stop() { cancelAnimationFrame(this.tween); this.drift = undefined }
  put(t: number, still = true) { this.time = clamp(t, this.data.from, this.data.to); this.on.moved(this.time, still) }
  go(t: number, ms = 1100) {
    this.stop()
    if (this.zoom !== 'day' || this.other !== null) this.show('day')
    const to = clamp(t, this.data.from, this.data.to), from = this.time, at = performance.now()
    if (this.calm.matches || Math.abs(to - from) < 60000) { this.put(to); return }
    const step = (n: number) => {
      const k = clamp((n - at) / ms, 0, 1)
      this.put(mix(from, to, ease(k)), k === 1)
      if (k < 1) this.tween = requestAnimationFrame(step)
    }
    this.tween = requestAnimationFrame(step)
  }
  // While Dia speaks, the light wanders to what she is talking about.
  wander(t?: number) { this.drift = t === undefined ? undefined : clamp(t, this.data.from, this.data.to) }

  private program() {
    const gl = this.gl
    if (!gl) return
    const p = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(p, s)
    }
    gl.bindAttribLocation(p, 0, 'a')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { this.gl = null; return }
    gl.useProgram(p)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    for (const k of ['R', 'T', 'P', 'Hz', 'A', 'N', 'D', 's1', 's2', 'pg', 'su', 'd', 'rp']) this.at[k] = gl.getUniformLocation(p, k)
  }
  private paint() {
    const c = (getComputedStyle(this.el.page).backgroundColor.match(/[\d.]+/g) ?? ['255', '255', '255']).map(Number)
    this.page = c.slice(0, 3).map((v) => v / 255)
    this.dark = this.page[0] < 0.5 ? 1 : 0
  }
  private clear = 80
  private size() {
    const { box, gl, arc } = this.el
    this.W = box.clientWidth || 1
    this.H = box.clientHeight || 1
    const buttons = box.querySelector<HTMLElement>('.day-left')
    this.clear = (buttons ? buttons.offsetTop + buttons.offsetHeight : 48) + 32
    this.ratio = Math.min(devicePixelRatio || 1, 1.5)
    for (const c of [gl, arc]) { c.width = this.W * this.ratio; c.height = this.H * this.ratio }
    this.water = 0
    this.paint()
  }
  private slot(i: number) { return (this.W < 620 ? [0.2, 0.5, 0.8] : this.W < 960 ? [0.3, 0.53, 0.75] : [0.33, 0.5, 0.67])[i] ?? 0.5 }
  private x(day: number) { return ((day - this.cam.a) / (this.cam.b - this.cam.a)) * this.W }
  private geom(d: number) {
    const x0 = this.x(d + 0.03), x1 = this.x(d + 0.97)
    // At noon the sun stays below the buttons at the top, so it can always be seen and dragged.
    return { x0, x1, h: Math.min(this.water * (this.W < 620 ? 0.62 : 0.79), Math.max(this.water - this.clear, 40), 86 + (x1 - x0) * 0.725) }
  }
  private point(g: { x0: number; x1: number; h: number }, f: number): Point { return [mix(g.x0, g.x1, f), this.water - g.h * Math.sin(Math.PI * clamp(f, 0, 1)) ** 0.75] }
  private part(t: number) { return clamp((t - this.data.from) / (this.data.to - this.data.from), 0, 1) }

  private draw = (now: number) => {
    this.frame = requestAnimationFrame(this.draw)
    const busy = !!this.move || this.voice > 0 || this.amp > 0.02 || this.drops.some((d) => d.mode !== 'float')
    // Nothing is watched closely in a window that is not in front, so it draws less often there.
    if (document.hidden || (!document.hasFocus() && !busy && now - this.drawn < 80)) { this.last = now; return }
    this.drawn = now
    const { data, ink, W, H, ratio } = this
    const dt = Math.min((now - this.last) / 1000, 0.09), t = this.calm.matches ? 4 : (now - this.began) / 1000
    this.last = now
    const want = H * 0.8 - Math.min(data.done, 8) * 3
    this.water = this.water ? mix(this.water, want, 1 - Math.exp(-dt * 3)) : want
    const HZ = this.water
    this.amp = mix(this.amp, this.calm.matches ? 0 : this.voice, 1 - Math.exp(-dt * 5))
    if (this.move) {
      const k = this.calm.matches ? 1 : clamp((now - this.move.at) / 1100, 0, 1), e = ease(k), { from: f, to: o } = this.move
      const wa = f.b - f.a, wb = o.b - o.a, w = Math.exp(mix(Math.log(wa), Math.log(wb), e)), u = Math.abs(wb - wa) < 0.01 ? e : (w - wa) / (wb - wa)
      this.cam.a = mix(f.a, o.a, u)
      this.cam.b = this.cam.a + w
      if (k === 1) { this.cam = { ...o }; this.move = undefined }
    }
    if (this.drift !== undefined) this.time = this.calm.matches ? this.drift : mix(this.time, this.drift, 1 - Math.exp(-dt * 2.6))
    const span = this.cam.b - this.cam.a, near = clamp(1 - (span - 1.1) / 1.2, 0, 1), day = this.zoom === 'day' && this.other === null, today = this.today
    const h = (this.time - midnight(this.time)) / 3600000

    ink.setTransform(ratio, 0, 0, ratio, 0, 0)
    ink.clearRect(0, 0, W, H)
    const dim = !!this.dark || h > 18.4 || h < 5.5, stroke = dim ? '255,255,255' : '15,40,48', most = Math.max(6, ...Object.values(data.days))
    const label = getComputedStyle(this.el.page)
    for (let d = Math.floor(this.cam.a); d < this.cam.b; d++) {
      const g = this.geom(d), date = this.date(d), level = d > today ? 0 : clamp((d === today ? data.done : data.days[dateKey(date)] ?? 0) / most, 0, 1)
      ink.beginPath()
      for (let i = 0; i <= 60; i++) { const [x, y] = this.point(g, 0.5 - 0.5 * Math.cos((Math.PI * i) / 60)); if (i) ink.lineTo(x, y); else ink.moveTo(x, y) }
      if (near < 1 && level) {
        ink.save()
        ink.clip()
        ink.globalAlpha = (1 - near) * 0.92
        const y = HZ - g.h * mix(0.1, 0.92, level), fill = ink.createLinearGradient(0, y, 0, HZ)
        fill.addColorStop(0, '#ffb493')
        fill.addColorStop(1, '#7f9ff2')
        ink.fillStyle = fill
        ink.fillRect(g.x0, y, g.x1 - g.x0, HZ - y)
        ink.restore()
      }
      ink.setLineDash(d > today && span < 40 ? [3, 5] : [])
      ink.lineWidth = d === today ? 2 : span > 40 ? 1 : 1.5
      ink.strokeStyle = `rgba(${stroke},${d === today ? 0.62 : d > today && span > 40 ? 0.16 : 0.4})`
      ink.stroke()
      ink.setLineDash([])
      if (d === today && near > 0.1) {
        for (const m of [...data.meetings, ...data.planned.map((p) => ({ ...p, own: true }))]) {
          const a = this.part(m.start), b = this.part(m.end)
          ink.beginPath()
          for (let i = 0; i <= 10; i++) { const [x, y] = this.point(g, mix(a, b, i / 10)); if (i) ink.lineTo(x, y); else ink.moveTo(x, y) }
          ink.lineWidth = 9
          ink.lineCap = 'round'
          ink.strokeStyle = `rgba(${'own' in m ? (dim ? '170,200,255' : '40,84,170') : dim ? '255,190,160' : '190,72,32'},${near * 0.85})`
          ink.stroke()
          ink.lineCap = 'butt'
        }
        // Where the clock really is, once the light has been moved away from it.
        const here = this.point(g, this.part(data.now))
        if (Math.abs(data.now - this.time) > 15 * 60000) { ink.beginPath(); ink.arc(here[0], here[1], 5, 0, 7); ink.fillStyle = `rgba(${stroke},${near * 0.9})`; ink.fill() }
      }
      const held = d >= today && near < 0.5 ? Math.min(data.ahead[dateKey(date)] ?? 0, span < 40 ? 3 : 1) : 0
      for (let i = 0; i < held; i++) {
        ink.beginPath()
        ink.arc((g.x0 + g.x1) / 2 + (i - (held - 1) / 2) * 7, HZ - 8, 2.4, 0, 7)
        ink.fillStyle = `rgba(${stroke},${0.85 * (1 - near * 2)})`
        ink.fill()
      }
      if (near < 0.5) {
        const words = span < 9 ? date.toLocaleDateString(undefined, { weekday: 'short' }) : span < 40 ? ((d - Math.floor(this.cam.a)) % 3 === 1 ? String(date.getDate()) : '') : date.getDate() === 15 ? date.toLocaleDateString(undefined, { month: 'long' }) : ''
        if (words) {
          ink.globalAlpha = 1 - near * 2
          ink.font = '500 14px ' + label.fontFamily
          ink.textAlign = 'center'
          ink.fillStyle = label.color
          ink.fillText(words, (g.x0 + g.x1) / 2, HZ + 24)
          ink.globalAlpha = 1
        }
      }
    }

    const g = this.geom(today), [sx, sy] = this.point(g, this.part(this.time)), size = mix(span > 40 ? 6 : 11, W < 620 ? 19 : 25, near), away = (this.zoom === 'day' && this.other !== null) || sx < -40 || sx > W + 40
    this.place(this.el.sun, sx, sy)
    this.el.sun.classList.toggle('hide', away)
    if (!away) { ink.globalCompositeOperation = 'destination-out'; ink.beginPath(); ink.arc(sx, sy, size + 3, 0, 7); ink.fill(); ink.globalCompositeOperation = 'source-over' }

    const night = this.el.box.dataset.view === 'night', home = HZ - (W < 620 ? 72 : 92), R = W < 620 ? 13 : 17
    const labels = new Map([...this.el.work.children].map((b) => [(b as HTMLElement).dataset.id, b as HTMLElement]))
    for (const o of this.drops) {
      const w = data.work.find((x) => x.id === o.id), to = !w || w.done || !day || night ? 0 : R
      const want = this.slot(o.slot)
      if (o.mode === 'float') {
        o.x = mix(sx / W, this.move ? want : mix(o.x, want, 1 - Math.exp(-dt * 5)), near)
        o.y = o.y ? mix(o.y, home + Math.sin(t * 1.1 + o.slot * 2) * 4, 1 - Math.exp(-dt * 6)) : home
        o.r = mix(o.r, to, 1 - Math.exp(-dt * 7))
      } else if (o.mode === 'fall') {
        o.vy += 1500 * dt
        o.y += o.vy * dt
        if (o.y > HZ + 4 || this.calm.matches) { this.ripple(o.x, 1.6); o.mode = 'float'; o.r = 0; o.y = home }
      } else {
        o.x = want
        o.y = mix(o.y, home, 1 - Math.exp(-dt * 4))
        o.r = mix(o.r, to, 1 - Math.exp(-dt * 6))
        if (Math.abs(o.y - home) < 3) o.mode = 'float'
      }
      const b = labels.get(o.id)
      if (b) {
        this.place(b, clamp(o.x * W - b.offsetWidth / 2, 6, W - b.offsetWidth - 6), home + R + 9)
        b.classList.toggle('hide', !to || near < 0.9)
      }
    }
    this.drops = this.drops.filter((o) => o.r > 0.3 || data.work.some((w) => w.id === o.id))

    // Names sit outside the arc at its sides and under it near the top. One that would cover another waits.
    const taken: { l: number; r: number; t: number; b: number }[] = [{ l: sx - size - 6, r: sx + size + 6, t: sy - size - 6, b: sy + size + 6 }]
    for (const s of data.stops) {
      const b = [...this.el.stops.children].find((x) => (x as HTMLElement).dataset.id === s.id) as HTMLElement | undefined
      if (!b) continue
      const f = this.part(s.at), [x, y] = this.point(g, f), mid = f > 0.27 && f < 0.68, bw = b.offsetWidth, bh = b.offsetHeight
      const inside: Point = [f < 0.5 ? x + 20 : x - bw - 20, y - bh / 2 + 10], outside: Point = [f < 0.5 ? x - bw - 20 : x + 20, y - bh / 2]
      const under: Point = [x - bw / 2, y + 24]
      // The stop the light is on keeps its name, just clear of the light. One near it stays on its own side, or what comes next would look over.
      const on = Math.abs(s.at - this.time) < 10 * 60000
      const beside = ([[sx - size - bw - 14, y - bh / 2], [sx + size + 14, y - bh / 2]] as Point[]).filter((_, i) => on || (s.at > this.time) === !!i)
      b.classList.toggle('on', on)
      const clash = ([l, top]: Point) => l < 6 || l + bw > W - 6 || top < (W < 760 ? 100 : 54) || top + bh > home - R - 10 && l + bw > W * 0.2 && l < W * 0.8 ||
        taken.some((k) => l < k.r + 4 && l + bw > k.l - 4 && top < k.b + 3 && top + bh > k.t - 3)
      const spot = (mid ? [under, [under[0] + 36, under[1]] as Point, [under[0] - 36, under[1]] as Point, inside, outside, ...beside] : [outside, inside, under, ...beside]).find((p) => !clash(p)), hit = !spot, [l, top] = spot ?? outside
      this.place(b, l, top)
      b.classList.toggle('hide', !day || near < 0.9 || hit || night)
      if (!hit) taken.push({ l, r: l + bw, t: top, b: top + bh })
    }
    this.name(day)

    for (const r of this.ripples) r[1] += dt
    const gl = this.gl
    if (!gl) return
    const N = h < 6 ? clamp((6 - h) / 1.2, 0, 1) : clamp((h - 18.2) / 1.5, 0, 1), [a, b] = sky(h), k = mix(1, mix(0.3, 0.8, N), this.dark), at = this.at, three = [...this.drops].sort((p, q) => q.r - p.r).slice(0, 3)
    gl.viewport(0, 0, this.el.gl.width, this.el.gl.height)
    gl.uniform2f(at.R, W, H)
    for (const [n, v] of [['T', t], ['P', ratio], ['Hz', HZ], ['A', this.amp], ['N', N], ['D', this.dark]] as const) gl.uniform1f(at[n], v)
    gl.uniform3fv(at.s1, a.map((v) => v * k * mix(1, 0.8, this.dark)))
    gl.uniform3fv(at.s2, b.map((v, i) => (this.dark ? mix(v * k, [0.2, 0.37, 0.44][i], 0.62 * (1 - N) * clamp((18.5 - h) / 2, 0.25, 1)) : v)))
    gl.uniform3fv(at.pg, this.page)
    gl.uniform3f(at.su, sx, sy, away ? 0.01 : size)
    gl.uniform4fv(at.d, [0, 1, 2].flatMap((i) => (three[i] ? [three[i].x * W, three[i].y, three[i].r, three[i].tint] : [0, 0, 0, 0])))
    gl.uniform3fv(at.rp, [0, 1, 2, 3].flatMap((i) => (this.ripples[i] ? [this.ripples[i][0], this.ripples[i][1], this.force[i]] : [0, 9, 0])))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  private place(el: HTMLElement, x: number, y: number) { el.style.transform = `translate(${x}px,${y}px)` }
  private name(day: boolean) {
    const now = new Date(this.data.now), shown = Math.abs(this.time - this.data.now) < 5 * 60000 ? this.data.now : Math.floor(this.time / 300000) * 300000
    const time = new Date(shown).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    const range = this.view(this.zoom, this.other ?? undefined)
    const words = this.zoom === 'day' && this.other !== null ? this.date(this.other).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
      : day ? now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + time
        : this.zoom === 'month' ? this.date(this.other ?? this.today).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
          : new Intl.DateTimeFormat(undefined, this.zoom === 'week' ? { day: 'numeric', month: 'short' } : { month: 'long' }).formatRange(this.date(range.a), this.date(range.b - 1))
    if (words === this.words) return
    this.words = words
    this.on.label(words, time)
  }
}
