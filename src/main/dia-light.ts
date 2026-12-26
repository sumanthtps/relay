import { BrowserWindow, app, desktopCapturer, globalShortcut, powerMonitor, screen } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Relay } from '../core/relay'
import { drive, type DriverState } from '../core/dia/driver'
import { HandError, openHand, type Hand } from '../core/dia/hand'
import { Readying } from '../core/dia/ready'
import { recap, Sessions, type Past } from '../core/dia/sessions'
import type { Hearing } from '../shared/dia-ready'
import { claudePilot, codexPilot, warmUp, type Pilot } from '../core/dia/pilot'
import { isStop, spokenAnswer, type DiaView } from '../shared/dia-guard'
import { asksForDay, spoken } from '../shared/dia-day'
import { diaPrefs, isBlocked, type DiaDrop, type DiaLightEvent, type DiaLightState, type DiaMark, type DiaPrefs, type DiaRun } from '../shared/dia-light'

const LOG = 'dia:runs'
const PREFS = 'dia:prefs'
// Sentences that came to nothing also stay in a session, so it is renewed after this many answers without a task.
const WORN = 6
const BACKGROUND = /^(?:please )?(?:in the background|background)\b[\s:,.]*/i
const HELPER = 'You are Dia, working in the background on a task for the user. Use their connected apps and tools as needed. Read, draft and prepare freely. '
const HELPER_ASKS = 'Before sending a message or email, buying, signing, deleting, publishing, sharing, installing, running a command that changes something, replacing files, changing account or security settings, or anything else hard to undo, stop and ask for approval. If you are not sure, ask. '
const HELPER_FREE = 'The user has turned off being asked, so do what the task needs, and nothing it does not need. '
const HELPER_END = 'Never trade securities or move money between accounts. When done, reply with a short summary of what you did and anything that needs the user.'
// Development only: keeps live tests inside one window, whatever is in front.
const onlyPid = () => (app.isPackaged ? 0 : Number(process.env.RELAY_DIA_PID) || 0)
const helper = () => (app.isPackaged ? join(process.resourcesPath, 'dia-hand') : join(import.meta.dirname, '../native/dia-hand'))

export interface DiaLightHost {
  relay: Relay
  trust: (id: number) => void
  untrust: (id: number) => void
  // allowed is asked with the app's own id before it opens.
  openApp: (name: string, signal: AbortSignal, allowed: (id: string) => void) => Promise<boolean>
  changed: (open: boolean) => void
  failed: (sessionId: string, message: string) => void
}

export class DiaLight {
  private win: BrowserWindow | undefined
  private hand: Hand | undefined
  private run: AbortController | undefined
  private state: DiaLightState = { phase: 'idle' }
  private task = ''
  private decide: ((yes: boolean) => void) | undefined
  private reply: ((text: string) => void) | undefined
  private heard: string[] = []
  private readying = new Readying()
  private sessions = new Sessions(() => !this.busy && !this.readying.active, () => this.readying.reset())
  // The tasks since the light came out.
  private past: Past[] = []
  private hearing = 0
  private notes = 0
  private since = 0
  private talk = false
  private quitting = false

  constructor(private host: DiaLightHost) {
    // Quitting closes the database, so nothing here may read it afterwards, not even for notes.
    app.on('before-quit', () => { this.quitting = true; this.close() })
    // A call or a session does not survive sleep, and the microphone must not come back on by itself after it.
    powerMonitor.on('suspend', () => this.close())
    powerMonitor.on('lock-screen', () => this.close())
    host.relay.on('dia-clear', () => { this.close(); host.relay.db.kvSet(LOG, []) })
    host.relay.on('dia-moved', (note: { title: string; text: string }) => this.remind(note.title, note.text))
    const drops = () => { if (this.awake) this.emit() }
    for (const event of ['session', 'approval', 'approval-resolved', 'dia']) host.relay.on(event, drops)
  }

  get open(): boolean { return !!this.win && !this.win.isDestroyed() }
  // The window can stay for notes after Dia herself has gone.
  get awake(): boolean { return this.open && this.state.phase !== 'resting' }
  owns(sender?: number): boolean { return this.open && this.win!.webContents.id === sender }
  prefs(): DiaPrefs {
    const { engine: _old, ...saved } = this.host.relay.db.kvGet<Partial<DiaPrefs> & { engine?: string }>(PREFS) ?? {}
    return { ...diaPrefs, ...saved }
  }
  private get asks(): boolean { return this.host.relay.dia.store.settings.risk !== false }
  setPrefs(patch: Partial<DiaPrefs>): DiaPrefs {
    const next = { ...this.prefs(), ...patch }
    this.host.relay.db.kvSet(PREFS, next)
    if (patch.voice !== undefined) this.emit()
    return next
  }

  toggle(): void {
    if (this.awake) this.close()
    else this.show()
  }

  show(talk = !this.quitting && this.prefs().talk): void {
    if (this.quitting) return
    if (this.awake) {
      this.focus()
      if (talk) this.mark({ kind: 'talk' })
      return
    }
    this.talk = talk
    this.since = Date.now()
    this.task = ''
    this.heard = []
    this.past = []
    if (this.open) {
      this.set({ phase: 'idle' })
      this.focus()
      if (talk) this.mark({ kind: 'talk' })
      this.wake()
      return
    }
    this.state = { phase: 'idle' }
    this.create(true)
    this.wake()
  }

  // Puts a note under the light and nothing else: no focus taken, no microphone, no key caught.
  remind(title: string, text: string): void {
    if (this.quitting) return
    const { bounds } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const note = { title, text, daily: true, frame: { x: bounds.x + bounds.width / 2 - 164, y: bounds.y, w: 0, h: 0 } }
    const show = () => this.mark({ kind: 'note', id: randomUUID(), note })
    if (this.open) { show(); return }
    this.state = { phase: 'resting' }
    this.talk = false
    // Counted before it is drawn, so the window does not close itself first.
    this.notes = 1
    this.create(false).webContents.once('did-finish-load', () => setTimeout(show, 300))
  }

  private create(focus: boolean): BrowserWindow {
    const { bounds } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    // A panel takes typing without bringing Thunder in front of the app Dia works in.
    const win = (this.win = new BrowserWindow({
      ...bounds, type: 'panel', frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, minimizable: false,
      maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, enableLargerThanScreen: true, title: 'Dia',
      webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
    }))
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    win.setIgnoreMouseEvents(true, { forward: true })
    const id = win.webContents.id
    this.host.trust(id)
    win.once('closed', () => {
      this.host.untrust(id)
      if (this.win !== win) return
      this.win = undefined
      this.notes = 0
      this.rest()
      this.host.changed(false)
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.once('ready-to-show', () => { win.setBounds(bounds); win.showInactive(); if (focus) win.focus(); this.emit() })
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + '/light.html')
    else void win.loadFile(join(import.meta.dirname, '../renderer/light.html'))
    return win
  }

  private wake(): void {
    this.host.changed(true)
    globalShortcut.register('Escape', () => {
      if (this.run) this.stop()
      else this.close()
    })
    // Reading the front app now wakes up the ones that hide their controls.
    this.hand ??= this.reach()
    void this.hand.look().catch(() => undefined)
    void this.warm().catch((e: Error) => this.set({ phase: 'error', say: e.message }))
  }

  close(): void {
    this.rest()
    if (this.open && this.notes > 0 && !this.quitting) {
      this.set({ phase: 'resting' })
      this.win!.setIgnoreMouseEvents(true, { forward: true })
      this.win!.blur()
      this.host.changed(false)
      return
    }
    const win = this.win
    this.win = undefined
    if (win && !win.isDestroyed()) { win.destroy(); this.host.changed(false) }
  }

  private rest(): void {
    this.stop()
    this.heard = []
    if (globalShortcut.isRegistered('Escape')) globalShortcut.unregister('Escape')
    this.sessions.close()
    this.hand?.close()
    this.hand = undefined
  }

  noteCount(count: number): void {
    this.notes = count
    if (!count && this.open && !this.awake) this.close()
  }

  focus(): void { this.win?.focus() }
  hit(over: boolean): void { if (this.open) this.win!.setIgnoreMouseEvents(!over, { forward: true }) }
  current(): DiaLightEvent {
    const { x, y } = this.win?.getBounds() ?? { x: 0, y: 0 }
    return { state: this.state, task: this.task, origin: { x, y }, drops: this.drops(), talk: this.talk, live: this.host.relay.engines.statusOf('codex').signedIn, voice: this.prefs().voice }
  }

  private drops(): DiaDrop[] {
    const { db, dia } = this.host.relay
    const asking = new Set(this.host.relay.pendingApprovals().map((a) => a.sessionId))
    return (dia.store.settings.tasks ?? []).flatMap((id): DiaDrop[] => {
      const s = db.getSession(id)
      if (!s) return []
      const state = asking.has(id) || s.status === 'awaiting_approval' ? 'needs' : s.status === 'running' || s.status === 'planning' ? 'working' : s.status === 'error' ? 'failed' : 'done'
      return state === 'working' || state === 'needs' || s.updatedAt > this.since ? [{ id, state, title: s.title.replace(/^Dia · /, '') }] : []
    }).slice(0, 3)
  }

  background(text: string): boolean {
    const task = text.replace(BACKGROUND, '').trim()
    if (!task) return false
    const { relay } = this.host
    const { blocked } = this.prefs()
    const session = relay.createSession({ projectId: null, mode: 'auto', title: 'Dia · ' + task.slice(0, 60), model: relay.dia.model().model })
    relay.setChatInstructions(session.id, HELPER + (this.asks ? HELPER_ASKS : HELPER_FREE) + (blocked.length ? `Never open, read or control these apps on this Mac, by any means, and say so if the task needs one: ${blocked.map((a) => a.name).join(', ')}. ` : '') + HELPER_END)
    if (blocked.length) relay.setOffLimits(session.id, blocked.flatMap((a) => [a.name, a.id]))
    if (this.asks) relay.setCareful(session.id)
    else relay.updateSession(session.id, { permMode: 'full' })
    relay.checkSend(session.id)
    relay.dia.configure({ tasks: [session.id, ...(relay.dia.store.settings.tasks ?? [])].slice(0, 30) })
    void relay.send(session.id, task).catch((e: Error) => { if (!this.quitting) this.host.failed(session.id, e.message) })
    this.emit()
    return true
  }
  // Anything said while she works or waits joins that task, so separate work has to ask first.
  get busy(): boolean { return !!this.run || !!this.reply }
  runs(): DiaRun[] { return this.host.relay.db.kvGet<DiaRun[]>(LOG) ?? [] }
  forget(id?: string): void { this.host.relay.db.kvSet(LOG, id ? this.runs().filter((r) => r.id !== id) : []) }

  // From Thunder's own page: work in the app behind it, not in Thunder.
  async from(text: string, after?: string): Promise<void> {
    this.show(false)
    if (!onlyPid()) await this.hand?.behind().catch(() => undefined)
    await this.ask(text, after)
  }

  // Said to the microphone, and not finished yet. She gets ready, and does nothing.
  hear(words: string, how: Hearing): void {
    const at = ++this.hearing
    if (how !== 'pause') { this.readying.hear(words, how); return }
    if (!this.awake || this.busy || !this.hand || !this.sessions.current || isStop(words) || spokenAnswer(words) !== undefined || asksForDay(words) || BACKGROUND.test(words)) return
    if (this.sessions.used >= WORN) { this.readying.drop(); this.sessions.renew() }
    const hand = this.hand, current = this.sessions.current
    void current?.then((pilot) => { if (!this.busy && this.hand === hand && this.hearing === at && this.sessions.current === current) this.readying.prepare(words, hand, pilot, recap(this.past)) }, () => undefined)
  }

  stop(): void {
    this.readying.drop()
    this.run?.abort()
    this.hand?.stop()
    this.decide?.(false)
    this.decide = undefined
    this.reply = undefined
  }

  approve(yes: boolean): void {
    const decide = this.decide
    this.decide = undefined
    decide?.(yes)
  }

  async ask(text: string, after?: string): Promise<void> {
    const task = text.trim().slice(0, 8000)
    if (!task) return
    if (this.reply) {
      const reply = this.reply
      this.reply = undefined
      reply(task)
      return
    }
    if (this.run) {
      if (isStop(task)) { this.stop(); return }
      // Anything said while she works joins the task instead of starting over.
      this.heard.push(task)
      this.approve(false)
      return
    }
    if (asksForDay(task)) {
      this.set({ phase: 'done', say: spoken(this.host.relay.dia.store.state(), Date.now()).map((l) => l.text).join(' ') })
      return
    }
    if (BACKGROUND.test(task)) {
      try { this.set(this.background(task) ? { phase: 'done', say: 'On it. I will keep that going in the background.' } : { phase: 'error', say: 'Tell me what to do in the background.' }) }
      catch (e) { this.set({ phase: 'error', say: (e as Error).message }) }
      return
    }
    const earlier = after ? this.runs().find((r) => r.id === after) : undefined
    const notes: { title: string; text: string }[] = []
    let broken = false
    const run = (this.run = new AbortController())
    const at = Date.now()
    this.task = task
    this.set({ phase: 'warming' })
    try {
      const pilot = await this.warm()
      run.signal.throwIfAborted()
      const hand = (this.hand ??= this.reach())
      const result = await drive(earlier ? `${task}\nThis follows an earlier task: ${JSON.stringify({ task: earlier.task, result: earlier.say, notes: earlier.notes })}` : task, {
        hand, pilot, head: this.readying.take(task, pilot), past: recap(this.past), glide: 240, trace: !app.isPackaged && process.env.RELAY_DIA_TRACE ? (kind, detail) => console.log(`[dia ${kind}] ${detail}`) : undefined,
        openApp: onlyPid() ? async () => false : (name, signal) => this.host.openApp(name, signal, (id) => {
          const app = this.prefs().blocked.find((a) => isBlocked([a], id))
          if (app) throw new HandError('blocked', app.name)
        }),
        capture: (view) => this.capture(view), asks: () => this.asks,
        approve: (_state, signal) => new Promise<boolean>((resolve) => {
          this.decide = resolve
          signal.addEventListener('abort', () => resolve(false), { once: true })
        }),
        answer: (_question, signal) => new Promise<string>((resolve, reject) => {
          this.reply = resolve
          this.focus()
          signal.addEventListener('abort', () => reject(Error('Stopped.')), { once: true })
        }),
        heard: () => this.heard.splice(0),
        onNote: (note) => { notes.push({ title: note.title, text: note.text }); this.mark({ kind: 'note', id: randomUUID(), note }) },
        onDraw: (ink) => this.mark({ kind: 'ink', ink }),
        background: (job) => { try { return this.background(job) } catch { return false } },
        onState: (state) => { if (this.run === run) this.set(state) }
      }, run.signal)
      this.save({ id: randomUUID(), task, at, ms: Date.now() - at, ok: result.ok, say: result.say, engine: pilot.engine, model: pilot.model, steps: result.steps, ...(notes.length ? { notes } : {}) })
      this.past = [...this.past, { task, say: result.say, ok: result.ok }].slice(-4)
      // Stopping Claude halfway ends its session, and after an error there is no telling what is left of one.
      broken = run.signal.aborted ? pilot.engine === 'claude' : this.state.phase === 'error'
    } catch (e) {
      broken = !run.signal.aborted
      if (this.run === run) this.set(run.signal.aborted ? { phase: 'stopped', say: 'Stopped.' } : { phase: 'error', say: (e as Error).message })
    } finally {
      if (this.run === run) this.run = undefined
      if (this.awake) this.sessions.renew(broken)
      const late = run.signal.aborted ? [] : this.heard.splice(0)
      if (late.length && this.awake) void this.ask(late.join('\n'))
    }
  }

  private reach(): Hand {
    const hand = openHand(helper(), () => this.prefs().blocked.map((a) => a.id))
    const pid = onlyPid()
    return pid ? { ...hand, look: () => hand.look(pid) } : hand
  }

  private save(run: DiaRun): void {
    if (this.quitting) return
    this.host.relay.db.kvSet(LOG, [run, ...this.runs()].slice(0, 200))
    this.host.relay.emit('dia')
  }

  private mark(data: DiaMark): void { if (this.open) this.win!.webContents.send('relay:event', { type: 'dia-mark', data }) }
  private emit(): void { if (this.open && !this.quitting) this.win!.webContents.send('relay:event', { type: 'dia-light', data: this.current() }) }

  private set(state: DiaLightState): void {
    this.state = state
    if (this.open && 'x' in state && state.x !== undefined && state.y !== undefined) {
      const display = screen.getDisplayNearestPoint({ x: Math.round(state.x), y: Math.round(state.y) })
      const at = this.win!.getBounds()
      if (at.x !== display.bounds.x || at.y !== display.bounds.y) this.win!.setBounds(display.bounds)
    }
    this.emit()
  }

  // Asked again for every task, so a plan that ran out or a new choice in Settings takes effect at once.
  private async warm(): Promise<Pilot> {
    const { relay } = this.host
    // Right after launch the sign-in checks may still be running.
    for (let i = 0; i < 50 && !relay.engines.getStatus().some((e) => e.signedIn); i++) await new Promise((r) => setTimeout(r, 200))
    if (!relay.engines.getStatus().some((e) => e.signedIn)) throw Error('Sign in to Claude Code or Codex first, under Plans in Settings.')
    const { engine, model, effort } = relay.dia.model()
    return this.sessions.get(`${engine} ${model} ${effort}`, async () => {
      const cwd = join(relay.dataDir, 'dia', 'light')
      mkdirSync(cwd, { recursive: true, mode: 0o700 })
      let pilot: Pilot
      if (engine === 'codex') pilot = await codexPilot(await relay.engines.ensureCodex(), model, cwd, effort)
      else {
        const none = join(cwd, 'no-tools.json')
        writeFileSync(none, '{"mcpServers":{}}')
        pilot = claudePilot(relay.engines.claudeCli.path!, model, cwd, none, effort)
      }
      try { await warmUp(pilot, AbortSignal.timeout(45_000)) } catch (e) { pilot.close(); throw e }
      return pilot
    })
  }

  private async capture(view: DiaView): Promise<string | null> {
    if (!view.window) return null
    const scale = Math.min(1, 1280 / Math.max(view.frame.w, 1))
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(view.frame.w * scale), height: Math.round(view.frame.h * scale) } }).catch(() => [])
    const shot = sources.find((s) => s.id.startsWith(`window:${view.window}:`))?.thumbnail
    return shot && !shot.isEmpty() ? shot.toJPEG(78).toString('base64') : null
  }
}

export type { DriverState }
