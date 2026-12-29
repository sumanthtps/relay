import { app, BrowserWindow, Menu, nativeImage, screen, Tray } from 'electron'
import { join } from 'node:path'
import type { Relay } from '../core/relay'
import { holdsSession } from '../shared/focus'
import { barTip, barTitle, boltPixels, lowest, type BarDia, type BarPlace } from '../shared/menuBar'

interface Host { trust: (id: number) => void; untrust: (id: number) => void; open: (place: BarPlace) => void }

// Thunder has one icon in the menu bar. Dia borrows it while she listens.
let tray: Tray | undefined, win: BrowserWindow | undefined
let relay: Relay | undefined, host: Host
let dia: (BarDia & { click: () => void }) | null = null
let drawn = '', hiddenAt = 0
let idle: NodeJS.Timeout | undefined

export function diaInBar(next: (BarDia & { click: () => void }) | null): void {
  dia = next
  draw()
  if (win && !win.isDestroyed()) win.webContents.send('relay:event', { type: 'menu-bar', data: barState() })
}
export const barState = (): { dia: BarDia | null } => ({ dia: dia && { mark: dia.mark, text: dia.text, stop: dia.stop } })
export const stopDiaInBar = (): void => dia?.click()
export const ownsBar = (w: BrowserWindow): boolean => w === win

function icon(left: number | null) {
  const image = nativeImage.createFromBitmap(boltPixels(16, left), { width: 16, height: 16 })
  image.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: nativeImage.createFromBitmap(boltPixels(32, left), { width: 32, height: 32 }).toPNG() })
  image.setTemplateImage(true)
  return image
}

function draw(): void {
  if (!relay) return
  const show = relay.getSettings().menuBar
  // Listening always shows, even with the icon turned off.
  if (show === 'off' && !dia) { tray?.destroy(); tray = undefined; drawn = ''; hideBar(); return }
  const engines = relay.engines.getStatus(), left = lowest(engines), focus = relay.focusTime.get(), asks = relay.pendingApprovals().filter((a) => !holdsSession(focus, relay!.db.getSession(a.sessionId))).length
  const title = barTitle(dia, asks, left, show === 'number'), tip = barTip(engines, asks, dia), key = JSON.stringify([title, tip, left])
  if (tray && key === drawn) return
  drawn = key
  if (!tray) {
    // Tests put a stand-in here, so they add nothing to the menu bar of the Mac they run on.
    tray = new ((globalThis as { TestTray?: typeof Tray }).TestTray ?? Tray)(icon(left))
    tray.on('click', toggle)
    tray.on('right-click', () => tray?.popUpContextMenu(menu()))
  } else tray.setImage(icon(left))
  tray.setTitle(title ? ` ${title}` : '', { fontType: 'monospacedDigit' })
  tray.setToolTip(tip)
}

const menu = () => Menu.buildFromTemplate([
  ...(dia ? [{ label: dia.stop, click: stopDiaInBar }, { type: 'separator' as const }] : []),
  { label: 'Open Thunder', click: () => host.open({ to: 'app' }) },
  { label: 'New Chat', click: () => host.open({ to: 'new-chat' }) },
  { label: 'Settings…', click: () => host.open({ to: 'settings' }) },
  { type: 'separator' },
  { label: 'Quit Thunder', click: () => app.quit() }
])

function toggle(): void {
  // Pressing the icon while the panel is open takes its focus first, which already closed it.
  if (win?.isVisible()) return hideBar()
  if (Date.now() - hiddenAt < 250) return
  clearTimeout(idle)
  if (win && !win.isDestroyed()) { place(); win.show(); win.focus(); return }
  // A panel takes typing without bringing Thunder in front of the app you are in.
  const w = (win = new BrowserWindow({
    width: 372, height: 420, type: 'panel', frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, show: false, title: 'Thunder in the menu bar',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  }))
  w.setAlwaysOnTop(true, 'pop-up-menu')
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  const id = w.webContents.id
  host.trust(id)
  w.on('closed', () => { host.untrust(id); if (win === w) win = undefined })
  w.on('blur', () => { if (!w.webContents.isDevToolsOpened()) hideBar() })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#menubar`)
  else void w.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: 'menubar' })
}

export function hideBar(): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  win.hide()
  hiddenAt = Date.now()
  // Kept a while so it opens at once, and so a half-written answer is still there.
  clearTimeout(idle)
  idle = setTimeout(() => { if (win?.isVisible() || relay?.pendingApprovals().length) return; win?.close() }, 10 * 60_000)
  idle.unref()
}

// The panel says how big its contents are. The first time, that is also when it is ready to be seen.
let ready: number | undefined
export function sizeBar(sender: number, width: number, height: number): void {
  if (!win || win.isDestroyed() || win.webContents.id !== sender) return
  size = { width, height }
  place()
  if (ready === sender) return
  ready = sender
  win.show()
  win.focus()
}
let size = { width: 372, height: 420 }
function place(): void {
  if (!win || !tray) return
  const at = tray.getBounds(), { workArea } = screen.getDisplayMatching(at)
  const width = Math.min(Math.ceil(size.width), workArea.width), height = Math.min(Math.ceil(size.height), workArea.height - 12, 760)
  const x = Math.max(workArea.x + 4, Math.min(Math.round(at.x + at.width / 2 - width / 2), workArea.x + workArea.width - width - 4))
  win.setBounds({ x, y: Math.max(at.y + at.height, workArea.y) + 2, width, height })
}

export function startMenuBar(r: Relay, h: Host): void {
  if (process.platform !== 'darwin') return
  relay = r
  host = h
  for (const event of ['approval', 'approval-resolved', 'status', 'settings', 'session', 'focus']) r.on(event, draw)
  // A limit can reset with nobody using it.
  const timer = setInterval(draw, 60_000)
  app.on('before-quit', () => { clearInterval(timer); clearTimeout(idle); relay = undefined; tray?.destroy(); tray = undefined })
  draw()
}
