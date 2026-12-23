import { HILLS, ISLE_SHADER, LAYERS, LIGHTS, PEARLS } from './shader'
import type { Hill, Light } from './model'

const N = 256, TILT = 0.8, RISE = 0.6
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const smooth = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k) }
const hash = (x: number, y: number) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
const wave = (x: number, y: number) => {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g)
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v)
}
const rough = (x: number, y: number) => wave(x, y) * 0.55 + wave(x * 2.1 + 7, y * 2.1) * 0.28 + wave(x * 4.3 + 3, y * 4.3) * 0.17

export type SeaMode = 'home' | 'over' | 'read'
export interface SeaIsle { key: string; hills: Hill[]; lights: Light[]; running: boolean; readers: number; seen: (path: string) => number; group: string | null }
interface Land extends SeaIsle { shape: string; rise: number; sink: boolean; fog: number[]; glow: Map<string, number> }
interface Cam { x: number; y: number; c: [number, number]; s: number }

const LIGHT: [number, number, number][] = [[0.35, 0.45, 1], [1, 0.36, 0.14], [1, 0.6, 0.22], [0.45, 0.55, 0.65], [0.2, 0.85, 0.6]]

function heights(land: SeaIsle): Float32Array {
  const a = new Float32Array(N * N), seed = hash(land.key.length * 13, [...land.key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, 7)) * 97
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / N, z = (j + 0.5) / N
    let near = 9
    for (const f of land.hills) near = Math.min(near, Math.hypot(x - f.x, z - f.z) - f.r * 1.25)
    const edge = Math.hypot(x - 0.5, z - 0.5) + (rough(x * 5 + seed, z * 5 + 3) - 0.5) * 0.1
    let h = (0.045 - near * 0.9 + (rough(x * 7 + seed, z * 7) - 0.5) * 0.13) * 0.62
    h = Math.min(h, 0.045 + (h - 0.045) * 0.18)
    const ridge = 0.72 + 0.56 * rough(x * 15 + seed, z * 15)
    for (const f of land.hills) h += f.h * Math.exp(-(((x - f.x) ** 2 + (z - f.z) ** 2) / (f.r * f.r)) * 1.55) * ridge
    a[j * N + i] = Math.max(-0.2, mix(h, -0.2, smooth(0.34, 0.485, edge)))
  }
  return a
}

// Draws every pull request as an island. React owns the words; this class places them.
export class Sea {
  private gl: WebGL2RenderingContext | null = null
  private u: Record<string, WebGLUniformLocation | null> = {}
  private ink: CanvasRenderingContext2D
  private lands: (Land | null)[] = Array(LAYERS).fill(null)
  private maps: Float32Array[] = Array.from({ length: LAYERS }, () => new Float32Array(N * N).fill(-0.2))
  private want: SeaIsle[] = []
  private W = 1
  private H = 1
  private dpr = 1
  private dark = 1
  private cols = 3
  private rows = 2
  private cam: Cam = { x: 0, y: 0, c: [1, 1], s: 300 }
  private from: Cam = this.cam
  private moving = 0
  private raf = 0
  private drew = 0
  private prev = performance.now()
  private clock = 4
  private lively = 0
  private solo = 0
  private last: string | null = null
  private resize: ResizeObserver
  private mode: SeaMode = 'home'
  private cur: string | null = null
  file = ''
  light: string | null = null
  calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  covered = false

  constructor(private stage: HTMLElement, private water: HTMLCanvasElement, private lines: HTMLCanvasElement, private side: () => number) {
    this.ink = lines.getContext('2d')!
    this.start()
    water.addEventListener('webglcontextlost', this.lost)
    water.addEventListener('webglcontextrestored', this.start)
    this.resize = new ResizeObserver(() => this.measure())
    this.resize.observe(stage)
    this.measure()
    this.cam = this.view()
    this.raf = requestAnimationFrame(this.frame)
  }

  get works() { return !!this.gl }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.resize.disconnect()
    this.water.removeEventListener('webglcontextlost', this.lost)
    this.water.removeEventListener('webglcontextrestored', this.start)
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  private lost = (e: Event) => { e.preventDefault(); this.gl = null }

  private start = () => {
    const gl = this.water.getContext('webgl2', { antialias: false })
    if (!gl) return
    const shader = (type: number, source: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); return s }
    const p = gl.createProgram()!
    gl.attachShader(p, shader(gl.VERTEX_SHADER, '#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0,1);}'))
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, ISLE_SHADER))
    gl.bindAttribLocation(p, 0, 'a')
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('Island shader', gl.getProgramInfoLog(p)); return }
    gl.useProgram(p)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture())
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R16F, N, N, LAYERS)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.LINEAR)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.CLAMP_TO_EDGE)
    for (const k of ['R', 'O', 'C', 'G', 'S', 'T', 'P', 'D', 'rise', 'fog', 'op', 'F', 'L', 'K', 'Q']) this.u[k] = gl.getUniformLocation(p, k)
    this.gl = gl
    for (let k = 0; k < LAYERS; k++) this.upload(k)
  }

  private upload(k: number) {
    const gl = this.gl
    gl?.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, N, N, 1, gl.RED, gl.FLOAT, this.maps[k]!)
  }

  theme() {
    const c = getComputedStyle(this.stage).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [12, 24, 28]
    this.dark = c[0]! < 128 ? 1 : 0
    this.wake()
  }

  wake(ms = 1500) { this.lively = Math.max(this.lively, performance.now() + ms) }

  private measure() {
    this.W = Math.max(1, this.stage.clientWidth)
    this.H = Math.max(1, this.stage.clientHeight)
    this.dpr = Math.min(devicePixelRatio || 1, 1.5)
    for (const c of [this.water, this.lines]) { c.width = this.W * this.dpr; c.height = this.H * this.dpr }
    this.grid()
    this.theme()
    if (!this.moving) this.cam = this.view()
  }

  private grid() {
    const count = Math.max(1, ...this.lands.map((l, i) => l ? i + 1 : 0), Math.min(LAYERS, this.want.length))
    const most = this.W < 560 ? 2 : this.W < 900 ? 3 : 4
    this.cols = Math.min(most, count <= 2 ? 2 : count <= 6 ? 3 : 4)
    this.rows = Math.max(1, Math.ceil(count / this.cols))
  }

  set(isles: SeaIsle[]) {
    this.want = isles.slice(0, LAYERS)
    this.settle(true)
    this.wake()
  }

  private settle(tidy = false) {
    const wanted = new Map(this.want.map((i) => [i.key, i]))
    const size = this.want.length
    this.lands.forEach((land, k) => {
      if (!land) return
      const next = wanted.get(land.key)
      if (next && !land.sink) this.shape(Object.assign(land, next), k)
      if (tidy && land.key !== this.cur && (!next || k >= size)) land.sink = true
      else if (next && k < size) land.sink = false
    })
    for (const isle of this.want) {
      if (this.lands.some((l) => l?.key === isle.key)) continue
      const k = this.lands.findIndex((l) => !l)
      if (k < 0) break
      const land: Land = { ...isle, shape: '', rise: this.calm ? 1 : 0, sink: false, fog: isle.hills.map((h) => this.target(isle, h)), glow: new Map(isle.lights.map((l) => [l.id, 1])) }
      this.lands[k] = land
      this.shape(land, k)
    }
    this.grid()
    const to = this.view()
    if (this.mode === 'home' && !this.moving && (Math.abs(to.s - this.cam.s) > 1 || Math.hypot(to.c[0] - this.cam.c[0], to.c[1] - this.cam.c[1]) > 0.01)) this.fly()
  }

  private shape(land: Land, k: number) {
    const shape = land.hills.map((h) => [h.path, h.x.toFixed(3), h.z.toFixed(3), h.h.toFixed(3)].join()).join('|')
    if (land.shape === shape) return
    land.shape = shape
    if (land.fog.length !== land.hills.length) land.fog = land.hills.map((h) => this.target(land, h))
    this.maps[k] = heights(land)
    this.upload(k)
  }

  private target(isle: SeaIsle, h: Hill) { const seen = isle.seen(h.path); return h.quiet ? (seen >= 1 ? 0 : 0.7) : (h.read ? 0.62 : 1) * (1 - seen) }

  go(mode: SeaMode, cur: string | null) {
    if (mode === this.mode && cur === this.cur) return
    if (this.cur) this.last = this.cur
    this.mode = mode
    this.cur = cur
    this.fly()
  }

  private fly() {
    this.from = { ...this.cam, c: [...this.cam.c] }
    this.moving = performance.now()
    this.wake()
  }

  private center(k: number): [number, number] { return [k % this.cols + 0.5, Math.floor(k / this.cols) + 0.5] }

  private view(): Cam {
    const slot = this.cur ? this.lands.findIndex((l) => l?.key === this.cur) : -1
    if (this.mode === 'home' || slot < 0) {
      const h = this.H - 134, s = Math.min((this.W * 0.985) / this.cols, h / (this.rows * TILT + 0.1), 460)
      return { x: this.W / 2, y: 50 + h / 2 + s * 0.05, c: [this.cols / 2, this.rows / 2], s }
    }
    const c = this.center(slot), narrow = this.W < 760
    if (this.mode === 'over') {
      const w = narrow ? this.W : this.W * 0.56, h = narrow ? this.H * 0.44 : this.H
      return { x: w / 2, y: h * 0.53, c, s: Math.min(w * 1.12, h / (TILT * 0.92)) }
    }
    const w = this.side() || 210
    return { x: w / 2, y: 112, c, s: w * 1.24 }
  }

  private step(now: number) {
    const to = this.view()
    if (!this.moving) { this.cam = to; return }
    const k = this.calm ? 1 : clamp((now - this.moving) / 950, 0, 1), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2
    this.cam = { x: mix(this.from.x, to.x, e), y: mix(this.from.y, to.y, e), c: [mix(this.from.c[0], to.c[0], e), mix(this.from.c[1], to.c[1], e)], s: Math.exp(mix(Math.log(this.from.s), Math.log(to.s), e)) }
    if (k >= 1) this.moving = 0
  }

  private at(k: number, x: number, z: number) {
    const a = this.maps[k]!, u = clamp(x * N - 0.5, 0, N - 2), v = clamp(z * N - 0.5, 0, N - 2), i = u | 0, j = v | 0, f = u - i, g = v - j
    return Math.max(0, mix(mix(a[j * N + i]!, a[j * N + i + 1]!, f), mix(a[(j + 1) * N + i]!, a[(j + 1) * N + i + 1]!, f), g))
  }

  private project(X: number, Z: number, y = 0): [number, number] {
    return [this.cam.x + (X - this.cam.c[0]) * this.cam.s, this.cam.y + ((Z - this.cam.c[1]) * TILT - y * RISE) * this.cam.s]
  }

  private spot(land: SeaIsle, light: Light): [number, number] {
    const at = Math.max(0, land.hills.findIndex((h) => h.path === light.path)), hill = land.hills[at]
    if (!hill) return [0.5, 0.5]
    const kin = land.lights.filter((l) => l.path === light.path), a = 1.1 + kin.indexOf(light) * 2.6, wide = kin.length > 1 ? 1 : 0.3
    return [hill.x + Math.cos(a) * hill.r * 0.52 * wide, hill.z + Math.sin(a) * hill.r * 0.42 * wide]
  }

  private place(el: HTMLElement, x: number, y: number) { el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)` }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame)
    if (document.hidden) { this.prev = now; return }
    const running = this.lands.some((l) => l?.running), busy = !!this.moving || now < this.lively
    // While someone reads, or rows cover the sea, the water stands still.
    const gap = this.moving ? 0 : busy ? 30 : this.covered || this.mode === 'read' || this.calm ? 1000 : running || document.hasFocus() ? 33 : 120
    if (now - this.drew < gap) return
    this.drew = now
    const dt = Math.min((now - this.prev) / 1000, 0.12)
    this.prev = now
    if (this.mode !== 'read' && !this.calm) this.clock += dt
    this.step(now)
    this.solo = this.calm ? +!!this.cur : clamp(this.solo + (this.cur ? dt : -dt) / 0.8, 0, 1)
    this.live(dt)
    this.words()
    this.path()
    this.paint()
  }

  private live(dt: number) {
    let freed = false
    this.lands.forEach((land, k) => {
      if (!land) return
      const to = land.sink ? 0 : 1
      if (land.rise !== to) { land.rise = this.calm ? to : clamp(land.rise + (to ? dt / 1.3 : -dt / 0.7), 0, 1); this.wake(300) }
      land.hills.forEach((h, i) => {
        const goal = this.target(land, h), at = land.fog[i] ?? goal
        if (Math.abs(goal - at) > 0.004) { land.fog[i] = this.calm ? goal : mix(at, goal, 1 - Math.exp(-dt * 2.2)); this.wake(400) }
      })
      for (const light of land.lights) { const g = land.glow.get(light.id) ?? 0; if (g < 1) { land.glow.set(light.id, this.calm ? 1 : Math.min(1, g + dt / 1.2)); this.wake(300) } }
      if (land.sink && land.rise <= 0) { this.lands[k] = null; this.maps[k] = new Float32Array(N * N).fill(-0.2); this.upload(k); freed = true }
    })
    if (freed) this.settle()
  }

  private words() {
    const open = this.lands.findIndex((l) => l?.key === this.cur)
    for (const el of this.stage.querySelectorAll<HTMLElement>('[data-isle]')) {
      const k = this.lands.findIndex((l) => !!l && l.key === el.dataset.isle && !l.sink)
      const show = this.mode === 'home' && k >= 0 && this.lands[k]!.rise > 0.85 && !this.covered && !(this.moving && performance.now() - this.moving < 450)
      el.classList.toggle('isle-off', !show)
      if (k < 0) continue
      const c = this.center(k), q = this.project(c[0] - 0.5, c[1] - 0.46), s = this.cam.s
      el.style.width = `${s * 0.94}px`
      el.style.height = `${s * TILT * 0.94}px`
      this.place(el, q[0] + s * 0.03, q[1])
    }
    const land = this.lands[open], shown = this.mode === 'over' && !this.moving && !!land && land.rise >= 1
    const taken: [number, number, number][] = []
    for (const el of this.stage.querySelectorAll<HTMLElement>('[data-hill],[data-light]')) {
      const hill = land?.hills.find((h) => h.path === el.dataset.hill), light = land?.lights.find((l) => l.id === el.dataset.light)
      el.classList.toggle('isle-off', !shown || (!hill && !light))
      if (!shown || !land) continue
      const c = this.center(open)
      if (light) {
        const [x, z] = this.spot(land, light)
        this.place(el, ...this.project(c[0] - 0.5 + x, c[1] - 0.5 + z, this.at(open, x, z) + 0.03))
      } else if (hill) {
        const q = this.project(c[0] - 0.5 + hill.x, c[1] - 0.5 + hill.z, this.at(open, hill.x, hill.z)), w = el.offsetWidth, x = clamp(q[0] - w / 2, 6, this.W - w - 6)
        let y = Math.max(20, q[1] - Math.max(30, this.cam.s * 0.05))
        for (let i = 0; i < 6; i++) { const hit = taken.find((b) => x < b[0] + b[2] + 4 && b[0] < x + w + 4 && Math.abs(y - b[1]) < 30); if (!hit) break; y = hit[1] + 30 }
        taken.push([x, y, w])
        this.place(el, x, y)
      }
    }
  }

  private path() {
    const cx = this.ink, open = this.lands.findIndex((l) => l?.key === this.cur)
    cx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    cx.clearRect(0, 0, this.W, this.H)
    cx.lineCap = 'round'
    if (this.mode === 'home' && !this.covered) {
      const groups = new Map<string, number[]>()
      for (const isle of this.want) { const k = this.lands.findIndex((l) => l?.key === isle.key); if (isle.group && k >= 0) groups.set(isle.group, [...(groups.get(isle.group) ?? []), k]) }
      for (const slots of groups.values()) for (let i = 0; i < slots.length - 1; i++) {
        const ends = [slots[i]!, slots[i + 1]!].map((k) => { const c = this.center(k); return this.project(c[0], c[1] - 0.05, 0.12) }) as [[number, number], [number, number]]
        cx.globalAlpha = Math.min(this.lands[slots[i]!]!.rise, this.lands[slots[i + 1]!]!.rise) * 0.95
        cx.lineWidth = 3.5
        cx.strokeStyle = this.dark ? '#ffe2a8' : '#fff'
        cx.setLineDash([0.5, 9])
        cx.lineDashOffset = this.calm ? 0 : -performance.now() / 60
        cx.beginPath()
        cx.moveTo(...ends[0])
        cx.quadraticCurveTo((ends[0][0] + ends[1][0]) / 2, Math.min(ends[0][1], ends[1][1]) - this.cam.s * 0.34, ...ends[1])
        cx.stroke()
      }
      cx.setLineDash([])
      cx.lineDashOffset = 0
      cx.globalAlpha = 1
    }
    const land = this.lands[open]
    if (!land || land.running) return
    const read = this.mode === 'read', alpha = Math.min(1, smooth(320, 700, this.cam.s) * 0.9 + (read ? 0.75 : 0)), hills = land.hills.filter((h) => !h.quiet), c = this.center(open)
    if (alpha < 0.02) return
    cx.globalAlpha = alpha
    for (let i = 0; i < hills.length - 1; i++) {
      const A = hills[Math.max(0, i - 1)]!, B = hills[i]!, C = hills[i + 1]!, E = hills[Math.min(hills.length - 1, i + 2)]!
      cx.beginPath()
      for (let j = 0; j <= 30; j++) {
        const t = j / 30, on = (d: 'x' | 'z') => 0.5 * (2 * B[d] + (C[d] - A[d]) * t + (2 * A[d] - 5 * B[d] + 4 * C[d] - E[d]) * t * t + (3 * B[d] - A[d] - 3 * C[d] + E[d]) * t * t * t), x = on('x'), z = on('z')
        cx.lineTo(...this.project(c[0] - 0.5 + x, c[1] - 0.5 + z, this.at(open, x, z) + 0.006))
      }
      const done = land.seen(B.path) >= 1 && land.seen(C.path) >= 1
      cx.setLineDash(done ? [] : [0.5, read ? 5 : 8])
      cx.lineWidth = read ? 2 : 3
      cx.strokeStyle = this.dark ? 'rgba(255,255,255,.85)' : 'rgba(15,40,48,.75)'
      cx.stroke()
    }
    cx.setLineDash([])
    const here = read && land.hills.find((h) => h.path === this.file)
    if (here) {
      cx.beginPath()
      cx.arc(...this.project(c[0] - 0.5 + here.x, c[1] - 0.5 + here.z, this.at(open, here.x, here.z)), 11, 0, 7)
      cx.lineWidth = 2
      cx.strokeStyle = this.dark ? '#fff' : '#0f1c20'
      cx.stroke()
    }
    cx.globalAlpha = 1
  }

  private paint() {
    const gl = this.gl
    if (!gl) return
    const open = this.lands.findIndex((l) => l?.key === this.cur), pearls: number[][] = [], lights: number[][] = [], colours: number[][] = [], s = this.cam.s
    const glow = (x: number, y: number, z: number, power: number, tone: number) => { if (lights.length < LIGHTS) { lights.push([x, y, z, power]); colours.push(LIGHT[tone]!) } }
    for (const k of open < 0 ? this.lands.keys() : [open, ...[...this.lands.keys()].filter((i) => i !== open)]) {
      const land = this.lands[k]
      if (!land || land.rise < 0.6 || (open >= 0 && k !== open && !this.moving)) continue
      const [cx, cz] = this.center(k), ox = cx - 0.5, oz = cz - 0.5
      // Each reviewer still at work crosses the island along its own path.
      if (land.running) for (let r = 0; r < Math.min(land.readers, 6); r++) {
        const stops: [number, number][] = [[-0.02, 0.2 + (r % 3) * 0.3], ...land.hills.map((_, i): [number, number] => { const h = land.hills[(i + r) % land.hills.length]!; return [h.x, h.z] }), [1.02, 0.3 + (r % 4) * 0.2]]
        const t = (this.clock / (7 + r * 1.3) + r * 0.31) % 1 * (stops.length - 1), i = Math.min(Math.floor(t), stops.length - 2), f = smooth(0, 1, (t - i) * 1.3)
        const x = mix(stops[i]![0], stops[i + 1]![0], f) + Math.sin(this.clock * 2 + r * 2) * 0.02, z = mix(stops[i]![1], stops[i + 1]![1], f), y = this.at(k, x, z) + 0.085, fade = smooth(0, 0.4, t) * smooth(stops.length - 1, stops.length - 1.4, t)
        pearls.push([...this.project(ox + x, oz + z, y), clamp(s * 0.019, 4, 12) * fade, 0])
        glow(ox + x, y, oz + z, 1.1 * fade, 0)
      }
      for (const light of [...land.lights].sort((a, b) => a.level - b.level)) {
        const [x, z] = this.spot(land, light), y = this.at(k, x, z) + 0.03, on = land.glow.get(light.id) ?? 0, tone = light.level
        const pulse = light.level === 1 && this.mode !== 'read' ? 1 + Math.sin(this.clock * 2.6) * 0.07 : 1, small = [0, 5, 4, 3, 3][tone]!, big = [0, 16, 12, 9, 10][tone]!
        pearls.push([...this.project(ox + x, oz + z, y), on * pulse * clamp(s * [0, 0.0225, 0.017, 0.012, 0.014][tone]!, small, big) * (light.id === this.light && this.mode === 'read' ? 1.4 : 1), tone])
        glow(ox + x, y + 0.02, oz + z, on * [0, 1.25, 0.8, 0.35, 0.6][tone]!, tone)
      }
    }
    const still = this.mode === 'read' && !this.moving, u = this.u
    gl.viewport(0, 0, this.water.width, this.water.height)
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(0, 0, still ? Math.ceil((this.side() + 2) * this.dpr) : this.water.width, this.water.height)
    const each = (f: (l: Land, k: number) => number) => Array.from({ length: LAYERS }, (_, k) => this.lands[k] ? f(this.lands[k]!, k) : 0)
    const fill = (rows: number[][], n: number, width: number) => Array.from({ length: n }, (_, i) => rows[i] ?? Array(width).fill(0)).flat()
    gl.uniform2f(u.R!, this.W, this.H)
    gl.uniform2f(u.O!, this.cam.x, this.cam.y)
    gl.uniform2f(u.C!, ...this.cam.c)
    gl.uniform2f(u.G!, this.cols, this.rows)
    gl.uniform1f(u.S!, s)
    gl.uniform1f(u.T!, this.clock)
    gl.uniform1f(u.P!, this.dpr)
    gl.uniform1f(u.D!, this.dark)
    gl.uniform1i(u.op!, open)
    gl.uniform1fv(u.rise!, each((l, k) => smooth(0, 1, l.rise) * (k === open || (open < 0 && l.key === this.last) ? 1 : 1 - this.solo)))
    gl.uniform1fv(u.fog!, each((l) => l.fog.length ? l.hills.reduce((a, h, i) => a + (l.fog[i] ?? 1) * (h.quiet ? 0.3 : 1), 0) / l.hills.length * 0.95 : 0))
    gl.uniform4fv(u.F!, fill(open < 0 ? [] : this.lands[open]!.hills.map((h, i) => [h.x, h.z, h.r, (this.lands[open]!.fog[i] ?? 1) * (h.quiet ? 0.85 : 1)]), HILLS, 4))
    gl.uniform4fv(u.L!, fill(lights, LIGHTS, 4))
    gl.uniform3fv(u.K!, fill(colours, LIGHTS, 3))
    gl.uniform4fv(u.Q!, fill(pearls, PEARLS, 4))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}
