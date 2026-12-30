import { nativeImage, WebContentsView, session, type BrowserWindow, type Session } from 'electron'
import { pageMenu, type PageMenuItem } from './page-menu'
import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { BrowserAction, WebState, WebStep, WebTab } from '../shared/types'
import type { WebExtHost, WebExts } from './webext'
import { siteOf, type PressFacts, type WebHost, type WebPage } from '../core/web'
import PAGE from './page.js?raw'

export function webAddress(input: string): string {
  let raw = input.trim()
  if (!raw) throw new Error('Enter a web address.')
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(raw)) raw = 'http://' + raw
  else if (!/^[a-z][a-z\d+.-]*:/i.test(raw)) raw = 'https://' + raw
  const url = new URL(raw)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS address without embedded credentials.')
  return url.href
}

// Splits “the page” from “these words on it”.
export function splitWords(url: string): { url: string; words: string } {
  const at = url.indexOf('#')
  const hash = at < 0 ? '' : url.slice(at + 1)
  const m = /(?::~:)text=([^&]+)/.exec(hash)
  if (!m) return { url, words: '' }
  let words = m[1]!
  try { words = decodeURIComponent(words) } catch { /* Written by hand, so take it as it is. */ }
  const left = hash.slice(0, m.index)
  return { url: url.slice(0, at) + (left ? `#${left}` : ''), words }
}

const WORLD = 7
const KEYS: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Space: 32, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, PageUp: 33, PageDown: 34, Home: 36, End: 35 }
const KEEP = 'persist:thunder-web'
const GUEST = 'thunder-web-guest'
const MAX_TABS = 8
const MAX_SHOTS = 40
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const within = <T>(p: Promise<T>, ms: number, otherwise: T) => Promise.race([p, wait(ms).then(() => otherwise)])

interface Tab extends WebTab { view: WebContentsView; working: boolean; mine: number; errors: string[]; saved: string[]; words: string }
interface Chat { tabs: Tab[]; active: number | null; held: boolean; lent: boolean; why: string; phone: boolean; shots: { image: string; text: string; tab: number; title: string }[]; taught: WebStep[] | null; busy: boolean; waiting: (() => void)[] }
type Bounds = { x: number; y: number; width: number; height: number }

export interface BrowserDeps {
  send: (type: string, data: unknown) => void
  // Where files from a page go when Claude or Codex asked for them.
  folder: (sessionId: string) => string | null
  exts: WebExts
}

export type Browser = { act: (action: BrowserAction) => Promise<unknown>; host: WebHost }

export function createBrowser(win: BrowserWindow, deps: BrowserDeps): Browser {
  const chats = new Map<string, Chat>()
  let shown: { sid: string; bounds: Bounds } | null = null
  let last = 0
  let closeMenu: (() => void) | undefined
  let opened = false
  let told = 0

  const chat = (sid: string): Chat => {
    let c = chats.get(sid)
    if (!c) chats.set(sid, (c = { tabs: [], active: null, held: false, lent: false, why: '', phone: false, shots: [], taught: null, busy: false, waiting: [] }))
    return c
  }
  const tabOf = (sid: string, id: number | null | undefined) => chats.get(sid)?.tabs.find((t) => t.id === id)
  const owner = (id: number) => [...chats].flatMap(([sid, c]) => c.tabs.map((t) => ({ sid, c, t }))).find((x) => x.t.view.webContents.id === id)
  const live = (t: Tab) => !t.view.webContents.isDestroyed()

  let queued = new Set<string>()
  function notify(sid: string) {
    if (!queued.size) setTimeout(() => {
      const all = queued
      queued = new Set()
      for (const id of all) if (!win.isDestroyed()) deps.send('web', { sid: id, state: state(id) })
    }, 30)
    queued.add(sid)
  }
  function state(sid: string): WebState {
    const c = chat(sid)
    return {
      tabs: c.tabs.filter(live).map((t) => {
        const wc = t.view.webContents
        return { id: t.id, url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward(), error: t.error, failedUrl: t.failedUrl, lamp: t.lamp, guest: t.guest, ext: deps.exts.name(wc.getURL()) }
      }),
      active: c.active, held: c.held, why: c.why, phone: c.phone, shots: c.shots.length, taught: c.taught
    }
  }

  function place() {
    for (const [sid, c] of chats) for (const t of c.tabs) {
      const on = shown?.sid === sid && c.active === t.id && !t.error
      const b = shown?.bounds ?? { x: 0, y: 0, width: 1100, height: 800 }
      const width = c.phone ? Math.min(390, b.width) : on ? b.width : Math.max(900, b.width)
      t.view.setBounds({ x: b.x + (c.phone ? Math.round((b.width - width) / 2) : 0), y: b.y, width, height: on ? b.height : 800 })
      t.view.setVisible(on)
    }
    // Extensions act on the page that is showing. Pages without sign-ins have none.
    const front = shown && tabOf(shown.sid, chats.get(shown.sid)?.active)
    if (front && !front.guest && live(front) && front.id !== told) { told = front.id; deps.exts.active(front.view.webContents) }
    else if (!front || front.guest) told = 0
  }

  const ready = new WeakSet<Session>()
  function prepare(s: Session) {
    if (ready.has(s)) return
    ready.add(s)
    s.setPermissionRequestHandler((_web, _perm, callback) => callback(false))
    s.setPermissionCheckHandler(() => false)
    s.on('will-download', (_e, item, wc) => {
      const o = wc && owner(wc.id)
      const dir = o?.t.working ? deps.folder(o.sid) : null
      if (!o || !dir) return
      const name = basename(item.getFilename()).replace(/^\.+/, '') || 'download'
      const ext = extname(name)
      let path = join(dir, name)
      for (let i = 2; existsSync(path); i++) path = join(dir, `${name.slice(0, name.length - ext.length)} ${i}${ext}`)
      item.setSavePath(path)
      item.once('done', (_ev, how) => { if (how === 'completed') o.t.saved.push(path) })
    })
  }

  const run = <T>(t: Tab, call: string): Promise<T> => t.view.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${PAGE}\n;__thunder.${call}` }]) as Promise<T>
  const js = JSON.stringify

  function add(sid: string, guest: boolean): Tab {
    const c = chat(sid)
    while (c.tabs.length >= MAX_TABS) shut(sid, (c.tabs.find((t) => t.id !== c.active) ?? c.tabs[0]!).id)
    const s = session.fromPartition(guest ? GUEST : KEEP)
    prepare(s)
    const view = new WebContentsView({ webPreferences: { session: s, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, backgroundThrottling: false } })
    const t: Tab = { id: ++last, url: '', title: '', loading: false, back: false, forward: false, error: '', failedUrl: '', lamp: '', guest, view, working: false, mine: 0, errors: [], saved: [], words: '' }
    c.tabs.push(t)
    c.active = t.id
    win.contentView.addChildView(view)
    const wc = view.webContents
    if (!guest) deps.exts.track(wc)
    place()
    const tell = () => { if (tabOf(sid, t.id)) notify(sid) }
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void go(sid, add(sid, t.guest), url).catch(() => {})
      return { action: 'deny' }
    })
    const web = (e: { preventDefault: () => void; url: string }) => { if (!/^https?:\/\//i.test(e.url) && !(e.url.startsWith('chrome-extension:') && deps.exts.within(wc.getURL(), e.url))) e.preventDefault() }
    wc.on('will-navigate', web)
    wc.on('will-redirect', web)
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { t.errors = []; t.error = ''; t.failedUrl = ''; place() } })
    wc.on('did-start-loading', tell)
    wc.on('page-title-updated', tell)
    wc.on('did-navigate', tell)
    wc.on('did-navigate-in-page', tell)
    wc.on('did-stop-loading', () => {
      tell()
      const words = t.words
      t.words = ''
      if (words) void run(t, `glowText(${js(words)})`).catch(() => {})
      if (chat(sid).taught) void run(t, 'teach(true)').catch(() => {})
    })
    wc.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      if (code === -3 || !mainFrame) return
      t.error = description
      t.failedUrl = url
      place()
      tell()
    })
    wc.on('console-message', (e) => {
      const m = e.message
      const steps = chat(sid).taught
      if (steps && m.startsWith('thunder-taught:')) {
        // The page can print too, so take only the shape expected and show every step before it is kept.
        try {
          const s = JSON.parse(m.slice(15)) as WebStep
          if ((s.do === 'press' || s.do === 'fill') && steps.length < 40) {
            steps.push({ do: s.do, kind: String(s.kind).slice(0, 20), label: String(s.label).slice(0, 120), url: String(s.url).slice(0, 500), ...(s.do === 'fill' ? { text: s.secret ? '' : String(s.text ?? '').slice(0, 500), secret: !!s.secret } : {}) })
            tell()
          }
        } catch { /* Not one of ours. */ }
      } else if (e.level === 'error' && t.errors.length < 20) t.errors.push(m.slice(0, 300))
    })
    // Touching the page while it is being used takes it over.
    wc.on('input-event', (_e, input) => {
      // A press here is outside every menu that is open around the page.
      // The press that opened the page's own menu is not one outside it.
      if (input.type === 'mouseDown') opened = false
      if (input.type === 'mouseUp' && t.mine <= Date.now() && !opened) deps.send('web-press', null)
      const cc = chat(sid)
      if (t.mine > Date.now() || !t.working || !cc.busy || cc.held || !['mouseDown', 'rawKeyDown', 'keyDown'].includes(input.type)) return
      cc.held = true
      void run(t, 'off()').catch(() => {})
      tell()
    })
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return
      const k = input.key.toLowerCase()
      if ((input.meta && input.alt && k === 'i') || input.key === 'F12') {
        e.preventDefault()
        devtools(t)
      } else if (input.meta && input.alt && k === 'c') {
        e.preventDefault()
        wc.openDevTools({ mode: 'detach', activate: true })
      }
    })
    wc.on('context-menu', (_e, params) => {
      const items: PageMenuItem[] = []
      const { editFlags: can } = params
      if (params.linkURL && /^https?:/i.test(params.linkURL)) items.push({ label: 'Open Link in New Tab', run: () => void go(sid, add(sid, t.guest), params.linkURL).catch(() => {}) }, '-')
      if (params.selectionText) items.push({ label: 'Copy', run: () => wc.copy() })
      if (params.isEditable) items.push({ label: 'Cut', off: !can.canCut, run: () => wc.cut() }, { label: 'Paste', off: !can.canPaste, run: () => wc.paste() })
      if (items.length && items.at(-1) !== '-') items.push('-')
      const theirs = t.guest ? [] : deps.exts.menu(wc, params)
      if (theirs.length) items.push(...theirs, '-')
      items.push(
        { label: 'Back', off: !wc.navigationHistory.canGoBack(), run: () => wc.navigationHistory.goBack() },
        { label: 'Forward', off: !wc.navigationHistory.canGoForward(), run: () => wc.navigationHistory.goForward() },
        { label: 'Reload', run: () => wc.reload() },
        '-',
        { label: 'Inspect Element', run: () => { wc.inspectElement(params.x, params.y); if (wc.isDevToolsOpened()) wc.devToolsWebContents?.focus() } }
      )
      closeMenu?.()
      const at = view.getBounds()
      opened = true
      closeMenu = pageMenu(win, items, { x: at.x + params.x, y: at.y + params.y }, () => {
        closeMenu = undefined
        deps.send('web-menu', false)
        if (live(t) && view.getVisible()) wc.focus()
      })
      deps.send('web-menu', true)
    })
    wc.on('render-process-gone', () => {
      if (!tabOf(sid, t.id)) return
      t.error = 'The page stopped responding.'
      t.failedUrl = live(t) ? wc.getURL() : ''
      place()
      tell()
    })
    return t
  }

  const devtools = (t: Tab) => { const wc = t.view.webContents; if (wc.isDevToolsOpened()) wc.closeDevTools(); else wc.openDevTools({ mode: 'detach', activate: true }) }

  function shut(sid: string, id: number) {
    const c = chat(sid)
    const i = c.tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    closeMenu?.()
    const [t] = c.tabs.splice(i, 1)
    if (!win.isDestroyed()) win.contentView.removeChildView(t!.view)
    if (live(t!)) t!.view.webContents.close()
    if (c.active === id) c.active = (c.tabs[i] ?? c.tabs[i - 1])?.id ?? null
    if (!c.tabs.length) release(c)
    place()
    notify(sid)
  }

  function release(c: Chat) {
    c.held = false
    c.lent = false
    c.why = ''
    c.waiting.splice(0).forEach((f) => f())
  }

  // Extensions run only where sign-ins are kept: Chromium has none in a browser that forgets.
  prepare(session.fromPartition(KEEP))
  const mine: WebExtHost = {
    win,
    tabs() {
      const front = shown && tabOf(shown.sid, chats.get(shown.sid)?.active)
      const all = [...chats.values()].flatMap((c) => c.tabs).filter((t) => !t.guest && live(t))
      return { all: all.map((t) => t.view.webContents), front: front && all.includes(front) ? front.view.webContents : null }
    },
    open(url, active) {
      const sid = shown?.sid
      if (!sid || win.isDestroyed()) return null
      const before = chat(sid).active
      const t = add(sid, false)
      if (!active && before) { chat(sid).active = before; place() }
      if (url) void t.view.webContents.loadURL(url).catch(() => {})
      notify(sid)
      return t.view.webContents
    },
    close(wc) { const o = [...chats].flatMap(([sid, c]) => c.tabs.map((t) => ({ sid, t }))).find((x) => x.t.view.webContents === wc); if (o) shut(o.sid, o.t.id) },
    select(wc) {
      const o = owner(wc.id)
      if (!o || o.sid !== shown?.sid || o.c.active === o.t.id) return
      o.c.active = o.t.id
      place()
      notify(o.sid)
    }
  }
  deps.exts.attach(mine)
  const extsOn = deps.exts.begin(session.fromPartition(KEEP))
  win.once('closed', () => { deps.exts.detach(mine); for (const [sid, c] of chats) for (const t of [...c.tabs]) shut(sid, t.id); chats.clear() })

  async function go(sid: string, t: Tab, input: string): Promise<void> {
    const { url, words } = splitWords(webAddress(input))
    t.words = words
    chat(sid).active = t.id
    place()
    if (!t.guest) await within(extsOn, 6000, undefined)
    try { await t.view.webContents.loadURL(url) }
    catch (e) {
      if (!tabOf(sid, t.id) || (e as { code?: string }).code === 'ERR_ABORTED' || t.error) return
      t.error = (e as Error).message
      t.failedUrl = url
      place()
      notify(sid)
    }
  }

  async function settle(t: Tab) {
    await wait(250)
    for (let i = 0; i < 60 && live(t) && t.view.webContents.isLoadingMainFrame(); i++) await wait(150)
    await wait(200)
  }

  async function picture(t: Tab, quality?: number): Promise<string> {
    const d = t.view.webContents.debugger
    try { if (!d.isAttached()) d.attach('1.3') } catch { return '' }
    const shot = d.sendCommand('Page.captureScreenshot', { format: quality ? 'jpeg' : 'png', ...(quality ? { quality } : {}) }).then((r: { data: string }) => r.data, () => '')
    const data = await within(shot, 3000, '')
    try { d.detach() } catch { /* The page went away. */ }
    return data
  }

  // Real mouse and key events, for pages that ignore made-up ones.
  async function input(t: Tab, events: [string, Record<string, unknown>][]) {
    const d = t.view.webContents.debugger
    if (!d.isAttached()) d.attach('1.3')
    t.mine = Date.now() + 5000
    try {
      for (const [method, params] of events) {
        await within(d.sendCommand(method, params), 3000, undefined)
        if (events.length > 3) await wait(16)
      }
    } finally {
      t.mine = Date.now() + 150
      try { d.detach() } catch { /* The page went away. */ }
    }
  }
  const mouse = (type: string, x: number, y: number, down = false): [string, Record<string, unknown>] => ['Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !down ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 }]

  const need = (sid: string, id: number): Tab => {
    const t = tabOf(sid, id)
    if (!t || !live(t)) throw new Error('That tab is closed.')
    return t
  }
  const work = (sid: string, t: Tab, lamp: WebTab['lamp'] = 'work') => {
    const c = chat(sid)
    c.busy = true
    t.working = true
    t.lamp = lamp
    c.active = t.id
    place()
    notify(sid)
  }

  const host: WebHost = {
    current: (sid) => chats.get(sid)?.active ?? null,
    async where(sid, id) {
      const t = tabOf(sid, id)
      if (!t || !live(t)) return null
      const url = t.view.webContents.getURL() || t.failedUrl
      const signedIn = !t.guest && /^https?:/.test(url) && (await t.view.webContents.session.cookies.get({ url })).length > 0
      return { url, guest: t.guest, signedIn }
    },
    async open(sid, url, o) {
      const c = chat(sid)
      const same = tabOf(sid, o.tab) ?? c.tabs.find((x) => live(x) && x.guest === o.guest && x.view.webContents.getURL().split('#')[0] === webAddress(url).split('#')[0])
      if (!c.busy) c.shots = []
      const t = same && same.guest === o.guest ? same : add(sid, o.guest)
      work(sid, t)
      if (!o.quiet) deps.send('web-show', { sid })
      await within(go(sid, t, url), 20_000, undefined)
      await settle(t)
      if (t.error) throw new Error(`The page did not open. ${t.error}`)
      return t.id
    },
    async read(sid, id) {
      const t = need(sid, id)
      work(sid, t)
      const p = await run<Omit<WebPage, 'tab' | 'guest'>>(t, 'read()')
      const saved = t.saved.splice(0)
      return { ...p, tab: id, guest: t.guest, ...(saved.length ? { saved } : {}) }
    },
    about: (sid, id, ref) => run<PressFacts | null>(need(sid, id), `about(${Number(ref)})`),
    async free(sid, id, signal) {
      const c = chat(sid)
      while (c.held && !signal.aborted) {
        const t = tabOf(sid, id)
        if (t && t.lamp !== 'need') { t.lamp = 'need'; notify(sid) }
        await new Promise<void>((r) => { c.waiting.push(r); signal.addEventListener('abort', () => r(), { once: true }) })
      }
      if (signal.aborted) throw new Error('Stopped.')
      work(sid, need(sid, id))
    },
    async press(sid, id, ref, label) {
      const t = need(sid, id)
      const c = chat(sid)
      await run(t, `glow(${Number(ref)})`)
      await wait(420)
      if (c.held) return 'The user has just taken the page. Read it again.'
      const err = await within(run<string>(t, `click(${Number(ref)},${js(label)})`).catch(() => ''), 5000, '')
      await settle(t)
      return err
    },
    async fill(sid, id, ref, text, enter) {
      const t = need(sid, id)
      await run(t, `glow(${Number(ref)})`)
      await wait(300)
      const err = await within(run<string>(t, `fill(${Number(ref)},${js(text)},${enter})`).catch(() => ''), 5000, '')
      if (enter) await settle(t)
      return err
    },
    async warn(sid, id, ref) {
      const t = need(sid, id)
      t.lamp = 'need'
      notify(sid)
      await run(t, `glow(${Number(ref)},true)`)
    },
    async look(sid, id, phone) {
      const t = need(sid, id)
      const c = chat(sid)
      work(sid, t)
      const was = c.phone
      c.phone = phone
      place()
      notify(sid)
      await run(t, 'off()')
      await wait(350)
      const big = nativeImage.createFromBuffer(Buffer.from(await picture(t), 'base64'))
      const { width } = t.view.getBounds()
      // One dot in the picture is one dot on the page, so a place in it can be pressed.
      const png = big.isEmpty() ? '' : (big.getSize().width > width ? big.resize({ width }) : big).toPNG().toString('base64')
      if (was !== phone) setTimeout(() => { c.phone = was; place(); notify(sid) }, 900)
      return { png, errors: [...t.errors] }
    },
    async move(sid, id, way) {
      const t = need(sid, id)
      work(sid, t)
      const { navigationHistory: h } = t.view.webContents
      if (way === 'back') { if (!h.canGoBack()) return false; h.goBack() }
      else if (way === 'forward') { if (!h.canGoForward()) return false; h.goForward() }
      else t.view.webContents.reload()
      await settle(t)
      return true
    },
    show(sid, id) { work(sid, need(sid, id)) },
    close(sid, id) { shut(sid, id) },
    scroll: (sid, id, ref, way, pages) => run<number>(need(sid, id), `scroll(${Number(ref) || 0},${js(way)},${Number(pages) || 1})`),
    active: (sid, id) => run(need(sid, id), 'active()'),
    under: (sid, id, x, y) => run(need(sid, id), `at(${Number(x)},${Number(y)})`),
    async point(sid, id, how, from, to) {
      const t = need(sid, id)
      const place = async (p: { ref?: number; x?: number; y?: number }) => p.ref ? run<{ x: number; y: number } | null>(t, `middle(${Number(p.ref)})`) : { x: Number(p.x), y: Number(p.y) }
      const a = await place(from)
      const b = to && await place(to)
      if (!a || to && !b) return 'The page changed. Read it again.'
      const size = t.view.getBounds()
      for (const p of [a, b]) if (p && !(p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height)) return 'That place is outside the page. Scroll first, or look again.'
      await run(t, `spot(${a.x},${a.y})`)
      await wait(420)
      if (chat(sid).held) return 'The user has just taken the page. Read it again.'
      if (how === 'hover') await input(t, [mouse('mouseMoved', a.x, a.y)])
      else if (how === 'click') await input(t, [mouse('mouseMoved', a.x, a.y), mouse('mousePressed', a.x, a.y, true), mouse('mouseReleased', a.x, a.y)])
      else await input(t, [mouse('mouseMoved', a.x, a.y), mouse('mousePressed', a.x, a.y, true), ...Array.from({ length: 12 }, (_, i) => mouse('mouseMoved', a.x + (b!.x - a.x) * (i + 1) / 12, a.y + (b!.y - a.y) * (i + 1) / 12, true)), mouse('mouseReleased', b!.x, b!.y)])
      await settle(t)
      return ''
    },
    async keys(sid, id, key, times) {
      const t = need(sid, id)
      const parts = key.split('+')
      const name = parts.pop()!
      const modifiers = parts.reduce((n, m) => n | ({ alt: 1, ctrl: 2, cmd: 4, shift: 8 }[m.toLowerCase()] ?? 0), 0)
      const code = KEYS[name]
      const base = code ? { key: name === 'Space' ? ' ' : name, code: name, windowsVirtualKeyCode: code } : { key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0) }
      const text = modifiers & 7 ? undefined : name === 'Enter' ? '\r' : name === 'Space' ? ' ' : undefined
      const commands = modifiers === 4 ? { a: ['selectAll'], z: ['undo'] }[name.toLowerCase()] : undefined
      await input(t, Array.from({ length: times }, (): [string, Record<string, unknown>][] => [['Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, modifiers, text, commands }], ['Input.dispatchKeyEvent', { type: 'keyUp', ...base, modifiers }]]).flat())
      await settle(t)
    },
    async type(sid, id, text) { await input(need(sid, id), [['Input.insertText', { text }]]) },
    async upload(sid, id, ref, files) {
      const t = need(sid, id)
      if (!(await run<boolean>(t, `tag(${Number(ref)},true)`))) return 'That is not a place to add a file.'
      const d = t.view.webContents.debugger
      try {
        if (!d.isAttached()) d.attach('1.3')
        const { root } = await d.sendCommand('DOM.getDocument', { depth: 0 })
        const { nodeId } = await d.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-thunder-file]' })
        if (!nodeId) return 'That place is out of reach. Use hand_over.'
        await d.sendCommand('DOM.setFileInputFiles', { nodeId, files })
      } finally {
        try { d.detach() } catch { /* The page went away. */ }
        await run(t, `tag(${Number(ref)},false)`).catch(() => {})
      }
      await settle(t)
      return ''
    },
    async script(sid, id, code) {
      const t = need(sid, id)
      const out = await within(t.view.webContents.executeJavaScript(`(async()=>{try{const v=await(async()=>{${code}\n})();return typeof v==='string'?v:JSON.stringify(v)??'Done, and it returned nothing.'}catch(e){return 'Error: '+e.message}})()`).catch((e: Error) => `Error: ${e.message}`), 15_000, 'Error: it took too long.')
      await settle(t)
      return String(out).slice(0, 9000)
    },
    async until(sid, id, words, seconds, signal) {
      const end = Date.now() + seconds * 1000
      while (Date.now() < end && !signal.aborted) {
        const t = need(sid, id)
        if (words && !t.view.webContents.isLoadingMainFrame() && await run<boolean>(t, `has(${js(words)})`).catch(() => false)) return true
        await wait(300)
      }
      return !words
    },
    async lend(sid, id, why) {
      const t = need(sid, id)
      const c = chat(sid)
      const url = t.view.webContents.getURL()
      if (t.guest && (await run<WebPage>(t, 'read()')).signIn) {
        // Signing in happens where it is remembered.
        const mine = add(sid, false)
        const at = c.tabs.indexOf(t)
        c.tabs.splice(c.tabs.indexOf(mine), 1)
        c.tabs.splice(at, 1, mine)
        win.contentView.removeChildView(t.view)
        t.view.webContents.close()
        mine.id = t.id
        c.active = t.id
        await within(go(sid, mine, url), 20_000, undefined)
      } else await run(t, 'off()')
      Object.assign(c, { held: true, lent: true, why })
      need(sid, id).lamp = 'need'
      deps.send('web-show', { sid })
      notify(sid)
    },
    giveBack(sid) { release(chat(sid)); notify(sid) },
    async find(sid, id, kind, label) {
      const t = need(sid, id)
      // Pages often draw their buttons a moment after they load.
      for (let i = 0; i < 12; i++) {
        const n = await run<number>(t, `named(${js(kind)},${js(label)})`)
        if (n) return n
        await wait(250)
      }
      return 0
    },
    async tabs(sid) {
      const c = chats.get(sid)
      return Promise.all((c?.tabs ?? []).filter((t) => live(t) && !t.error).map(async (t) => {
        const w = await host.where(sid, t.id)
        return { tab: t.id, url: w?.url ?? '', title: t.view.webContents.getTitle(), guest: t.guest, signedIn: !!w?.signedIn, active: c!.active === t.id }
      }))
    },
    async note(sid, id, text) {
      const t = tabOf(sid, id)
      const c = chat(sid)
      if (!t || !live(t)) return
      const image = await picture(t, 55)
      if (image) c.shots.push({ image: `data:image/jpeg;base64,${image}`, text, tab: id, title: t.view.webContents.getTitle() })
      if (c.shots.length > MAX_SHOTS) c.shots.shift()
      notify(sid)
    },
    done(sid) {
      const c = chats.get(sid)
      if (!c?.busy) return
      c.busy = false
      release(c)
      for (const t of c.tabs) {
        if (t.working) t.lamp = t.error ? '' : 'done'
        t.working = false
        if (live(t)) void run(t, 'off()').catch(() => {})
      }
      notify(sid)
    }
  }

  async function act(action: BrowserAction): Promise<unknown> {
    const { sid } = action
    const c = chat(sid)
    const t = tabOf(sid, c.active)
    switch (action.kind) {
      case 'bounds': {
        const { x, y, width, height } = action
        shown = { sid, bounds: { x, y, width, height } }
        place()
        return notify(sid)
      }
      case 'menu-close': return closeMenu?.()
      case 'hide': closeMenu?.(); if (shown?.sid === sid) shown = null; return place()
      case 'close': for (const x of [...c.tabs]) shut(sid, x.id); c.shots = []; c.taught = null; return
      case 'tab': if (tabOf(sid, action.tab)) c.active = action.tab; place(); return notify(sid)
      case 'close-tab': return shut(sid, action.tab)
      case 'navigate': {
        const target = splitWords(webAddress(action.url))
        const open = c.tabs.find((x) => live(x) && x.view.webContents.getURL().split('#')[0] === target.url.split('#')[0])
        if (action.fresh && open) {
          c.active = open.id
          place()
          notify(sid)
          if (target.words) await run(open, `glowText(${js(target.words)})`)
          return
        }
        return go(sid, action.fresh || !t || t.guest ? add(sid, false) : t, action.url)
      }
      case 'give': if (!c.lent) release(c); return notify(sid)
      case 'phone': c.phone = !c.phone; place(); return notify(sid)
      case 'shot': return c.shots[action.n] && { image: c.shots[action.n]!.image, text: c.shots[action.n]!.text }
      case 'teach': {
        const steps = c.taught
        c.taught = action.on ? [] : null
        for (const x of c.tabs) if (live(x)) void run(x, `teach(${action.on})`).catch(() => {})
        notify(sid)
        return steps
      }
    }
    if (!t) return
    const wc = t.view.webContents
    switch (action.kind) {
      case 'back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return
      case 'forward': if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return
      case 'reload': return wc.reload()
      case 'stop': return wc.stop()
      case 'devtools': return devtools(t)
      case 'point': wc.focus(); return run(t, 'pick()')
      case 'forget': {
        const { origin, hostname } = new URL(wc.getURL())
        for (const s of [session.fromPartition(KEEP), session.fromPartition(GUEST)]) {
          for (const k of await s.cookies.get({})) if (k.domain && `.${hostname}`.endsWith(`.${k.domain.replace(/^\./, '')}`)) await s.cookies.remove(`http${k.secure ? 's' : ''}://${k.domain.replace(/^\./, '')}${k.path ?? '/'}`, k.name)
          await s.clearStorageData({ origin })
        }
        return wc.reload()
      }
      case 'quote': {
        const selection = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'String(window.getSelection()).trim().slice(0, 4000)' }])
        if (selection) return `${selection}\nSource: ${wc.getURL()}`
        throw new Error('Select text on the page first.')
      }
    }
  }
  return { act, host }
}
export { siteOf }
