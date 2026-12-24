// The cloud over Home and the bolts below it. Everything here is decoration: the page says the same in words.
const fragment = `precision highp float;uniform vec2 r;uniform float t,c,k,f,d;uniform vec2 l;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y);}
float b(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return s;}
float puff(vec2 p){float a=.55,s=0.;for(int i=0;i<5;i++){s+=a*(1.-abs(2.*n(p)-1.));p=mat2(1.55,1.15,-1.15,1.55)*p+7.3;a*=.48;}return s;}
float D(vec2 p,float y){vec2 q=p+vec2(t*.016,0.);float w=b(q*1.3+vec2(0.,t*.012));return puff(q*1.15+w*.75)*.62+w*.38+(.27-y)*(1.35+1.8*f)-.5*f;}
void main(){vec2 u=gl_FragCoord.xy/r;float y=1.-u.y;float as=r.x/r.y;vec2 p=vec2(u.x*as*1.5,y*2.3);
float e=D(p,y);float den=smoothstep(.42,.86,e);float up=D(p+vec2(-.05,-.12),y-.05);float rim=clamp(.5+(e-up)*2.6,0.,1.);
vec2 o=vec2((u.x-l.x)*as,(y-l.y)*1.5);float g=exp(-dot(o,o)*8.)*(.22+.42*c+1.6*k);float lit=g*(.25+1.1*(1.-rim)*den+.25*den);
vec3 cd=mix(vec3(.055,.105,.122),vec3(.33,.455,.49),rim*rim);cd+=vec3(1.,.80,.36)*lit*.8;
vec3 cl=mix(vec3(.74,.745,.73),vec3(1.),smoothstep(.15,.75,rim));cl=mix(cl,vec3(1.,.84,.36),clamp(lit*1.1,0.,.75));
float a=clamp(den*mix(.95,.9,d)+lit*.35,0.,1.)*smoothstep(.62,.3,y);gl_FragColor=vec4(mix(cl,cd,d),a);}`

export interface Shot { x0: number; y0: number; x1: number; y1: number; tone?: '--wn' | '--ok' }
interface Bolt extends Shot { grow: number; seed: number; alpha: number }
const TONES = ['--bolt', '--halo', '--wn', '--ok', '--tx'] as const
const noise = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }

export class BoltScene {
  calm = false
  charge = 0
  clear = false
  private bolts: Bolt[] = []
  private gl: WebGLRenderingContext | null
  private at: Record<string, WebGLUniformLocation | null> | null = null
  private g: CanvasRenderingContext2D
  private colours: Record<string, string> = {}
  private dark = true
  private width = 0
  private height = 0
  private flash = 0
  private light = 0.5
  private lit = 0
  private open = 0
  private ring: { x: number; y: number; t: number } | null = null
  private last = 0
  private drawn = 0
  private raf = 0
  private seen: ResizeObserver

  constructor(private root: HTMLElement, private sky: HTMLCanvasElement, private ink: HTMLCanvasElement, private shots: () => Shot[]) {
    this.g = ink.getContext('2d')!
    this.gl = sky.getContext('webgl', { premultipliedAlpha: false, antialias: false, powerPreference: 'low-power' })
    this.build()
    this.theme()
    this.seen = new ResizeObserver(() => this.size())
    this.seen.observe(root)
    this.size()
    this.raf = requestAnimationFrame(this.frame)
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.seen.disconnect()
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
  theme() {
    const probe = document.createElement('i')
    this.root.append(probe)
    for (const name of TONES) { probe.style.color = `var(${name})`; this.colours[name] = getComputedStyle(probe).color }
    probe.remove()
    const [r = 0, g = 0, b = 0] = (this.colours['--tx']!.match(/[\d.]+/g) ?? []).map(Number)
    this.dark = r + g + b > 380
    this.drawn = 0
  }
  strike() { this.flash = 1; this.drawn = 0; return new Promise<void>((done) => setTimeout(done, this.calm ? 0 : 420)) }
  land(x: number, y: number) { if (!this.calm) this.ring = { x, y, t: 0 } }

  private build() {
    const gl = this.gl
    if (!gl) return
    const make = (type: number, source: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); return s }
    const program = gl.createProgram()!
    gl.attachShader(program, make(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'))
    gl.attachShader(program, make(gl.FRAGMENT_SHADER, fragment))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const p = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(p)
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0)
    this.at = Object.fromEntries(['r', 't', 'c', 'k', 'f', 'd', 'l'].map((name) => [name, gl.getUniformLocation(program, name)]))
  }
  private size() {
    this.width = this.root.clientWidth
    this.height = this.root.clientHeight
    const scale = Math.min(devicePixelRatio || 1, 2)
    this.ink.width = this.width * scale
    this.ink.height = this.height * scale
    this.sky.width = Math.max(1, this.width * 0.6)
    this.sky.height = Math.max(1, this.height * 0.6)
    this.g.setTransform(scale, 0, 0, scale, 0, 0)
    this.drawn = 0
  }

  private frame = (ms: number) => {
    this.raf = requestAnimationFrame(this.frame)
    if (!this.width || document.hidden) return
    const shots = this.shots()
    const moving = this.flash > 0 || this.ring || shots.length !== this.bolts.length
    // Full speed only while a bolt is out, half for the cloud alone, and barely at all when Thunder is not in front.
    const gap = moving ? 0 : this.calm || !document.hasFocus() ? 200 : shots.length ? 0 : 32
    if (this.drawn && ms - this.drawn < gap) return
    this.drawn = ms
    const t = ms / 1000, dt = Math.min(0.05, Math.max(0, t - this.last))
    this.last = t
    const ease = (from: number, to: number, speed: number) => this.calm ? to : from + (to - from) * (1 - Math.exp(-dt * speed))
    shots.forEach((s, i) => {
      const b = this.bolts[i]
      if (!b) { this.bolts[i] = { ...s, grow: this.calm ? 1 : 0, seed: i * 17 + 3, alpha: 1 }; return }
      for (const k of ['x0', 'y0', 'x1', 'y1'] as const) b[k] = ease(b[k], s[k], 11)
      b.tone = s.tone
      b.alpha = ease(b.alpha, 1, 9)
      b.grow = this.calm ? 1 : Math.min(1, b.grow + dt * 3.2)
    })
    for (let i = this.bolts.length - 1; i >= shots.length; i--) {
      this.bolts[i]!.alpha = ease(this.bolts[i]!.alpha, 0, 9)
      if (this.bolts[i]!.alpha < 0.02) this.bolts.splice(i, 1)
    }
    this.flash = this.calm ? 0 : Math.max(0, this.flash - dt * 1.6)
    this.lit = ease(this.lit, shots.length ? this.charge : 0, 3)
    this.open = ease(this.open, this.clear ? 1 : 0, 1.4)
    this.light = ease(this.light, shots[0] ? shots[0].x0 / this.width : 0.5 + (this.calm ? 0 : 0.22 * Math.sin(t * 0.13)), 2)
    const pulse = this.flash > 0 ? Math.sin(Math.PI * Math.min(1, (1 - this.flash) * 1.4)) : 0
    this.cloud(this.calm ? 40 : t + 40, pulse)
    this.draw(t, dt, pulse)
  }

  private cloud(t: number, pulse: number) {
    const gl = this.gl, at = this.at
    if (!gl || !at) return
    gl.viewport(0, 0, this.sky.width, this.sky.height)
    gl.uniform2f(at.r!, this.sky.width, this.sky.height)
    gl.uniform1f(at.t!, t)
    gl.uniform1f(at.c!, this.lit + (this.calm ? 0 : 0.12 * Math.sin(t * 0.6)))
    gl.uniform1f(at.k!, pulse * 0.28)
    gl.uniform1f(at.f!, this.open)
    gl.uniform1f(at.d!, this.dark ? 1 : 0)
    gl.uniform2f(at.l!, this.light, 0.17)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private path(b: Bolt, t: number): [number, number][] {
    const n = 15, beat = this.calm ? 0 : t * 1.1 + b.seed, i0 = Math.floor(beat), f = beat - i0, mix = f * f * (3 - 2 * f)
    const dx = b.x1 - b.x0, dy = b.y1 - b.y0, reach = Math.min(30, 8 + Math.hypot(dx, dy) * 0.06)
    return Array.from({ length: n + 1 }, (_, i) => {
      const k = i / n, belly = Math.max(0, Math.sin(Math.PI * k)) ** 0.6, s = k * k * (3 - 2 * k)
      const jag = noise(i * 7 + i0 * 31 + b.seed) * (1 - mix) + noise(i * 7 + (i0 + 1) * 31 + b.seed) * mix
      return [b.x0 + dx * (0.35 * k + 0.65 * s) + jag * reach * belly, b.y0 + dy * k + noise(i * 3 + b.seed) * 5 * belly]
    })
  }
  private trace(points: [number, number][], upto: number) {
    const g = this.g, m = (points.length - 1) * upto, whole = Math.floor(m)
    g.beginPath()
    g.moveTo(...points[0]!)
    for (let i = 1; i <= whole; i++) g.lineTo(...points[i]!)
    const a = points[whole]!, c = points[whole + 1]
    if (c) g.lineTo(a[0] + (c[0] - a[0]) * (m - whole), a[1] + (c[1] - a[1]) * (m - whole))
  }
  private glow(x: number, y: number, r: number, colour: string, alpha: number) {
    const g = this.g, wash = g.createRadialGradient(x, y, 0, x, y, r)
    wash.addColorStop(0, colour)
    const [red, green, blue] = colour.match(/[\d.]+/g) ?? []
    wash.addColorStop(1, `rgba(${red}, ${green}, ${blue}, 0)`)
    g.globalAlpha = alpha
    g.fillStyle = wash
    g.fillRect(x - r, y - r, r * 2, r * 2)
  }
  private draw(t: number, dt: number, pulse: number) {
    const g = this.g
    g.globalAlpha = 1
    g.clearRect(0, 0, this.width, this.height)
    g.lineJoin = g.lineCap = 'round'
    for (const b of this.bolts) {
      const points = this.path(b, t), core = this.colours[b.tone ?? '--bolt']!, halo = b.tone ? core : this.colours['--halo']!, swell = 1 + pulse * 0.9
      if (b.grow >= 1) this.glow(b.x1, b.y1, 95 * swell, halo, (this.dark ? 0.3 : 0.5) * b.alpha)
      g.strokeStyle = halo
      for (const [w, a] of [[30, 0.035], [23, 0.04], [17, 0.05], [12, 0.07], [8, 0.11], [5, 0.2]] as const) {
        this.trace(points, b.grow)
        g.lineWidth = w * swell
        g.globalAlpha = a * b.alpha * (this.dark ? 1 : 1.7)
        g.stroke()
      }
      this.trace(points, b.grow)
      g.strokeStyle = core
      g.lineWidth = 2.2 * swell
      g.globalAlpha = b.alpha
      g.stroke()
      if (!b.tone && b.grow >= 1) for (const [i, side, length] of [[4, 1, 46], [8, -1, 58], [11, 1, 34]] as const) {
        const [x, y] = points[i]!, sway = this.calm ? 0 : Math.sin(t * 0.8 + i * 2) * 4
        g.beginPath()
        g.moveTo(x, y)
        g.lineTo(x + side * length * 0.42 + sway, y + length * 0.22)
        g.lineTo(x + side * length * 0.55, y + length * 0.5)
        g.lineTo(x + side * length, y + length * 0.72 + sway)
        g.lineWidth = 1.2
        g.globalAlpha = 0.45 * b.alpha
        g.stroke()
      }
      if (this.flash > 0.2) {
        const k = Math.min(1, (1 - this.flash) / 0.6) * (points.length - 1), i = Math.min(points.length - 2, Math.floor(k)), a = points[i]!, c = points[i + 1]!
        this.glow(a[0] + (c[0] - a[0]) * (k - i), a[1] + (c[1] - a[1]) * (k - i), 34, core, 0.9)
      }
    }
    if (this.ring) {
      this.ring.t += dt / 1.3
      for (const late of [0, 0.22]) {
        const k = this.ring.t - late
        if (k <= 0 || this.ring.t >= 1) continue
        g.beginPath()
        g.ellipse(this.ring.x, this.ring.y, 30 + k * 260, 5 + k * 34, 0, 0, 7)
        g.strokeStyle = this.colours['--halo']!
        g.lineWidth = 2
        g.globalAlpha = (1 - this.ring.t) * 0.7
        g.stroke()
      }
      if (this.ring.t >= 1) this.ring = null
    }
    g.globalAlpha = 1
  }
}
