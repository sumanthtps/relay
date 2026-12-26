import { DROPS, RIVER_SHADER } from './shader'
import { timeAxis, type RiverData, type Stream, type TimeAxis } from './model'

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const smooth = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k) }
const ramp = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * k * (k * (6 * k - 15) + 10) * 0.45 + k * k * (3 - 2 * k) * 0.55 }
type Pt = [number, number]

interface Live { s: Stream; b: number; m: number | null; ord: number; q: number | null; grow: number; join: number; fade: number; dry: number; gone: boolean }
interface Course { data: RiverData; axis: TimeAxis; live: Live[]; q: number | null }

export interface SceneHooks { onTime: (u: number, label: number) => void }

// Draws every project as a river seen from above. React owns the words; this class moves them.
export class RiverScene {
  private gl: WebGLRenderingContext | null = null
  private uni: Record<string, WebGLUniformLocation | null> = {}
  private ink: CanvasRenderingContext2D
  private depth = document.createElement('canvas')
  private soft = document.createElement('canvas')
  private dx: CanvasRenderingContext2D
  private sx: CanvasRenderingContext2D
  private courses: Course[] = []
  private W = 1
  private H = 1
  private dpr = 1
  private bg: number[] = [0, 0, 0]
  private dark = 1
  private RH = 360
  private raf = 0
  private prev = performance.now()
  private born = this.prev
  private drew = 0
  private lively = 0
  private resize: ResizeObserver
  private run: { a: number; b: number; t: number; ms: number } | null = null
  private cross: { a: string; b: string } | null = null
  private crossK = 0
  private near = false
  private shownNow: { c: Course; B: { c: number; a: number } } | null = null
  private current: string | null = null
  private wheel = 0
  cut = 1
  cam = 0
  camTo = 0
  tuck = false
  calm = false
  hot = new Set<string>()
  selected: string | null = null
  dragging = false
  now = Date.now()

  constructor(private stage: HTMLElement, private water: HTMLCanvasElement, private lines: HTMLCanvasElement, private hooks: SceneHooks) {
    this.ink = lines.getContext('2d')!
    this.dx = this.depth.getContext('2d')!
    this.sx = this.soft.getContext('2d')!
    this.start()
    water.addEventListener('webglcontextlost', this.lost)
    water.addEventListener('webglcontextrestored', this.start)
    this.resize = new ResizeObserver(() => { this.measure(); this.RH = this.riverHeight() })
    this.resize.observe(stage)
    this.measure()
    this.RH = this.riverHeight()
    this.raf = requestAnimationFrame(this.frame)
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.resize.disconnect()
    this.water.removeEventListener('webglcontextlost', this.lost)
    this.water.removeEventListener('webglcontextrestored', this.start)
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  private lost = (e: Event) => { e.preventDefault(); this.gl = null }

  private start = () => {
    const gl = this.water.getContext('webgl', { antialias: false })
    if (!gl) return
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, shader(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'))
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, RIVER_SHADER))
    gl.bindAttribLocation(p, 0, 'a')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('River shader', gl.getProgramInfoLog(p)); return }
    gl.useProgram(p)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    for (const k of ['R', 'T', 'P', 'D', 'E', 'RHt', 'pg', 'd', 'hd']) this.uni[k] = gl.getUniformLocation(p, k)
    this.gl = gl
  }

  theme(): void {
    const c = getComputedStyle(this.stage).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [27, 27, 26]
    this.bg = c.slice(0, 3).map((v) => v / 255)
    this.dark = this.bg[0] < 0.5 ? 1 : 0
    this.wake()
  }

  private measure(): void {
    this.W = Math.max(1, this.stage.clientWidth)
    this.H = Math.max(1, this.stage.clientHeight)
    this.dpr = Math.min(devicePixelRatio || 1, 1.5)
    for (const c of [this.water, this.lines]) { c.width = this.W * this.dpr; c.height = this.H * this.dpr }
    for (const c of [this.depth, this.soft]) { c.width = this.W / 2; c.height = this.H / 2 }
    this.theme()
    this.stage.style.setProperty('--label-w', `${this.W - this.X(1, 1) - 40}px`)
    this.stage.style.setProperty('--row-w', `${this.W * (this.narrow ? 0.52 : 0.4)}px`)
  }

  wake(ms = 1200): void { this.lively = Math.max(this.lively, performance.now() + ms) }
  private get narrow(): boolean { return this.W < 620 }
  private get course(): Course | undefined { return this.courses.find((c) => c.data.id === this.current) }

  setCross(pair: { a: string; b: string } | null): void { this.cross = pair; this.wake() }

  setData(rivers: RiverData[], current: string | null, now = Date.now()): void {
    this.now = now
    this.current = current ?? this.current
    const first = !this.courses.length
    this.courses = rivers.map((data) => {
      const old = this.courses.find((c) => c.data.id === data.id)
      const axis = timeAxis(data.from, now, data.streams.flatMap((s) => [s.start, ...(s.end ? [s.end] : [])]))
      const live: Live[] = data.streams.map((s) => {
        const was = old?.live.find((x) => x.s.id === s.id)
        const b = s.state === 'sched' ? 0.97 : clamp(axis.toU(s.start), 0.02, s.dotted ? 0.93 : 0.9)
        const m = s.end ? Math.max(b + 0.06, axis.toU(s.end)) : null
        const x: Live = was ?? { s, b, m, ord: 0, q: null, grow: first || !old || s.dotted ? 1 : 0, join: m ? 1 : 0, fade: 0, dry: 0, gone: false }
        // A line-up that has just started grows like any new stream.
        if (was && was.s.dotted && !s.dotted) x.grow = 0
        x.s = s
        x.m = m
        x.b = was ? x.b : b
        x.gone = false
        return x
      })
      for (const x of old?.live ?? []) if (!live.some((y) => y.s.id === x.s.id) && x.dry < 1) { x.gone = true; live.push(x) }
      for (const x of live) x.ord = this.order(x, live)
      return { data, axis, live, q: old?.q ?? null }
    })
    this.wake(2600)
  }

  // Later streams sit closer to the river, so a new one never has to cross an old one.
  private order(x: Live, all: Live[]): number {
    if (x.s.id === 'quiet') return 90
    if (x.s.state === 'sched') return 91
    const before = x.s.after ? all.find((y) => y.s.id === x.s.after) : undefined
    if (before) return this.order(before, all) + before.s.side * -0.0005
    const twin = x.s.race ? all.findIndex((y) => y.s.race === x.s.race) : -1
    const base = twin >= 0 ? all[twin] : x
    return base.s.side * (1.2 - (base.b || 0)) * 10 + (twin >= 0 && base !== x ? base.s.side * -0.0002 : 0)
  }

  get axis(): TimeAxis | undefined { return this.course?.axis }
  labelOrder(): string[] { return this.course ? [...this.course.live.filter((x) => this.shown(x)).map((x) => ({ id: x.s.id, o: x.ord })), { id: 'main', o: 0 }].sort((a, b) => a.o - b.o).map((x) => x.id) : [] }
  private shown(x: Live): boolean { return !x.m && !x.gone }

  private riverHeight(): number {
    if (!this.camTo) return this.H
    const n = (this.course?.live.filter((x) => this.shown(x)).length ?? 0) + 1
    if (this.W <= 700) return this.tuck ? clamp(n * 20 + 34, 130, 210) : clamp(n * 36 + 84, 200, Math.max(200, this.H * 0.42))
    if (this.tuck) return clamp(n * 20 + 34, 130, 230)
    return clamp(Math.max(this.H * 0.36, n * 44 + 64), Math.min(240, this.H * 0.4), Math.max(240, this.H * 0.5))
  }

  private X(u: number, cam = this.cam): number {
    const n = this.narrow
    return mix(mix(this.W * (n ? 0.56 : 0.42), this.W * (n ? 0.96 : 0.76), u), mix(this.W * (n ? 0.04 : 0.05), this.W * (n ? 0.47 : 0.66), u), cam)
  }

  private get rowHeight(): number { return clamp((this.H - 30) / Math.max(1, this.courses.length), 84, 170) }
  scrollRows(by: number): void { this.wheel = clamp(this.wheel + by, 0, Math.max(0, this.rowHeight * this.courses.length + 30 - this.H)); this.wake() }
  showRow(id: string): void {
    const i = this.courses.findIndex((c) => c.data.id === id)
    const y = 14 + this.rowHeight * (i + 0.5) - this.wheel
    if (y < 50) this.scrollRows(y - 50)
    else if (y > this.H - 50) this.scrollRows(y - this.H + 50)
  }

  private box(i: number): { c: number; a: number } {
    const at = Math.max(0, this.courses.findIndex((c) => c.data.id === this.current))
    const [top, bottom] = [this.tuck ? 16 : 30, this.tuck ? 12 : 40]
    const row = this.rowHeight
    return {
      c: mix(14 + row * (i + 0.5) - this.wheel, (top + this.RH - bottom) / 2 + (i - at) * this.H * 1.1, this.cam),
      a: mix(row * 0.34, (this.RH - top - bottom) / 2, this.cam)
    }
  }

  private Y(c: Course, x: Live | null, u: number, B: { c: number; a: number }): number {
    const own = c.q ?? 0
    if (!x) return B.c + own * B.a + (Math.sin(u * 8 + c.data.name.length) * 0.045 + Math.sin(u * 19 + 1) * 0.018) * B.a
    const end = x.m ?? 1
    let q = mix(own, x.q ?? own, ramp(x.b, x.b + (x.b > 0.84 ? 0.09 : 0.125), u) * (1 - (x.m || x.join ? ramp(end - 0.125, end, u) * x.join : 0)))
    if (this.cross && this.crossK > 0.01 && (x.s.id === this.cross.a || x.s.id === this.cross.b)) {
      const o = c.live.find((y) => y.s.id === (x.s.id === this.cross!.a ? this.cross!.b : this.cross!.a))
      if (o?.q != null && x.q != null) q = mix(q, (x.q + o.q) / 2, Math.exp(-(((u - 0.91) / 0.03) ** 2)) * this.crossK * 0.85)
    }
    return B.c + q * B.a + (Math.sin(u * 15 + x.ord) * 0.04 + Math.sin(u * 31 + x.ord * 3) * 0.014) * B.a * smooth(x.b, x.b + 0.1, u)
  }

  private stroke(pts: Pt[], w: number, tint: number): void {
    if (pts.length < 2) return
    const c = this.dx
    const [x0, x1] = [pts[0][0], pts[pts.length - 1][0]]
    for (const k of [2.5, 1.7, 1.05, 0.55]) {
      const col = (g: number, b: number) => `rgb(62,${g * 62 | 0},${b * 62 | 0})`
      if (tint) {
        const g = c.createLinearGradient(Math.max(x0, x1 - 170 * mix(0.5, 1, this.cam)), 0, x1 + 0.1, 0)
        g.addColorStop(0, col(0, 0))
        g.addColorStop(1, tint === 1 ? col(1, 0) : col(0, 1))
        c.strokeStyle = g
      } else c.strokeStyle = col(0, 0)
      c.lineWidth = w * k
      c.beginPath()
      pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))
      c.stroke()
    }
  }

  seek(u: number): void { this.run = null; this.cut = u > 0.985 ? 1 : clamp(u, 0.02, 1); this.told(); this.wake() }
  play(from: number, ms: number): void { this.cut = clamp(from, 0.02, 1); this.run = { a: this.cut, b: 1, t: performance.now(), ms: this.calm ? 1 : ms }; this.told() }
  private told(): void { this.hooks.onTime(this.cut, this.cut === 1 ? this.now : this.axis?.toT(this.cut) ?? this.now) }
  uAt(clientX: number): number {
    const r = this.stage.getBoundingClientRect()
    const x = (clientX - r.left) * (this.W / (r.width || 1))
    return (x - this.X(0)) / (this.X(1) - this.X(0))
  }

  // The thread whose stream runs under a point on screen, if any.
  streamAt(clientX: number, clientY: number): string | null {
    const sun = this.shownNow
    if (!sun || this.cut < 1) return null
    const r = this.stage.getBoundingClientRect()
    const [u, y] = [this.uAt(clientX), clientY - r.top]
    if (y > this.RH) return null
    let best: string | null = null
    let near = 13
    for (const x of sun.c.live) {
      if (x.gone || x.q === null || u < x.b + 0.02 || u > 1.02) continue
      const d = Math.abs(this.Y(sun.c, x, Math.min(u, 1), sun.B) - y)
      if (d < near) { near = d; best = x.s.id }
    }
    return best
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame)
    const settling = Math.abs(this.cam - this.camTo) > 0.001 || Math.abs(this.RH - this.riverHeight()) > 0.5
    const active = !!this.run || settling || this.dragging || now < this.lively
    // The water drifts at 30 frames a second, and rests when Thunder is not in front.
    if (document.hidden || (!active && (this.calm || !document.hasFocus())) || (!active && now - this.drew < 30)) { this.prev = now; return }
    this.drew = now
    this.draw(now)
  }

  private draw(now: number): void {
    const calm = this.calm
    const dt = Math.min((now - this.prev) / 1000, 0.06)
    this.prev = now
    const t = calm ? 4 : (now - this.born) / 1000
    const ease = (r: number) => calm ? 1 : 1 - Math.exp(-dt * r)
    const step = (v: number, secs: number) => Math.min(1, v + (calm ? 1 : dt / secs))
    this.cam = mix(this.cam, this.camTo, ease(5))
    if (Math.abs(this.cam - this.camTo) < 0.0008) this.cam = this.camTo
    this.RH = mix(this.RH, this.riverHeight(), ease(7))
    // Neighbours touch. Threads further apart are joined by a dotted line, so nothing between them looks involved.
    const order = this.labelOrder()
    this.near = !!this.cross && Math.abs(order.indexOf(this.cross.a) - order.indexOf(this.cross.b)) === 1
    this.crossK = mix(this.crossK, this.near && this.cut > 0.8 ? 1 : 0, ease(3))
    if (this.run) {
      const k = clamp((now - this.run.t) / this.run.ms, 0, 1)
      this.cut = mix(this.run.a, this.run.b, k)
      if (k === 1) this.run = null
      this.told()
    }
    const { cam, cut, W, H, tuck } = this
    const at = this.current
    for (const c of this.courses) {
      const u = c.data.id === at ? cut : 1
      const open = c.live.filter((x) => (this.shown(x) || (x.m ?? 0) > u && u < 1) && x.b <= u && !x.gone)
      const all = [...open.map((x) => ({ x, ord: x.ord })), { x: null, ord: 0 }].sort((a, b) => a.ord - b.ord)
      all.forEach(({ x }, j) => {
        const q = all.length < 2 ? 0 : all.length < 5 ? (j - (all.length - 1) / 2) * 0.42 : -1 + 2 * j / (all.length - 1)
        if (!x) c.q = c.q === null ? q : mix(c.q, q, ease(5))
        else x.q = x.q === null ? (x.grow < 1 ? c.q ?? q : q) : mix(x.q, q, ease(5))
      })
      for (const x of c.live) {
        if (!open.includes(x)) x.q = x.q === null ? x.s.side * 0.62 : mix(x.q, x.s.side * 0.62, ease(5))
        const target = x.s.state === 'sched' ? 0.97 : clamp(c.axis.toU(x.s.start), 0.02, x.s.dotted ? 0.93 : 0.9)
        x.b = mix(x.b, target, ease(3))
        if (x.grow < 1) x.grow = step(x.grow, 1.6)
        x.join = x.m ? step(x.join, 1.4) : Math.max(0, x.join - (calm ? 1 : dt))
        x.fade = x.m && x.m > 0.93 && x.join >= 1 ? step(x.fade, 1.8) : 0
        if (x.gone) x.dry = step(x.dry, 1.4)
      }
      c.live = c.live.filter((x) => x.dry < 1)
    }
    const d = this.dx
    d.setTransform(0.5, 0, 0, 0.5, 0, 0)
    d.globalCompositeOperation = 'source-over'
    d.fillStyle = '#000'
    d.fillRect(0, 0, W, H)
    d.globalCompositeOperation = 'lighter'
    d.lineCap = d.lineJoin = 'round'
    const c2 = this.ink
    c2.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    c2.clearRect(0, 0, W, H)
    const scale = mix(0.62, 1, cam) * (this.narrow ? 0.6 : 1) * (tuck && cam > 0.5 ? mix(1, 0.6, cam) : 1)
    const drops: number[][] = []
    const tintOf = (x: Live) => x.s.state === 'need' ? 1 : x.s.state === 'ready' ? 2 : 0
    const ink = this.dark ? '255,255,255' : '15,40,48'
    let mine: { c: Course; B: { c: number; a: number } } | null = null
    this.courses.forEach((c, i) => {
      const B = this.box(i)
      const me = c.data.id === at
      const u = me ? cut : 1
      if (me) mine = { c, B }
      if (B.c < -H * 0.6 || B.c > H * 1.7 || (cam > 0.995 && !me)) return
      const pts: Pt[] = []
      const from = mix(0, -0.16, cam)
      for (let k = 0; k <= 56; k++) { const v = mix(from, u, k / 56); pts.push([this.X(v), this.Y(c, null, v, B)]) }
      this.stroke(pts, (c.live.length ? 16 : 11) * scale, 0)
      if (!me || cam < 0.5) drops.push([this.X(u), this.Y(c, null, u, B), mix(7, me ? 21 : 0, cam), 0])
      for (const x of c.live) {
        if (x.b > u || x.s.dotted) continue
        const h = Math.min(u, x.m ?? 1, x.b + (1 - x.b) * x.grow)
        const q: Pt[] = []
        const N = this.crossK > 0.01 ? 90 : 40
        for (let k = 0; k <= N; k++) { const v = mix(x.b, h, k / N); q.push([this.X(v), this.Y(c, x, v, B)]) }
        const w = 10.5 * (x.s.thin ?? 1) * scale * (1 - x.dry) * (1 - (u < 1 ? 0 : x.fade))
        if (w > 0.4) this.stroke(q, w, u < 1 ? 0 : tintOf(x))
        const head = q[N]
        if (me && cam > 0.5 && this.shown(x) && !x.join) drops.push([head[0], head[1], (x.s.state === 'quiet' ? 4.5 : tuck ? 5.5 : x.s.state === 'need' ? 10 + (calm ? 0 : Math.sin(t * 2.4) * 1.2) : 8.5) * cam * (this.narrow ? 0.8 : 1) * (1 - x.dry), u < 1 ? 0 : tintOf(x)])
        if (!me || cam < 0.6) continue
        if (this.selected === x.s.id || this.hot.has(x.s.id)) {
          c2.beginPath()
          q.forEach((p, k) => k ? c2.lineTo(p[0], p[1]) : c2.moveTo(p[0], p[1]))
          c2.lineWidth = 2
          c2.strokeStyle = `rgba(255,255,255,${0.75 * cam})`
          c2.stroke()
        }
        if (x.s.state === 'work' && u === 1 && !calm) for (let j = 0; j < 3; j++) {
          const f = (t * 0.16 + j / 3 + x.b) % 1
          const v = mix(x.b, h, f)
          c2.beginPath()
          c2.arc(this.X(v), this.Y(c, x, v, B), 1.8, 0, 7)
          c2.fillStyle = `rgba(255,255,255,${Math.sin(f * Math.PI) * 0.95 * cam})`
          c2.fill()
        }
      }
    })
    const sun = mine as { c: Course; B: { c: number; a: number } } | null
    this.shownNow = sun
    const hx = this.X(cut)
    const hy = sun ? this.Y(sun.c, null, cut, sun.B) : this.RH / 2
    if (cam >= 0.5) drops.unshift([hx, hy, (tuck ? 12 : this.narrow ? 16 : 21) * cam, 0])
    if (sun && cam > 0.3) this.scale(sun.c, sun.B, ink)
    this.words(sun, hx, hy)
    this.paint(drops, t, cam < 0.5 ? W * 0.78 : hx, cam < 0.5 ? H * 0.5 : hy)
  }

  private scale(c: Course, B: { c: number; a: number }, ink: string): void {
    const g = this.ink
    g.globalAlpha = smooth(0.5, 1, this.cam)
    g.font = '400 12.5px Inter,-apple-system,system-ui'
    g.fillStyle = `rgba(${ink},.72)`
    if (!this.tuck) c.axis.marks.forEach(({ u, label }, i) => {
      if (this.narrow && i % 2 && u < 1) return
      g.textAlign = u < 0.02 ? 'left' : 'center'
      g.fillText(label, this.X(u), this.RH - 13)
    })
    if (this.cut < 0.995) {
      const x = this.X(1)
      g.setLineDash([2, 6])
      g.strokeStyle = `rgba(${ink},.4)`
      g.lineWidth = 1.5
      g.beginPath(); g.moveTo(x, 14); g.lineTo(x, this.RH - 30); g.stroke()
    } else {
      g.setLineDash([1.5, 7])
      g.lineCap = 'round'
      g.lineWidth = 3
      g.strokeStyle = `rgba(${ink},.6)`
      const [ca, cb] = [this.cross?.a, this.cross?.b].map((k) => c.live.find((y) => y.s.id === k))
      if (!this.near && !this.tuck && ca?.q != null && cb?.q != null) {
        g.strokeStyle = this.dark ? '#ffab85' : '#a8371a'
        g.lineWidth = 2.5
        g.beginPath(); g.moveTo(this.X(0.86), this.Y(c, ca, 0.86, B)); g.lineTo(this.X(0.86), this.Y(c, cb, 0.86, B)); g.stroke()
        g.lineWidth = 3
        g.strokeStyle = `rgba(${ink},.6)`
      }
      for (const x of c.live) if (x.s.dotted && !x.gone && x.q !== null) {
        const y = B.c + x.q * B.a
        g.beginPath(); g.moveTo(this.X(0.93), y); g.lineTo(this.X(1), y); g.stroke()
      }
    }
    g.setLineDash([])
    g.lineCap = 'butt'
    g.globalAlpha = 1
  }

  private words(sun: { c: Course; B: { c: number; a: number } } | null, hx: number, hy: number): void {
    const { cam, cut } = this
    const place = (el: HTMLElement, x: number, y: number) => { el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)` }
    // Each on its own: a redraw drops the class but leaves inert, and the name would show and never answer.
    const hide = (el: HTMLElement, off: boolean) => { if (el.classList.contains('river-off') !== off) el.classList.toggle('river-off', off); if (el.inert !== off) el.inert = off }
    for (const el of this.stage.querySelectorAll<HTMLElement>('[data-river-at]')) {
      const [kind, id] = el.dataset.riverAt!.split('|')
      if (kind === 'row') {
        const i = this.courses.findIndex((c) => c.data.id === id)
        hide(el, cam > 0.45 || i < 0)
        if (i >= 0) place(el, el.dataset.end ? this.W * 0.8 : 0, this.box(i).c)
      } else if (kind === 'sun') { hide(el, cam < 0.8 || !sun); place(el, hx, hy) }
      else if (!sun) hide(el, true)
      else if (kind === 'label') {
        const x = id === 'main' ? null : sun.c.live.find((y) => y.s.id === id)
        hide(el, cam < 0.75 || x === undefined || !!x && (x.gone || x.b > cut || x.grow < 0.6 || (cut === 1 ? !!x.m : (x.m ?? 2) < cut)))
        if (x !== undefined) place(el, hx + (this.narrow ? 20 : tuckGap(this.tuck)), sun.B.c + ((x ? x.q : sun.c.q) ?? 0) * sun.B.a)
      } else if (kind === 'tile') {
        const x = sun.c.live.find((y) => y.s.id === id)
        const u = x?.s.made ? clamp(sun.c.axis.toU(x.s.made.at), x.b + 0.12, 0.94) : 2
        hide(el, cam < 0.85 || this.tuck || !x || x.gone || u > cut || !!x.m)
        if (x) place(el, this.X(u), this.Y(sun.c, x, u, sun.B))
      } else if (kind === 'cross') {
        const [a, b] = [this.cross?.a, this.cross?.b].map((k) => sun.c.live.find((y) => y.s.id === k))
        hide(el, !a || !b || cut < 0.9 || cam < 0.85 || this.tuck)
        if (a?.q != null && b?.q != null) place(el, this.X(0.86) - el.offsetWidth / 2, sun.B.c + (a.q + b.q) / 2 * sun.B.a)
      }
    }
    const sheet = this.stage.querySelector<HTMLElement>('[data-river-sheet]')
    if (sheet) {
      sheet.style.transform = `translateY(${mix(this.H + 10, this.RH, smooth(0, 1, cam)).toFixed(1)}px)`
      sheet.style.visibility = cam < 0.02 ? 'hidden' : 'visible'
      const h = `${Math.round(this.H - this.riverHeight())}px`
      if (this.camTo && sheet.style.height !== h) sheet.style.height = h
    }
  }

  private paint(drops: number[][], t: number, hx: number, hy: number): void {
    const gl = this.gl
    if (!gl) {
      // Without WebGL the river is still there, only plainer.
      const g = this.ink
      g.save()
      g.globalCompositeOperation = 'destination-over'
      g.filter = 'blur(1px)'
      g.globalAlpha = 0.8
      for (const [x, y, r, w] of drops) { g.fillStyle = w === 1 ? '#ff9a6e' : w === 2 ? '#5fd3a8' : '#7fb0ff'; g.beginPath(); g.arc(x, y, Math.max(0, r), 0, 7); g.fill() }
      g.globalCompositeOperation = 'lighten'
      g.drawImage(this.depth, 0, 0, this.W, this.H)
      g.restore()
      return
    }
    this.sx.filter = 'blur(1.6px)'
    this.sx.globalCompositeOperation = 'copy'
    this.sx.drawImage(this.depth, 0, 0)
    const u = this.uni
    gl.viewport(0, 0, this.water.width, this.water.height)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, this.soft)
    gl.uniform2f(u.R, this.W, this.H)
    gl.uniform1f(u.T, t)
    gl.uniform1f(u.P, this.dpr)
    gl.uniform1f(u.D, this.dark)
    gl.uniform1f(u.E, this.cam)
    gl.uniform1f(u.RHt, mix(this.H, this.RH, this.cam))
    gl.uniform3fv(u.pg, this.bg)
    gl.uniform2f(u.hd, hx, hy)
    gl.uniform4fv(u.d, Array.from({ length: DROPS }, (_, i) => drops[i] ?? [0, 0, 0, 0]).flat())
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

const tuckGap = (tuck: boolean) => tuck ? 20 : 32
