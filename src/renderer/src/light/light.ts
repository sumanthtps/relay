import './light.css'
import { DROPS, fragment, vertex } from './shader'
import type { DiaLightEvent } from '../../../shared/dia-light'

const bridge = (window as unknown as { relay: { call: (name: string, ...args: unknown[]) => Promise<any>; on: (fn: (m: { type: string; data: any }) => void) => () => void } }).relay
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const tag = $<HTMLFormElement>('tag')
const out = tag.querySelector('output')!
const say = $<HTMLInputElement>('say')
const label = $('label')
const hold = $('hold')
const mic = $<HTMLButtonElement>('mic')
const canvas = $<HTMLCanvasElement>('gl')
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const dark = matchMedia('(prefers-color-scheme: dark)')

type Key = 'x' | 'y' | 'r' | 'tint'
type Drop = Record<Key, number> & { v: Record<Key, number>; to: Record<Key, number> }
const drop = (): Drop => ({ x: 0, y: 0, r: 0, tint: 0, v: { x: 0, y: 0, r: 0, tint: 0 }, to: { x: 0, y: 0, r: 0, tint: 0 } })
// 0 is the light under the notch, 1 the cursor, 2 its tail.
const drops = Array.from({ length: DROPS }, drop)
const [light, cursor, tail] = drops
let thinking = 0, think = 0, listening = false, flying = false
const menuBar = Math.max(24, screen.height - screen.availHeight > 0 ? (screen as unknown as { availTop?: number }).availTop ?? 32 : 32)
const home = () => ({ x: innerWidth / 2, y: Math.min(menuBar, 60) + 34 })
document.documentElement.style.setProperty('--top', `${home().y + 36}px`)

const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false })
const uniforms: Record<string, WebGLUniformLocation | null> = {}
let ratio = 1
function setup() {
  if (!gl) return
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.bindAttribLocation(program, 0, 'a')
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'a'), 2, gl.FLOAT, false, 0, 0)
  for (const u of ['R', 'P', 'T', 'D', 'A', 'K', 'L', 'S', 'Q', 'b', 'z', 'mv']) uniforms[u] = gl.getUniformLocation(program, u)
  gl.enable(gl.SCISSOR_TEST)
}
function size() {
  ratio = Math.min(devicePixelRatio || 1, 1.5)
  canvas.width = innerWidth * ratio
  canvas.height = innerHeight * ratio
  if (light.to.r > 0) Object.assign(light.to, home())
}
let last = performance.now(), painted: number[] | undefined
const start = last
function frame(now: number) {
  requestAnimationFrame(frame)
  const dt = Math.min((now - last) / 1000, 0.05), t = (now - start) / 1000
  last = now
  if (light.to.r > 0) light.to.r = 23 + (listening ? Math.abs(Math.sin(t * 7) * Math.sin(t * 3.1 + 1)) * 9 : 0)
  if (flying) { tail.to.x = cursor.x; tail.to.y = cursor.y }
  if (calm.matches) for (const d of drops) Object.assign(d, d.to)
  else for (let s = 0; s < 4; s++) for (const d of drops) {
    const stiff = d === cursor ? 300 : d === tail ? 150 : 120, damp = d === cursor ? 27 : d === tail ? 17 : 15
    for (const k of ['x', 'y', 'r', 'tint'] as const) { d.v[k] += ((d.to[k] - d[k]) * stiff - d.v[k] * damp) * dt / 4; d[k] += d.v[k] * dt / 4 }
  }
  think += (thinking - think) * Math.min(1, dt * 6)
  if (label.classList.contains('on')) {
    const w = label.offsetWidth, h = label.offsetHeight
    const x = cursor.x + 18 + w > innerWidth - 8 ? cursor.x - w - 18 : cursor.x + 18
    label.style.translate = `${Math.max(8, x)}px ${Math.min(cursor.y + 12, innerHeight - h - 8)}px`
  }
  if (!gl) return
  // Only the pixels around the drops are drawn, so an idle light costs very little.
  const live = drops.filter((d) => d.r > 0.4)
  const box = live.length
    ? [Math.min(...live.map((d) => d.x - d.r * 4 - 40)), Math.min(...live.map((d) => d.y - d.r * 4 - 40)), Math.max(...live.map((d) => d.x + d.r * 4 + 40)), Math.max(...live.map((d) => d.y + d.r * 4 + 40))]
    : undefined
  const area = box && painted ? [Math.min(box[0], painted[0]), Math.min(box[1], painted[1]), Math.max(box[2], painted[2]), Math.max(box[3], painted[3])] : box ?? painted
  painted = box
  if (!area) return
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.scissor(Math.floor(area[0] * ratio), Math.floor((innerHeight - area[3]) * ratio), Math.ceil((area[2] - area[0]) * ratio), Math.ceil((area[3] - area[1]) * ratio))
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  if (!box) return
  gl.uniform2f(uniforms.R, innerWidth, innerHeight)
  for (const [u, v] of [['P', ratio], ['T', calm.matches ? 4 : t], ['D', dark.matches ? 1 : 0], ['A', 0], ['K', think], ['L', 1], ['S', 1], ['Q', 0]] as const) gl.uniform1f(uniforms[u], v)
  gl.uniform4fv(uniforms.b, drops.flatMap((d) => [d.x, d.y, Math.max(d.r, 0), d.tint]))
  gl.uniform2f(uniforms.z, 1, 1)
  gl.uniform3f(uniforms.mv, 0, 0, 0)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
}

function tint(value: number) { for (const d of [light, cursor, tail]) d.to.tint = value }
function name(text: string) { label.textContent = text; label.classList.toggle('on', !!text) }
function fly(x: number, y: number) {
  if (!flying) {
    flying = true
    for (const d of [cursor, tail]) { Object.assign(d, { x: light.x, y: light.y }); d.v = { x: 0, y: 0, r: 0, tint: 0 } }
  }
  Object.assign(cursor.to, { x, y, r: 10 })
  tail.to.r = 6
}
function land() {
  flying = false
  name('')
  Object.assign(cursor.to, { ...home(), r: 0 })
  tail.to.r = 0
}
function show(text: string, mode = '') {
  shut(false)
  tag.className = mode
  out.textContent = text
  out.className = text.length > 70 ? 'long' : ''
}
function shut(closes: boolean) {
  const stop = $('stop')
  stop.title = closes ? 'Close · Esc' : 'Stop · Esc'
  stop.setAttribute('aria-label', closes ? 'Close Dia' : 'Stop Dia')
}
function type() {
  shut(true)
  tag.className = 'typing'
  say.value = ''
  say.placeholder = 'Ask Dia to do something'
  say.focus()
}

let task = '', settle: ReturnType<typeof setTimeout> | undefined
function render({ state, task: now, origin }: DiaLightEvent) {
  task = now
  const short = task.length > 46 ? task.slice(0, 45) + '…' : task
  clearTimeout(settle)
  hold.classList.toggle('on', state.phase === 'hold')
  thinking = ['thinking', 'warming', 'looking'].includes(state.phase) ? 1 : 0
  if (state.phase !== 'hold') tint(state.phase === 'done' ? 2 : state.phase === 'ask' || state.phase === 'error' ? 1 : 0)
  switch (state.phase) {
    case 'idle': land(); type(); break
    case 'warming': case 'looking': case 'thinking': show(short); break
    case 'taken': show(short); name('You have it'); break
    case 'acting':
      show(short)
      if (state.x !== undefined && state.y !== undefined) {
        fly(state.x - origin.x + Math.min(14, (state.box?.w ?? 0) / 3), state.y - origin.y + Math.min(10, (state.box?.h ?? 0) / 4))
        setTimeout(() => { cursor.to.r = 13; setTimeout(() => { if (flying) cursor.to.r = 10 }, 130) }, 230)
      }
      name(flying ? state.say : '')
      break
    case 'hold': {
      tint(1)
      name('')
      show('Waiting for you')
      $('question').textContent = state.title
      $('what').textContent = state.say
      $('yes').textContent = { send: 'Send', pay: 'Pay', delete: 'Delete', post: 'Post', account: 'Go ahead', other: 'Go ahead' }[state.reason]
      if (state.x !== undefined && state.y !== undefined) fly(state.x - origin.x, state.y - origin.y)
      const x = flying ? cursor.to.x : home().x - hold.offsetWidth / 2, y = flying ? cursor.to.y + 30 : home().y + 96
      const below = y + hold.offsetHeight < innerHeight - 12
      hold.style.translate = `${Math.max(12, Math.min(innerWidth - hold.offsetWidth - 12, x))}px ${below ? y : Math.max(12, cursor.to.y - hold.offsetHeight - 30)}px`
      break
    }
    case 'ask':
      land()
      show(state.say, 'typing asking')
      say.value = ''
      say.placeholder = 'Your answer'
      say.focus()
      break
    case 'done': case 'error': case 'stopped':
      land()
      show(state.say)
      settle = setTimeout(type, state.phase === 'stopped' ? 1400 : Math.min(14000, 3500 + state.say.length * 45))
      break
  }
}

let token = ''
function listen(on: boolean) {
  listening = on
  mic.setAttribute('aria-pressed', String(on))
}
mic.onclick = () => {
  if (token) { void bridge.call('diaStopVoice', token, true); return }
  token = crypto.randomUUID()
  say.placeholder = 'Starting the microphone'
  bridge.call('diaListen', 'voice', '0', token).catch((e: Error) => { token = ''; listen(false); say.placeholder = e.message })
}
tag.onsubmit = (e) => {
  e.preventDefault()
  const text = say.value.trim()
  if (!text) return
  show(text)
  void bridge.call('diaLightAsk', text)
}
out.onclick = () => { if (!hold.classList.contains('on')) { clearTimeout(settle); type() } }
$('stop').onclick = () => {
  if (token) void bridge.call('diaStopVoice', token, false)
  void bridge.call(tag.classList.contains('typing') && !tag.classList.contains('asking') ? 'diaLightClose' : 'diaLightStop')
}
$('yes').onclick = () => void bridge.call('diaLightApprove', true)
$('no').onclick = () => void bridge.call('diaLightApprove', false)
bridge.on(({ type: kind, data }) => {
  if (kind === 'dia-light') render(data as DiaLightEvent)
  if (kind === 'dia-voice-ready' && data.token === token) { listen(true); say.placeholder = 'Listening' }
  if (kind === 'dia-voice-result' && data.token === token) {
    token = ''
    listen(false)
    say.placeholder = data.error || 'Ask Dia to do something'
    if (data.text) { show(data.text); void bridge.call('diaLightAsk', data.text) }
  }
})

// Clicks pass through everywhere except on what Dia shows.
let over = false
addEventListener('mousemove', (e) => {
  const next = [tag, hold].some((el) => {
    if (el === tag ? tag.classList.contains('off') : !hold.classList.contains('on')) return false
    const r = el.getBoundingClientRect()
    return e.clientX >= r.left - 4 && e.clientX <= r.right + 4 && e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4
  })
  if (next !== over) void bridge.call('diaLightHit', (over = next))
})

setup()
size()
addEventListener('resize', size)
for (const d of drops) { d.x = d.to.x = home().x; d.y = d.to.y = -20 }
Object.assign(light.to, home(), { r: 23 })
requestAnimationFrame(frame)
void bridge.call('diaLightState').then(render)
