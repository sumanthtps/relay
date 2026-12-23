import { BrowserWindow, app, desktopCapturer, globalShortcut, powerMonitor, screen } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Relay } from '../core/relay'
import { drive, type DriverState } from '../core/dia/driver'
import { openHand, type Hand } from '../core/dia/hand'
import { claudePilot, codexPilot, warmUp, type Pilot } from '../core/dia/pilot'
import type { DiaView } from '../shared/dia-guard'
import type { DiaLightEvent, DiaLightState, DiaRun } from '../shared/dia-light'
import type { EngineId } from '../shared/types'

const LOG = 'dia:runs'
// Development only: keeps live tests inside one window, whatever is in front.
const onlyPid = () => (app.isPackaged ? 0 : Number(process.env.RELAY_DIA_PID) || 0)
const helper = () => (app.isPackaged ? join(process.resourcesPath, 'dia-hand') : join(import.meta.dirname, '../native/dia-hand'))

export interface DiaLightHost {
  relay: Relay
  trust: (id: number) => void
  untrust: (id: number) => void
  openApp: (name: string, signal: AbortSignal) => Promise<boolean>
}

export class DiaLight {
  private win: BrowserWindow | undefined
  private hand: Hand | undefined
  private pilot: Promise<Pilot> | undefined
  private run: AbortController | undefined
  private state: DiaLightState = { phase: 'idle' }
  private task = ''
  private decide: ((yes: boolean) => void) | undefined
  private reply: ((text: string) => void) | undefined

  constructor(private host: DiaLightHost) {
    app.on('before-quit', () => this.close())
    powerMonitor.on('suspend', () => this.stop())
    powerMonitor.on('lock-screen', () => this.close())
    host.relay.on('dia-clear', () => host.relay.db.kvSet(LOG, []))
  }

  get open(): boolean { return !!this.win && !this.win.isDestroyed() }

  toggle(): void {
    if (this.open) this.close()
    else this.show()
  }

  show(): void {
    if (this.open) { this.focus(); return }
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
      this.stop()
      globalShortcut.unregister('Escape')
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.once('ready-to-show', () => { win.setBounds(bounds); win.showInactive(); win.focus(); this.emit() })
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + '/light.html')
    else void win.loadFile(join(import.meta.dirname, '../renderer/light.html'))
    globalShortcut.register('Escape', () => {
      if (this.run) this.stop()
      else this.close()
    })
    this.state = { phase: 'idle' }
    this.task = ''
    // Reading the front app now wakes up the ones that hide their controls.
    this.hand ??= this.reach()
    void this.hand.look().catch(() => undefined)
    void this.warm().catch((e: Error) => this.set({ phase: 'error', say: e.message }))
  }

  close(): void {
    this.stop()
    const win = this.win
    this.win = undefined
    if (globalShortcut.isRegistered('Escape')) globalShortcut.unregister('Escape')
    if (win && !win.isDestroyed()) win.destroy()
    void this.pilot?.then((p) => p.close(), () => undefined)
    this.pilot = undefined
    this.hand?.close()
    this.hand = undefined
  }

  focus(): void { this.win?.focus() }
  hit(over: boolean): void { if (this.open) this.win!.setIgnoreMouseEvents(!over, { forward: true }) }
  current(): DiaLightEvent {
    const { x, y } = this.win?.getBounds() ?? { x: 0, y: 0 }
    return { state: this.state, task: this.task, origin: { x, y } }
  }
  runs(): DiaRun[] { return this.host.relay.db.kvGet<DiaRun[]>(LOG) ?? [] }

  stop(): void {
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

  async ask(text: string): Promise<void> {
    const task = text.trim().slice(0, 8000)
    if (!task) return
    if (this.reply) {
      const reply = this.reply
      this.reply = undefined
      reply(task)
      return
    }
    if (this.run) this.stop()
    const run = (this.run = new AbortController())
    const at = Date.now()
    this.task = task
    this.set({ phase: 'warming' })
    try {
      const pilot = await this.warm()
      run.signal.throwIfAborted()
      const hand = (this.hand ??= this.reach())
      const result = await drive(task, {
        hand, pilot, glide: 240, trace: !app.isPackaged && process.env.RELAY_DIA_TRACE ? (kind, detail) => console.log(`[dia ${kind}] ${detail}`) : undefined,
        openApp: onlyPid() ? async () => false : this.host.openApp,
        capture: (view) => this.capture(view),
        approve: (_state, signal) => new Promise<boolean>((resolve) => {
          this.decide = resolve
          signal.addEventListener('abort', () => resolve(false), { once: true })
        }),
        answer: (_question, signal) => new Promise<string>((resolve, reject) => {
          this.reply = resolve
          this.focus()
          signal.addEventListener('abort', () => reject(Error('Stopped.')), { once: true })
        }),
        onState: (state) => { if (this.run === run) this.set(state) }
      }, run.signal)
      this.save({ id: randomUUID(), task, at, ms: Date.now() - at, ok: result.ok, say: result.say, engine: pilot.engine, steps: result.steps })
      if (pilot.engine === 'claude' && run.signal.aborted) this.pilot = undefined
    } catch (e) {
      if (this.run === run) this.set(run.signal.aborted ? { phase: 'stopped', say: 'Stopped.' } : { phase: 'error', say: (e as Error).message })
    } finally {
      if (this.run === run) this.run = undefined
    }
  }

  private reach(): Hand {
    const hand = openHand(helper())
    const pid = onlyPid()
    return pid ? { ...hand, look: () => hand.look(pid) } : hand
  }

  private save(run: DiaRun): void {
    this.host.relay.db.kvSet(LOG, [run, ...this.runs()].slice(0, 200))
  }

  private emit(): void { if (this.open) this.win!.webContents.send('relay:event', { type: 'dia-light', data: this.current() }) }

  private set(state: DiaLightState): void {
    this.state = state
    if (this.open && 'x' in state && state.x !== undefined && state.y !== undefined) {
      const display = screen.getDisplayNearestPoint({ x: Math.round(state.x), y: Math.round(state.y) })
      const at = this.win!.getBounds()
      if (at.x !== display.bounds.x || at.y !== display.bounds.y) this.win!.setBounds(display.bounds)
    }
    this.emit()
  }

  private choose(): { engine: EngineId; model: string } {
    const { engines } = this.host.relay
    const used = (e: EngineId) => Math.max(0, ...engines.statusOf(e).windows.map((w) => w.usedPercent))
    const ready = (['codex', 'claude'] as EngineId[]).filter((e) => engines.statusOf(e).signedIn && engines.statusOf(e).state !== 'exhausted')
    if (!ready.length) throw Error('Sign in to Claude Code or Codex in Account settings first.')
    const engine = ready.length > 1 && used('codex') > 85 && used('claude') < used('codex') ? 'claude' : ready[0]
    return { engine, model: engine === 'codex' ? 'gpt-6-luna' : 'haiku' }
  }

  private warm(): Promise<Pilot> {
    if (this.pilot) return this.pilot
    const start = async () => {
      // Right after launch the sign-in checks may still be running.
      const signedIn = () => (['codex', 'claude'] as EngineId[]).some((e) => this.host.relay.engines.statusOf(e).signedIn)
      for (let i = 0; i < 50 && !signedIn(); i++) await new Promise((r) => setTimeout(r, 200))
      const { engine, model } = this.choose()
      const cwd = join(this.host.relay.dataDir, 'dia', 'light')
      mkdirSync(cwd, { recursive: true, mode: 0o700 })
      let pilot: Pilot
      if (engine === 'codex') pilot = await codexPilot(await this.host.relay.engines.ensureCodex(), model, cwd)
      else {
        const none = join(cwd, 'no-tools.json')
        writeFileSync(none, '{"mcpServers":{}}')
        pilot = claudePilot(this.host.relay.engines.claudeCli.path!, model, cwd, none)
      }
      await warmUp(pilot, AbortSignal.timeout(45_000))
      return pilot
    }
    const next = start()
    this.pilot = next
    next.catch(() => { if (this.pilot === next) this.pilot = undefined })
    return next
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
