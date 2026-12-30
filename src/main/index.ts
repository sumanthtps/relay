import { holdsSession, overLine, type FocusOver } from '../shared/focus'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, shell, webContents, nativeTheme, Menu, Notification, safeStorage, screen } from 'electron'
import { basename, join } from 'node:path'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { wireDia } from './dia'
import { keepAwake } from './awake'
import { ownsBar, startMenuBar } from './menubar'
import type { BarPlace } from '../shared/menuBar'
import { createBrowser, type Browser } from './browser'
import { createWebExts } from './webext'
import { Relay } from '../core/relay'
import { finishRestore } from '../core/backup'
import { isExtensionChange } from '../core/extensions'
import { buildApi, type RelayApi } from './api'
import { Terms } from '../core/terms'
import { frontWindow, WINDOW_KEY } from './front-window'
import { registerScheme, handleScheme, setPreviewCache } from './preview'

let browser: Browser | undefined
let win: BrowserWindow | null = null
let relay: Relay | null = null

// Keep the existing Chromium profile and database together on upgrades.
const legacyProfile = join(app.getPath('appData'), 'relay')
if (process.env.RELAY_USER_DATA) app.setPath('userData', process.env.RELAY_USER_DATA)
else if (process.env.RELAY_DATA_DIR) app.setPath('userData', join(process.env.RELAY_DATA_DIR, 'profile'))
else if (existsSync(join(legacyProfile, 'data', 'relay.db'))) app.setPath('userData', legacyProfile)
const dataDir = process.env.RELAY_DATA_DIR || join(app.getPath('userData'), 'data')

function send(type: string, data: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('relay:event', { type, data })
}

const exts = createWebExts({
  dir: join(dataDir, 'browser-extensions'),
  store: app.isPackaged ? undefined : process.env.RELAY_EXTENSION_STORE,
  preload: join(import.meta.dirname, '../preload/webext.cjs'),
  send,
  pickFolder: async () => (await askOpen({ properties: ['openDirectory'] })).filePaths[0] ?? null
})

function stillThere(path: string): void {
  if (!existsSync(path)) throw new Error(`${basename(path)} is no longer there.`)
}

function openThreadWindow(planId: string): void {
  const w = new BrowserWindow({
    width: 760,
    height: 860,
    minWidth: 420,
    minHeight: 420,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0C181C' : '#F5F4EF',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  trusted.add(w.webContents.id)
  const wid = w.webContents.id
  w.on('closed', () => trusted.delete(wid))
  w.once('ready-to-show', () => w.show())
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#thread=${planId}`)
  else void w.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: `thread=${planId}` })
}

// Every way in goes through here, because the main window may be hidden, closed or still loading.
function showMain(): BrowserWindow {
  if (!win || win.isDestroyed()) createWindow()
  const w = win!
  if (w.isMinimized()) w.restore()
  w.show()
  app.focus({ steal: true })
  w.focus()
  return w
}

function tell(w: BrowserWindow, type: string, data: unknown): void {
  const go = () => { if (!w.isDestroyed()) w.webContents.send('relay:event', { type, data }) }
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', () => setTimeout(go, 600))
  else go()
}

const tellMain = (type: string, data: unknown): void => tell(showMain(), type, data)

function openThreadLink(url: string): void {
  if (!relay) return
  const m = /^(?:thunder|relay):\/\/(chat|thread)\/([\w-]+)/.exec(url)
  if (!m) return tellMain('error', { message: 'Thunder cannot open that link.' })
  if (m[1] === 'chat') return tellMain('open-session', m[2])
  const plan = relay.db.getPlan(m[2]!)
  if (plan) tellMain('open-thread', { planId: plan.id, sessionId: plan.sessionId })
  else tellMain('error', { message: 'That thread was deleted.' })
}

const trusted = new Set<number>()
let pendingLink: string | null = null
app.on('open-url', (e, url) => {
  e.preventDefault()
  if (relay) openThreadLink(url)
  else pendingLink = url
})

// Open With, and files dropped on the Dock icon. They go to a new chat, and wait there.
let pendingFiles: string[] = []
let askTimer: NodeJS.Timeout | undefined
app.on('open-file', (e, path) => {
  e.preventDefault()
  pendingFiles.push(path)
  if (relay) askAboutFiles()
})
function askAboutFiles(): void {
  clearTimeout(askTimer)
  askTimer = setTimeout(() => {
    const paths = pendingFiles
    pendingFiles = []
    if (paths.length) tellMain('ask-files', paths)
  }, 150)
}

function openPlace(place: BarPlace): void {
  if (place.to === 'chat') place.planId ? tellMain('open-thread', { sessionId: place.sessionId, planId: place.planId }) : tellMain('open-session', place.sessionId)
  else if (place.to === 'review') tellMain('open-review', place.id)
  else if (place.to === 'app') showMain()
  else tellMain('menu', place.to)
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0C181C' : '#F5F4EF',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true
    }
  })
  trusted.add(win.webContents.id)
  const mainWindow = win
  const wid = win.webContents.id
  pages.add(mainWindow)
  mainWindow.on('closed', () => { trusted.delete(wid); pages.delete(mainWindow); if (win === mainWindow) win = null })
  const syncTitleBar = () => mainWindow.webContents.send('relay:event', { type: 'fullscreen', data: mainWindow.isFullScreen() })
  mainWindow.on('enter-full-screen', syncTitleBar)
  mainWindow.on('leave-full-screen', syncTitleBar)
  mainWindow.webContents.on('did-finish-load', syncTitleBar)
  browser = createBrowser(win, { send, exts, folder: (sid) => { try { return relay?.outputFolder(sid).path ?? null } catch { return null } } })
  relay?.setWebHost(browser.host)
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault()
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
  })
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

// The windows with the whole app in them, which is where the menu acts.
const pages = new Set<BrowserWindow>()

function fromMenu(id: string): void {
  const front = BrowserWindow.getFocusedWindow()
  if (front && pages.has(front)) return tell(front, 'menu', id)
  // With no window left there is nothing to show or hide, so opening one is the answer.
  if (!win && id.startsWith('toggle-')) { showMain(); return }
  tellMain('menu', id)
}

function dialogParent(): BrowserWindow[] {
  const front = BrowserWindow.getFocusedWindow()
  const w = front && !ownsBar(front) ? front : win
  return w ? [w] : []
}
const askOpen = (o: Electron.OpenDialogOptions) => dialog.showOpenDialog(...dialogParent() as [BrowserWindow], o)

let menuState = { session: false, thread: false, canBack: false, canForward: false, closed: false, project: false }

function buildMenu(): void {
  const m = (id: string) => () => fromMenu(id)
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Thunder',
      submenu: [
        { role: 'about', label: 'About Thunder' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: m('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide Thunder' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Thunder' }
      ]
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Session', accelerator: 'CmdOrCtrl+N', click: m('new-chat') },
        { label: 'New Window', accelerator: 'Alt+CmdOrCtrl+N', click: () => newMainWindow() },
        { label: 'New Side Chat', enabled: menuState.session, click: m('side-chat') },
        { label: 'New Project…', click: m('open-project') },
        { label: 'New Thread', enabled: menuState.project, click: m('new-thread') },
        { type: 'separator' },
        { label: 'Open File…', accelerator: 'CmdOrCtrl+O', click: async () => {
          const r = await askOpen({ properties: ['openFile'] })
          if (r.canceled || !r.filePaths[0]) return
          const front = BrowserWindow.getFocusedWindow()
          tell(front && pages.has(front) ? front : showMain(), 'open-file', r.filePaths[0])
        } },
        { label: 'Open Folder…', accelerator: 'Shift+CmdOrCtrl+O', click: m('open-project') },
        { label: 'Reopen Closed Session', accelerator: 'Shift+CmdOrCtrl+T', enabled: menuState.closed, click: m('reopen') },
        { type: 'separator' },
        { role: 'close' },
        { label: 'Close All', accelerator: 'Alt+CmdOrCtrl+W', click: () => { for (const w of BrowserWindow.getAllWindows()) if (w !== win) w.close(); send('menu', 'close-all') } }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', click: m('toggle-sidebar') },
        { label: 'Toggle Right Panel', accelerator: 'CmdOrCtrl+\\', click: m('toggle-pane') },
        { label: 'Toggle Terminal', accelerator: 'Ctrl+`', click: m('toggle-terminal') },
        { label: 'Search', accelerator: 'CmdOrCtrl+K', click: m('search') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Back', accelerator: 'CmdOrCtrl+[', enabled: menuState.canBack, click: m('back') },
        { label: 'Forward', accelerator: 'CmdOrCtrl+]', enabled: menuState.canForward, click: m('forward') },
        { type: 'separator' },
        { label: 'Previous Thread', accelerator: 'Alt+CmdOrCtrl+Up', enabled: menuState.thread, click: m('prev-thread') },
        { label: 'Next Thread', accelerator: 'Alt+CmdOrCtrl+Down', enabled: menuState.thread, click: m('next-thread') },
        { label: 'Resolve Thread', accelerator: 'Alt+CmdOrCtrl+Enter', enabled: menuState.thread, click: m('resolve-thread') }
      ]
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Keyboard Shortcuts', click: m('shortcuts') },
        { label: 'Thunder on GitHub', click: () => void shell.openExternal('https://github.com/sumanthtps/relay') }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function newMainWindow(sessionId?: string): void {
  const w = new BrowserWindow({
    width: 1200, height: 820, minWidth: 960, minHeight: 620, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0C181C' : '#F5F4EF',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 },
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, plugins: true }
  })
  trusted.add(w.webContents.id)
  const wid = w.webContents.id
  pages.add(w)
  w.on('closed', () => { trusted.delete(wid); pages.delete(w) })
  w.once('ready-to-show', () => w.show())
  const hash = sessionId ? `chat=${encodeURIComponent(sessionId)}` : 'window'
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' } })
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
  else void w.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash })
}

app.setName('Thunder')
app.setAboutPanelOptions({ applicationName: 'Thunder', applicationVersion: app.getVersion(), copyright: 'Claude Code and Codex in one app' })
registerScheme()

if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(async () => {
  app.on('second-instance', () => {
    if (relay) showMain()
  })
  buildMenu()
  if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(join(import.meta.dirname, '../../build/icon.png'))
  setPreviewCache(join(app.getPath('temp'), 'relay-previews'))
  handleScheme()
  try {
    const pastes = join(app.getPath('userData'), 'pastes')
    finishRestore(dataDir, pastes)
    relay = new Relay(dataDir)
    relay.version = app.getVersion()
    relay.pastes = pastes
  } catch (e) {
    const { response } = await dialog.showMessageBox({ type: 'error', message: 'Thunder could not open its data', detail: `${(e as Error).message}\n\n${dataDir}`, buttons: ['Try again', 'Show the folder', 'Quit'], defaultId: 0, cancelId: 2 })
    if (response === 0) app.relaunch()
    if (response === 1) shell.showItemInFolder(dataDir)
    return app.exit(response === 0 ? 0 : 1)
  }
  // Keys for web APIs are locked with one macOS keeps in the keychain for Thunder.
  relay.apis.vault = {
    lock: async (text) => (await safeStorage.encryptStringAsync(text)).toString('base64'),
    open: async (locked) => (await safeStorage.decryptStringAsync(Buffer.from(locked, 'base64'))).result
  }
  setTimeout(() => void relay?.connectorStatus(null).catch(() => {}), 4000)
  relay.remote.on('state', (st: unknown) => send('remote', st))
  const notify = (title: string, body: string, sessionId: string) => {
    if (!Notification.isSupported() || (win && win.isFocused()) || holdsSession(relay!.focusTime.get(), relay!.db.getSession(sessionId))) return
    const n = new Notification({ title, body, silent: false })
    n.on('click', () => tellMain('open-session', sessionId))
    n.show()
  }
  const lastPlan = new Map<string, string>()
  relay.on('plan', (p: any) => {
    const prev = lastPlan.get(p.id)
    lastPlan.set(p.id, p.status)
    if (prev === p.status) return
    if (p.status === 'paused' && relay!.getSettings().notifyApproval) notify('Wave ready for review', p.title, p.sessionId)
    if (!relay!.getSettings().notifyDone) return
    if (p.status !== 'done' && p.status !== 'failed') return
    // Work that waits for a limit, or goes another round, has not finished.
    setTimeout(() => {
      const goal = relay!.goals()[p.id]
      if (relay!.waits()[p.id] || goal && goal.state !== 'paused') return
      notify(p.asks?.length ? `${p.title} needs you` : p.status === 'done' ? 'Task finished' : 'Task finished with problems', p.asks?.[0] ?? p.title, p.sessionId)
    }, 1000)
  })
  const lastGoal = new Map<string, string>()
  relay.on('goal', ({ key, goal }: any) => {
    const prev = lastGoal.get(key)
    lastGoal.set(key, goal?.state)
    if (!prev || prev === goal?.state || !relay!.getSettings().notifyDone) return
    const sessionId = relay!.db.getPlan(key)?.sessionId ?? key
    if (goal?.state === 'done') notify('Finish line reached', goal.text, sessionId)
    if (goal?.state === 'paused' && goal.why) notify('Paused before the finish line', goal.why, sessionId)
  })
  relay.on('approval', (r: any) => {
    if (relay!.getSettings().notifyApproval) notify('Thunder needs your approval', r.summary, r.sessionId)
  })
  relay.on('reminder', (r: any) => {
    if (Notification.isSupported()) {
      const n = new Notification({ title: 'Thread reminder', body: r.title })
      n.on('click', () => tellMain('open-thread', { planId: r.planId, sessionId: r.sessionId }))
      n.show()
    }
    send('open-thread', { planId: r.planId, sessionId: r.sessionId, reminder: true })
  })
  relay.on('focus-over', (o: FocusOver) => {
    if (o.byHand || !Notification.isSupported() || (win && win.isFocused())) return
    const n = new Notification({ title: 'Focus time is over', body: overLine(o) })
    n.on('click', () => o.waiting ? tellMain('show-needs', null) : showMain())
    n.show()
  })
  relay.focusTime.watch()
  relay.restoreReminders()
  const letSleep = keepAwake(relay)
  app.on('before-quit', letSleep)
  {
    const { watch, existsSync: ex } = await import('node:fs')
    const home = app.getPath('home')
    let t: ReturnType<typeof setTimeout> | null = null
    let last = 0
    const bump = (_e: string, file: string | null) => {
      if (!isExtensionChange(file)) return
      if (t) clearTimeout(t)
      t = setTimeout(() => { last = Date.now(); relay?.refreshExtensions() }, Math.max(3000, last + 30_000 - Date.now()))
    }
    for (const d of ['.claude/skills', '.claude/commands', '.claude/plugins', '.claude/agents', '.codex/skills', '.codex/prompts', '.codex/plugins']) {
      const p = join(home, d)
      if (ex(p)) try { watch(p, { recursive: true }, bump) } catch { }
    }
    setTimeout(() => void relay?.extensions(home).catch(() => {}), 6000)
  }
  // macOS registers both current and legacy thread links from the app bundle.
  if (pendingFiles.length) setTimeout(askAboutFiles, 1500)
  if (pendingLink) { const l = pendingLink; pendingLink = null; setTimeout(() => openThreadLink(l), 1500) }
  for (const ev of ['dia', 'code-review', 'tickets', 'shown', 'extensions', 'project-meta', 'reach', 'plan-deleted', 'brief', 'event', 'message', 'session', 'plan', 'approval', 'approval-resolved', 'queue', 'messages', 'handover', 'web-sites', 'chores', 'tidy', 'repeat', 'learned', 'behind', 'wait', 'goal', 'rewound', 'status', 'settings', 'auto-approve', 'schedules', 'later', 'event-rules', 'app-rules', 'catalog', 'context-changed', 'memories', 'profile', 'focus', 'focus-over', 'trial', 'backup', 'new-version']) {
    relay.on(ev, (data: unknown) => send(ev, data))
  }
  relay.setWebHost(browser?.host ?? null)
  relay.trash = (path) => shell.trashItem(path)
  const sendWindow = async () => {
    const shot = await frontWindow()
    tellMain('front-window', shot)
  }
  const windowKey = (on: boolean) => {
    if (process.platform !== 'darwin') return
    if (globalShortcut.isRegistered(WINDOW_KEY)) globalShortcut.unregister(WINDOW_KEY)
    if (on) globalShortcut.register(WINDOW_KEY, () => void sendWindow())
  }
  windowKey(relay.getSettings().windowKey)
  const terms = new Terms(app.isPackaged ? join(process.resourcesPath, 'term') : join(import.meta.dirname, '../native/term'), send)
  app.on('will-quit', () => terms.closeAll())
  const api: RelayApi = buildApi(relay, {
    terms,
    frontWindow,
    windowKey,
    browser: async (action) => browser?.act(action),
    webExts: (action) => exts.act(action),
    pickFolder: async () => {
      const r = await askOpen({ properties: ['openDirectory', 'createDirectory'] })
      return r.canceled ? null : r.filePaths[0]
    },
    saveFile: async (name: string) => {
      const r = await dialog.showSaveDialog(...dialogParent() as [BrowserWindow], { defaultPath: join(app.getPath('downloads'), name) })
      return r.canceled || !r.filePath ? null : r.filePath
    },
    pickContext: async () => {
      const r = await askOpen({ properties: ['openFile', 'openDirectory', 'multiSelections'] })
      return r.canceled ? [] : r.filePaths
    },
    pickFiles: async () => {
      const r = await askOpen({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] })
      return r.canceled ? [] : r.filePaths
    },
    pickAnyFiles: async () => {
      const r = await askOpen({ properties: ['openFile', 'multiSelections'] })
      return r.canceled ? [] : r.filePaths
    },
    openExternal: (url: string) => {
      if (/^https:\/\//.test(url)) void shell.openExternal(url)
    },
    reveal: (path: string) => { stillThere(path); shell.showItemInFolder(path) },
    openPathDefault: async (path: string) => {
      stillThere(path)
      const why = await shell.openPath(path)
      if (why) throw new Error(why)
    },
    openTerminal: (dir: string) => { execFile('/usr/bin/open', ['-a', 'Terminal', dir]) },
    trust: (id) => trusted.add(id),
    untrust: (id) => trusted.delete(id),
    openThreadWindow: (planId: string) => openThreadWindow(planId),
    openChatWindow: (sessionId: string) => {
      if (!relay!.db.getSession(sessionId)) throw new Error('Chat not found')
      newMainWindow(sessionId)
    },
    openPlace,
    restart: () => { app.relaunch(); app.quit() },
    openProviderSettings: () => tellMain('menu', 'provider-settings'),
    setMenuState: (st) => { const next = { ...menuState, ...st }; if (JSON.stringify(next) !== JSON.stringify(menuState)) { menuState = next; buildMenu() } },
    emit: send,
    emitTo: (sender, type, data) => {
      const target = webContents.fromId(sender)
      if (target && !target.isDestroyed()) target.send('relay:event', { type, data })
    }
  })
  // Covers on the Shelf can be dragged into Finder, a mail or any other app.
  ipcMain.on('relay:drag', async (e, asked: unknown) => {
    if (!trusted.has(e.sender.id) || e.senderFrame !== e.sender.mainFrame || !Array.isArray(asked)) return
    const files = asked.filter((p): p is string => typeof p === 'string' && p.startsWith('/') && existsSync(p)).slice(0, 200)
    if (!files.length) return
    const icon = await app.getFileIcon(files[0]!, { size: 'normal' })
    if (!e.sender.isDestroyed()) e.sender.startDrag({ file: files[0]!, files, icon })
  })
  for (const [name, fn] of Object.entries(api)) {
    ipcMain.handle(`relay:${name}`, async (_e, ...args: unknown[]) => {
      if (!trusted.has(_e.sender.id) || _e.senderFrame !== _e.sender.mainFrame) return { ok: false, error: 'Unknown sender' }
      try {
        if (name === 'diaListen') args = [args[0], args[1], args[2], _e.sender.id]
        if (name === 'diaStopVoice') args = [args[0], args[1], _e.sender.id]
        if (name === 'diaLiveStart') args = [args[0], args[1], _e.sender.id]
        if (name === 'diaLiveSay') args = [args[0], args[1], _e.sender.id]
        if (name === 'menuBarSize') args = [args[0], args[1], _e.sender.id]
        if (name === 'diaLiveEnd') args = [args[0], _e.sender.id]
        const localArgumentCount: Record<string, number> = { localModelPull: 2, localModelStop: 1 }
        if (Object.hasOwn(localArgumentCount, name)) {
          const count = localArgumentCount[name]
          args = [...Array.from({ length: count }, (_, index) => args[index]), _e.sender.id]
        }
        return { ok: true, value: await (fn as (...a: unknown[]) => unknown)(...args) }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
      }
    })
  }
  relay.on('error-message', (e: Error) => send('error', { message: e.message }))
  relay.on('dia-open-chat', (id: string) => openThreadLink('thunder://chat/' + id))
  relay.on('notify', (n: { title: string; body: string; sessionId?: string; asked?: boolean }) => {
    // A reminder the person set for this time comes through.
    if (!n.asked && relay!.focusTime.get()) return relay!.focusTime.miss(n.title)
    if (!Notification.isSupported()) return
    const note = new Notification({ title: n.title, body: n.body })
    note.on('click', () => n.sessionId ? tellMain('open-session', n.sessionId) : tellMain('open-review', null))
    note.show()
  })
  if (process.env.RELAY_RELEASES_URL || app.isPackaged && !process.env.RELAY_DATA_DIR) {
    const look = () => void relay?.lookForVersion().catch(() => undefined)
    setTimeout(look, process.env.RELAY_RELEASES_URL ? 500 : 30_000)
    setInterval(look, 12 * 60 * 60 * 1000).unref()
  }
  if (process.env.RELAY_EXTENSION_STORE && !app.isPackaged) setTimeout(() => void exts.renew(true), 2500)
  if (!process.env.RELAY_DATA_DIR) {
    setTimeout(() => void exts.renew().catch(() => {}), 60_000).unref()
    setInterval(() => void exts.renew().catch(() => {}), 3 * 60 * 60 * 1000).unref()
    setInterval(() => void relay?.codeReviewer.autoTick(), 20 * 60 * 1000).unref()
    setInterval(() => relay?.codeReviewer.remindLater(), 60 * 1000).unref()
    setInterval(() => void relay?.prCare.tick(), 5 * 60 * 1000).unref()
    setInterval(() => void relay?.githubEvents.tick(), 5 * 60 * 1000).unref()
    setInterval(() => void relay?.appRules.tick(), 5 * 60 * 1000).unref()
    setInterval(() => void relay?.slack.tick(), 2 * 60 * 1000).unref()
  }
  if (!win) createWindow()
  await relay.init().catch((e) => { if (win) tell(win, 'fatal', (e as Error).message ?? String(e)) })
  relay.tickets.resume()
  wireDia(relay, (job, id) => {
    if (job === 'desktop') return relay!.emit('dia-light')
    tellMain('open-dia', { job, id })
  })
  startMenuBar(relay, { trust: (id) => trusted.add(id), untrust: (id) => trusted.delete(id), open: openPlace })
  send('ready', true)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().every(ownsBar)) createWindow()
  })
})

let quitting = false
app.on('before-quit', (e) => {
  if (quitting || !relay) return
  e.preventDefault()
  quitting = true
  void relay.shutdown().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
