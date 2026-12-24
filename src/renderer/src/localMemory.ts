import { GiB } from '../../shared/localModels'

export interface MemoryView {
  ram: number
  used: number
  loaded: { name: string; bytes: number } | null
  preview: { name: string; bytes: number } | null
  busy: 'load' | 'work' | null
}
const TOP = 6
const HIGH = 104
export const gb = (bytes: number) => `${(bytes / GiB).toFixed(1).replace(/\.0$/, '')} GB`

// The Mac's memory drawn to scale. A model that is too big runs past the wall, and the picture zooms out to show by how much.
export class MemoryPicture {
  private frame = 0
  private last = 0
  private width = 0
  private view: MemoryView | null = null
  private at = { model: 0, scale: 0, ghost: 0, preview: 0 }
  private sparks: { x: number; y: number; v: number; l: number }[] = []
  private colors: Record<string, string> = {}
  private readonly watch: ResizeObserver
  private readonly cx: CanvasRenderingContext2D
  constructor(private canvas: HTMLCanvasElement, private labels: HTMLElement[]) {
    this.cx = canvas.getContext('2d')!
    this.watch = new ResizeObserver(() => this.size())
    this.watch.observe(canvas)
    document.addEventListener('visibilitychange', this.wake)
  }

  private get still() { return !!this.canvas.closest('.reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches }

  show(view: MemoryView) {
    if (!this.view) this.at = { model: view.loaded?.bytes ?? 0, scale: view.ram, ghost: 0, preview: 0 }
    this.view = view
    this.paint()
    this.wake()
  }

  paint() {
    const style = getComputedStyle(this.canvas)
    for (const name of ['well', 'apps', 'from', 'to', 'over', 'wall']) this.colors[name] = style.getPropertyValue(`--lm-${name}`).trim()
  }

  stop() {
    cancelAnimationFrame(this.frame)
    this.watch.disconnect()
    document.removeEventListener('visibilitychange', this.wake)
  }

  private size() {
    const box = this.canvas.getBoundingClientRect()
    const dpr = devicePixelRatio || 1
    this.width = this.canvas.offsetWidth
    this.canvas.width = Math.round(box.width * dpr)
    this.canvas.height = Math.round(box.height * dpr)
    const zoom = this.canvas.width / (this.width || 1)
    this.cx.setTransform(zoom, 0, 0, zoom, 0, 0)
    this.wake()
  }

  private wake = () => {
    if (this.frame || !this.width || !this.view || document.hidden) return
    this.last = performance.now()
    this.frame = requestAnimationFrame(this.draw)
  }

  private label(i: number, x: number, width: number, y = TOP + 32) {
    const el = this.labels[i]
    el.style.transform = `translate(${x}px,${y}px)`
    el.style.width = `${Math.max(0, width)}px`
    el.style.opacity = width > 40 ? '1' : '0'
  }

  private text(i: number, title: string, sub: string) {
    const [a, b] = this.labels[i].children
    if (a.textContent !== title) a.textContent = title
    if (b.textContent !== sub) b.textContent = sub
  }

  private draw = (now: number) => {
    const { cx, at, width: W, colors: C, still } = this
    const v = this.view!
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016)
    this.last = now
    const t = now / 1000
    const ease = (speed: number) => still ? 1 : 1 - Math.exp(-dt * speed)
    const target = v.loaded?.bytes ?? 0
    const most = v.used + (v.preview?.bytes ?? target)
    const scale = Math.max(v.ram, most + (most > v.ram ? v.ram * 0.05 : 0))
    at.model += (target - at.model) * ease(v.busy === 'load' ? 1.7 : 7)
    at.scale += (scale - at.scale) * ease(7)
    at.ghost += ((v.preview ? 1 : 0) - at.ghost) * ease(7)
    if (v.preview) at.preview += (v.preview.bytes - at.preview) * (at.ghost < 0.1 ? 1 : ease(7))
    const u = W / at.scale
    const wall = v.ram * u
    const start = Math.min(v.used * u, wall)
    const box = (x: number, w: number, r: number | number[]) => { cx.beginPath(); cx.roundRect(x, TOP, Math.max(0, w), HIGH, r) }

    cx.clearRect(0, 0, W, 200)
    box(0, wall, 12); cx.fillStyle = C.well; cx.fill()
    cx.save(); box(0, wall, 12); cx.clip(); cx.fillStyle = C.apps; cx.fillRect(0, TOP, start - 2, HIGH); cx.restore()
    const body = (bytes: number, alpha: number, ghost: boolean) => {
      const w = bytes * u
      if (w < 1 || alpha < 0.02) return
      cx.globalAlpha = alpha
      cx.save()
      box(0, wall, 12); cx.clip()
      const sway = ghost || still ? 0 : v.busy ? 5 : 2.5
      cx.beginPath(); cx.moveTo(start, TOP); cx.lineTo(start + w, TOP)
      for (let i = 0; i <= 12; i++) { const f = i / 12; cx.lineTo(start + w + Math.sin(f * 7 + t * 2.2) * sway * Math.sin(f * Math.PI), TOP + f * HIGH) }
      cx.lineTo(start, TOP + HIGH); cx.closePath()
      const fill = cx.createLinearGradient(start, 0, start + w, 0)
      fill.addColorStop(0, C.from); fill.addColorStop(1, C.to); cx.fillStyle = fill
      if (ghost) {
        cx.globalAlpha = alpha * 0.3; cx.fill(); cx.globalAlpha = alpha
        cx.setLineDash([6, 5]); cx.lineWidth = 2; cx.strokeStyle = C.to
        cx.beginPath(); cx.roundRect(start + 1, TOP + 1, Math.max(0, w - 2), HIGH - 2, 7); cx.stroke(); cx.setLineDash([])
      } else {
        cx.fill()
        if (v.busy === 'work' && !still) this.stream(start, w, dt)
      }
      cx.restore()
      const over = start + w - wall
      if (over > 1) { cx.globalAlpha = alpha; box(wall + 2, over - 2, [0, 10, 10, 0]); cx.fillStyle = C.over; cx.fill() }
      cx.globalAlpha = 1
    }
    body(at.model, 1 - at.ghost, false)
    if (v.preview) body(at.preview, at.ghost, true)
    cx.lineWidth = 1.5; cx.strokeStyle = C.wall; box(0.75, wall - 1.5, 12); cx.stroke()

    const model = v.preview ?? v.loaded
    const size = v.preview ? at.preview : at.model
    const free = v.ram - v.used - (model ? size : 0)
    this.text(0, 'Mac and apps', gb(v.used)); this.label(0, 0, start - 4)
    if (model) this.text(1, model.name, gb(model.bytes))
    this.label(1, start, model ? Math.min(size * u, wall - start) - 4 : 0)
    if (free >= 0) { this.text(2, gb(free), 'free'); this.label(2, v.used * u + (model ? size * u : 0), free * u) }
    else { this.text(2, gb(-free), 'over'); this.label(2, Math.min(W - 70, Math.max(0, wall - 8)), 70, TOP + HIGH + 2) }
    this.labels[2].classList.toggle('over', free < 0)

    const settled = Math.abs(target - at.model) < 1e6 && Math.abs(scale - at.scale) < 1e6 && Math.abs((v.preview ? 1 : 0) - at.ghost) < 0.01 && (!v.preview || Math.abs(v.preview.bytes - at.preview) < 1e6)
    const alive = !settled || !still && !!(v.busy || v.loaded)
    this.frame = alive && !document.hidden ? requestAnimationFrame(this.draw) : 0
  }

  private stream(start: number, w: number, dt: number) {
    const { cx } = this
    cx.clip()
    if (Math.random() < dt * 34) this.sparks.push({ x: 0, y: TOP + 7 + Math.random() * (HIGH - 14), v: 0.5 + Math.random() * 0.6, l: 16 + Math.random() * 36 })
    this.sparks = this.sparks.filter((s) => (s.x += s.v * dt) < 1.2)
    cx.lineWidth = 1.8; cx.lineCap = 'round'
    for (const s of this.sparks) {
      const x = start + s.x * w
      const line = cx.createLinearGradient(x - s.l, 0, x, 0)
      line.addColorStop(0, '#ffffff00'); line.addColorStop(1, '#ffffffcc')
      cx.strokeStyle = line; cx.beginPath(); cx.moveTo(x - s.l, s.y); cx.lineTo(x, s.y); cx.stroke()
    }
  }
}
