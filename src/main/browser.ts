import { Menu, WebContentsView, type BrowserWindow } from 'electron'
import type { BrowserAction } from '../shared/types'

export function webAddress(input: string): string {
  let raw = input.trim()
  if (!raw) throw new Error('Enter a web address.')
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(raw)) raw = 'http://' + raw
  else if (!/^[a-z][a-z\d+.-]*:/i.test(raw)) raw = 'https://' + raw
  const url = new URL(raw)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS address without embedded credentials.')
  return url.href
}

export function createBrowser(win: BrowserWindow, send: (type: string, data: unknown) => void) {
  let view: WebContentsView | undefined
  let error = ''
  let failedUrl = ''
  function notify() {
    if (!view || view.webContents.isDestroyed()) return
    const wc = view.webContents
    send('browser', { url: wc.getURL(), loading: wc.isLoading(), back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward(), error, failedUrl })
  }
  function close() {
    const old = view
    view = undefined
    if (!old) return
    if (!win.isDestroyed()) win.contentView.removeChildView(old)
    if (!old.webContents.isDestroyed()) old.webContents.close()
    error = ''
    failedUrl = ''
  }
  win.once('closed', close)
  function create() {
    const v = new WebContentsView({ webPreferences: {
      partition: 'relay-browser', nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true
    } })
    v.setVisible(false)
    win.contentView.addChildView(v)
    const wc = v.webContents
    wc.session.setPermissionRequestHandler((_web, _perm, callback) => callback(false))
    wc.session.setPermissionCheckHandler(() => false)
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void navigate(url).catch(() => {})
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e) => { if (!/^https?:\/\//i.test(e.url)) e.preventDefault() })
    wc.on('will-redirect', (e) => { if (!/^https?:\/\//i.test(e.url)) e.preventDefault() })
    wc.on('did-start-loading', () => { error = ''; failedUrl = ''; notify() })
    wc.on('did-stop-loading', notify)
    wc.on('did-navigate', notify)
    wc.on('did-navigate-in-page', notify)
    wc.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      if (view !== v || code === -3 || !mainFrame) return
      error = description
      failedUrl = url
      notify()
    })
    const toggleDevTools = () => (wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach', activate: true }))
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return
      const k = input.key.toLowerCase()
      if ((input.meta && input.alt && k === 'i') || input.key === 'F12') {
        e.preventDefault()
        toggleDevTools()
      } else if (input.meta && input.alt && k === 'c') {
        e.preventDefault()
        wc.openDevTools({ mode: 'detach', activate: true })
      }
    })
    wc.on('context-menu', (_e, params) => {
      const items: Electron.MenuItemConstructorOptions[] = []
      if (params.linkURL && /^https?:/i.test(params.linkURL)) items.push({ label: 'Open link', click: () => void navigate(params.linkURL).catch(() => {}) }, { type: 'separator' })
      if (params.selectionText) items.push({ label: 'Copy', role: 'copy' })
      if (params.isEditable) items.push({ label: 'Cut', role: 'cut' }, { label: 'Paste', role: 'paste' })
      if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' })
      items.push(
        { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: 'Reload', click: () => wc.reload() },
        { type: 'separator' },
        { label: 'Inspect Element', accelerator: 'Alt+Cmd+I', click: () => { wc.inspectElement(params.x, params.y); if (wc.isDevToolsOpened()) wc.devToolsWebContents?.focus() } }
      )
      Menu.buildFromTemplate(items).popup({ window: win })
    })
    wc.on('render-process-gone', () => {
      if (view !== v) return
      error = 'The page stopped responding.'
      failedUrl = wc.getURL()
      notify()
    })
    return v
  }
  async function navigate(input: string) {
    const url = webAddress(input)
    const v = view ??= create()
    try { await v.webContents.loadURL(url) }
    catch (e) {
      if (v !== view || (e as { code?: string }).code === 'ERR_ABORTED') return
      if (failedUrl) return
      error = (e as Error).message
      failedUrl = url
      notify()
    }
  }
  return async (action: BrowserAction): Promise<string | void> => {
    if (action.kind === 'close') return close()
    if (action.kind === 'hide') return view?.setVisible(false)
    if (action.kind === 'navigate') return navigate(action.url)
    const v = view ??= create()
    const wc = v.webContents
    switch (action.kind) {
      case 'bounds': {
        const { x, y, width, height } = action
        v.setBounds({ x, y, width, height })
        v.setVisible(true)
        notify()
        break
      }
      case 'back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break
      case 'forward': if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break
      case 'reload': wc.reload(); break
      case 'devtools': wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach', activate: true }); break
      case 'stop': wc.stop(); break
      case 'quote': {
        const selection = await wc.executeJavaScriptInIsolatedWorld(1, [{ code: 'String(window.getSelection()).trim().slice(0, 4000)' }])
        if (selection) return `${selection}\nSource: ${wc.getURL()}`
        throw new Error('Select text on the page first.')
      }
    }
  }
}
