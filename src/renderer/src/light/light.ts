import './light.css'
import { spokenAnswer } from '../../../shared/dia-guard'
import type { DiaInk, DiaNote } from '../../../core/dia/driver'
import { Talk } from './talk'
import { Ear } from '../../../shared/dia-ready'
import { DROPS, fragment, vertex } from './shader'
import type { DiaDrop, DiaLightEvent, DiaMark } from '../../../shared/dia-light'

const bridge = (window as unknown as { relay: { call: (name: string, ...args: unknown[]) => Promise<any>; on: (fn: (m: { type: string; data: any }) => void) => () => void } }).relay
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const tag = $<HTMLFormElement>('tag')
const out = tag.querySelector('output')!
const say = $<HTMLInputElement>('say')
const label = $('label')
const hold = $('hold')
const mic = $<HTMLButtonElement>('mic')
const speaker = $<HTMLButtonElement>('voice')
const canvas = $<HTMLCanvasElement>('gl')
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const dark = matchMedia('(prefers-color-scheme: dark)')

type Key = 'x' | 'y' | 'r' | 'tint'
type Drop = Record<Key, number> & { v: Record<Key, number>; to: Record<Key, number> }
const drop = (): Drop => ({ x: 0, y: 0, r: 0, tint: 0, v: { x: 0, y: 0, r: 0, tint: 0 }, to: { x: 0, y: 0, r: 0, tint: 0 } })
// 0 is the light under the notch, 1 the cursor, 2 its tail, 3 to 5 the background tasks.
const drops = Array.from({ length: DROPS }, drop)
const [light, cursor, tail, ...small] = drops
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
  if (light.to.r > 0) light.to.r = 23 + (talk ? talk.level() * 15 : listening ? Math.abs(Math.sin(t * 7) * Math.sin(t * 3.1 + 1)) * 9 : 0)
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
  say.placeholder = talk && listening ? 'I’m listening' : 'Ask Dia to do something'
  say.focus()
}

// Notes stay beside the window until the user closes them, even after Dia has gone.
const notes = $('notes')
let top = 1
const counted = () => void bridge.call('diaLightNotes', notes.childElementCount)
function pin(id: string, note: DiaNote, origin: { x: number; y: number }) {
  const card = document.createElement('article')
  const bar = document.createElement('header')
  const title = document.createElement('b')
  title.textContent = note.title || 'Note'
  const button = (label: string, className: string, run: (b: HTMLButtonElement) => void) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.title = label
    b.setAttribute('aria-label', label)
    b.className = className
    b.onclick = () => run(b)
    return b
  }
  const text = (note.title ? note.title + '\n\n' : '') + note.text
  bar.append(title, button('Copy', 'copy', (b) => void navigator.clipboard.writeText(text).then(() => { b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1200) })),
    button('Close note', 'x', () => { card.remove(); counted() }))
  const body = document.createElement('div')
  let list: HTMLUListElement | undefined
  for (const line of note.text.split('\n')) {
    const item = /^\s*(?:[-•*]|\d+[.)])\s+(.*)/.exec(line)
    if (!line.trim()) { list = undefined; continue }
    const el = document.createElement(item ? 'li' : 'p')
    el.textContent = (item ? item[1] : line).replace(/\*\*/g, '')
    if (item) { if (!list) body.append((list = document.createElement('ul'))); list.append(el) } else { list = undefined; body.append(el) }
  }
  if (note.daily) {
    const open = button('Open the day', 'go', () => { card.remove(); counted(); void bridge.call('diaOpenDaily') })
    open.textContent = 'Open the day'
    body.append(open)
  }
  card.id = 'n' + id
  card.style.zIndex = String(++top)
  card.append(bar, body)
  notes.append(card)
  while (notes.childElementCount > 6) notes.firstElementChild!.remove()
  const w = card.offsetWidth, h = card.offsetHeight, left = note.frame.x - origin.x, right = left + note.frame.w
  const x = right + 14 + w < innerWidth ? right + 14 : left - 14 - w > 0 ? left - 14 - w : innerWidth - w - 18
  let y = Math.max(home().y + 90, note.frame.y - origin.y + 12)
  for (const other of notes.children) {
    const r = other.getBoundingClientRect()
    if (other !== card && r.left < x + w && r.right > x && r.bottom + 10 > y && r.top < y + h) y = r.bottom + 10
  }
  move(card, x, Math.min(y, innerHeight - h - 12))
  // The note opens out of the light.
  if (!calm.matches) card.animate([{ clipPath: `circle(14px at ${home().x < x ? 20 : w - 20}px 20px)`, opacity: 0.4 }, { clipPath: `circle(${Math.hypot(w, h) + 40}px at ${home().x < x ? 20 : w - 20}px 20px)`, opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' })
  bar.onpointerdown = (e) => {
    if ((e.target as HTMLElement).closest('button')) return
    const r = card.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top
    bar.setPointerCapture(e.pointerId)
    card.style.zIndex = String(++top)
    bar.onpointermove = (m) => move(card, m.clientX - dx, m.clientY - dy)
    bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = null }
  }
  counted()
}
function move(card: HTMLElement, x: number, y: number) {
  card.style.left = `${Math.max(6, Math.min(innerWidth - card.offsetWidth - 6, x))}px`
  card.style.top = `${Math.max(6, Math.min(innerHeight - 40, y))}px`
}

const ink = document.getElementById('ink') as unknown as SVGSVGElement
let fade: ReturnType<typeof setTimeout> | undefined
function wipe() { clearTimeout(fade); ink.replaceChildren() }
function draw({ shape, label: words, ...at }: DiaInk, origin: { x: number; y: number }) {
  const ns = 'http://www.w3.org/2000/svg'
  const x = at.x - origin.x, y = at.y - origin.y, { w, h } = at, cx = x + w / 2, cy = y + h / 2
  const px = Math.max(w * 0.16, 12), py = Math.max(h * 0.28, 10)
  const up = cy > innerHeight / 2
  const paths = {
    circle: `M${x - px * 0.5} ${cy + 2}C${x - px} ${y - py * 1.2},${x + w + px * 1.1} ${y - py * 1.3},${x + w + px} ${cy}C${x + w + px * 0.9} ${y + h + py * 1.4},${x - px * 1.3} ${y + h + py * 1.2},${x - px * 0.9} ${cy - 3}C${x - px * 0.6} ${y - py * 0.5},${cx - w * 0.1} ${y - py * 1.1},${cx + w * 0.2} ${y - py}`,
    underline: `M${x - 3} ${y + h + 4}Q${cx} ${y + h + 9} ${x + w + 3} ${y + h + 3}M${x + w * 0.12} ${y + h + 10}Q${cx} ${y + h + 13} ${x + w * 0.9} ${y + h + 9}`,
    box: `M${x - 6} ${y - 5}L${x + w + 7} ${y - 7}L${x + w + 5} ${y + h + 6}L${x - 7} ${y + h + 5}L${x - 5} ${y - 9}`,
    arrow: up ? `M${cx - 74} ${y - 78}Q${cx - 14} ${y - 70} ${cx} ${y - 9}M${cx - 15} ${y - 22}L${cx} ${y - 8}L${cx + 10} ${y - 25}` : `M${cx - 74} ${y + h + 78}Q${cx - 14} ${y + h + 70} ${cx} ${y + h + 9}M${cx - 15} ${y + h + 22}L${cx} ${y + h + 8}L${cx + 10} ${y + h + 25}`
  }
  const g = document.createElementNS(ns, 'g')
  for (const kind of ['halo', 'line']) {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', paths[shape])
    path.setAttribute('class', kind)
    path.setAttribute('pathLength', '1')
    g.append(path)
  }
  ink.append(g)
  const text = document.createElementNS(ns, 'text')
  text.textContent = words
  text.setAttribute('class', 'words')
  g.append(text)
  const wide = text.getComputedTextLength()
  const tx = Math.max(10, Math.min(innerWidth - wide - 10, shape === 'arrow' ? cx - 84 - wide * 0.6 : cx - wide / 2))
  const ty = shape === 'arrow' ? (up ? y - 86 : y + h + 98) : y + h + py + 28 < innerHeight ? y + h + py + 28 : y - py - 14
  text.setAttribute('x', String(tx))
  text.setAttribute('y', String(ty))
  fly(x + w + 4, y + h + 2)
  clearTimeout(fade)
  fade = setTimeout(wipe, 25_000)
}

// Background tasks wait beside the light as small drops.
const tasks = $('drops')
function hang(list: DiaDrop[], resting: boolean) {
  const old = new Map([...tasks.children].map((el) => [(el as HTMLElement).dataset.id, el as HTMLButtonElement]))
  small.forEach((d, i) => {
    const t = resting ? undefined : list[i]
    const x = home().x + 62 + i * 30, y = home().y + 3
    if (!t) { d.to.r = 0; return }
    if (d.to.r === 0) Object.assign(d, { x: light.x, y: light.y, r: 4 })
    Object.assign(d.to, { x, y, r: t.state === 'working' ? 7 : 9, tint: { working: 0, needs: 1, failed: 1, done: 2 }[t.state] })
    const b = old.get(t.id) ?? document.createElement('button')
    old.delete(t.id)
    b.type = 'button'
    b.dataset.id = t.id
    b.title = `${t.title} · ${{ working: 'Working', needs: 'Needs you', failed: 'Failed', done: 'Done' }[t.state]}`
    b.setAttribute('aria-label', b.title)
    b.style.left = `${x - 14}px`
    b.style.top = `${y - 14}px`
    b.onclick = () => void bridge.call('diaLightTask', t.id)
    if (!b.isConnected) tasks.append(b)
  })
  for (const el of old.values()) el.remove()
}

let phase = '', live = false, origin = { x: 0, y: 0 }
let task = '', settle: ReturnType<typeof setTimeout> | undefined
function render(event: DiaLightEvent) {
  const { state } = event
  origin = event.origin
  live = event.live
  loud(event.voice)
  hang(event.drops, state.phase === 'resting')
  const same = JSON.stringify([state, event.task])
  // A background task changed, not Dia herself.
  if (same === shown) return
  shown = same
  if (!phase && event.talk) setTimeout(chat)
  phase = state.phase
  task = event.task
  light.to.r = phase === 'resting' ? 0 : 23
  if (phase === 'acting' || phase === 'warming' || phase === 'resting') wipe()
  const short = task.length > 46 ? task.slice(0, 45) + '…' : task
  clearTimeout(settle)
  hold.classList.toggle('on', state.phase === 'hold')
  thinking = ['thinking', 'warming', 'looking'].includes(state.phase) ? 1 : 0
  if (state.phase !== 'hold') tint(state.phase === 'done' ? 2 : state.phase === 'ask' || state.phase === 'error' ? 1 : 0)
  switch (state.phase) {
    case 'idle': land(); type(); break
    case 'resting': hush(); land(); tag.className = 'off'; break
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
      aloud(`${state.title} ${state.say}`)
      tint(1)
      name('')
      show('Waiting for you')
      $('question').textContent = state.title
      $('what').textContent = state.say
      $('yes').textContent = { send: 'Send', pay: 'Pay', delete: 'Delete', post: 'Post', account: 'Go ahead', replace: 'Replace', run: 'Run', install: 'Install', security: 'Go ahead', share: 'Share', agree: 'Agree', other: 'Go ahead' }[state.reason]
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
      aloud(state.say)
      break
    case 'done': case 'error': case 'stopped':
      land()
      show(state.say)
      if (state.phase !== 'stopped') aloud(state.say)
      if (ink.childElementCount && state.phase === 'done') { flying = true; cursor.to.r = 10; tail.to.r = 6 }
      settle = setTimeout(type, state.phase === 'stopped' ? 1400 : Math.min(14000, 3500 + state.say.length * 45))
      break
  }
}

let shown = '', talk: Talk | undefined, byVoice = false, voice = false
function loud(on: boolean) {
  voice = on
  talk?.mute(!on)
  if (!on) speechSynthesis.cancel()
  speaker.setAttribute('aria-pressed', String(on))
  speaker.title = on ? 'Mute her voice' : 'Turn her voice on'
}
speaker.onclick = () => { loud(!voice); void bridge.call('diaSetPrefs', { voice }) }
// Her live voice when a call is on. Otherwise the Mac's own, and only if the user spoke first.
function aloud(text: string) {
  if (talk) { talk.say(text); return }
  if (!byVoice || !voice) return
  speechSynthesis.cancel()
  const words = new SpeechSynthesisUtterance(text)
  const voices = speechSynthesis.getVoices()
  words.voice = ['Ava', 'Zoe', 'Allison', 'Samantha', 'Kate', 'Serena', 'Karen', 'Moira'].map((n) => voices.find((v) => v.name.startsWith(n) && v.lang.startsWith('en'))).find(Boolean) ?? null
  speechSynthesis.speak(words)
}
function hush() {
  talk?.close()
  talk = undefined
  speechSynthesis.cancel()
  listen(false)
  mic.title = 'Talk'
  mic.setAttribute('aria-label', 'Talk to Dia')
}
const ear = new Ear((words, how) => void bridge.call('diaLightHear', words, how))
function chat() {
  if (talk) return
  if (!live) { dictate(); return }
  say.placeholder = 'Connecting'
  const call: Talk = (talk = new Talk(bridge.call, {
    ready: () => {
      listen(true)
      mic.title = 'Stop talking'
      mic.setAttribute('aria-label', 'Stop talking')
      say.placeholder = 'I’m listening'
    },
    // The words show up while they are still being said.
    words: (text) => { if (phase !== 'hold' && !['thinking', 'looking', 'acting'].includes(phase)) { clearTimeout(settle); show(text); ear.words(text) } else ear.changed(text) },
    said: (text, before) => {
      ear.done(text)
      const answer = phase === 'hold' && before === phase ? spokenAnswer(text) : undefined
      if (answer !== undefined) void bridge.call('diaLightApprove', answer)
    },
    work: (text) => {
      // Yes and no only count when the user's own words were heard, above.
      if (spokenAnswer(text) !== undefined && phase !== 'ask' && !/^(stop|cancel)/i.test(text)) return
      void bridge.call('diaLightAsk', text)
    },
    reply: (text) => { if (phase === 'idle') { clearTimeout(settle); show(text); settle = setTimeout(type, Math.min(14000, 3500 + text.length * 45)) } },
    phase: () => phase,
    ended: (reason, lasted) => {
      if (talk !== call) return
      hush()
      // The user never turned the microphone off, so a call that ended by itself comes back. One that cannot start says why.
      if (lasted > 20_000 && phase !== 'resting') {
        say.placeholder = 'Reconnecting'
        setTimeout(() => { if (!talk && phase !== 'resting') chat() }, 800)
        return
      }
      if (phase === 'idle' || tag.classList.contains('typing')) say.placeholder = reason
    }
  }, !voice))
  void call.start()
}
let token = ''
function listen(on: boolean) {
  listening = on
  mic.setAttribute('aria-pressed', String(on))
}
mic.onclick = () => { if (talk) { hush(); say.placeholder = 'Ask Dia to do something' } else chat() }
function dictate() {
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
  byVoice = false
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
  if (kind === 'dia-mark') {
    const mark = data as DiaMark
    if (mark.kind === 'note') pin(mark.id, mark.note, origin)
    if (mark.kind === 'ink') draw(mark.ink, origin)
    if (mark.kind === 'talk') chat()
  }
  if (kind === 'dia-live-ended' && data.id === talk?.id) talk!.fail(data.reason)
  if (kind === 'dia-voice-ready' && data.token === token) { listen(true); say.placeholder = 'Listening' }
  if (kind === 'dia-voice-result' && data.token === token) {
    token = ''
    listen(false)
    say.placeholder = data.error || 'Ask Dia to do something'
    if (data.text) { byVoice = true; show(data.text); void bridge.call('diaLightAsk', data.text) }
  }
})

// Clicks pass through everywhere except on what Dia shows.
let over = false, dragging = false
addEventListener('pointerdown', () => { dragging = true })
addEventListener('pointerup', () => { dragging = false })
addEventListener('mousemove', (e) => {
  const next = dragging || [tag, hold, ...notes.children, ...tasks.children].some((el) => {
    if ((el === tag && tag.classList.contains('off')) || (el === hold && !hold.classList.contains('on'))) return false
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
