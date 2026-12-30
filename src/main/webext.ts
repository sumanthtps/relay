import { nativeImage, WebContentsView, type BrowserWindow, type ContextMenuParams, type Extension, type Session, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { EXTENSION_ID, idOf, unpack } from '../core/crx'
import { accessOf, newer, storeId, wider, type ExtAccess, type ExtOffer, type Manifest, type WebExt, type WebExtAction, type WebExtState } from '../shared/webext'
import { guard, mayOpen, type Guard } from './webext-guard'
import type { PageMenuItem } from './page-menu'

const STORE = 'https://clients2.google.com/service/update2/crx'
const BIGGEST = 200 * 1024 * 1024
const DAY = 86_400_000
const MEASURE = '({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })'

interface Kept { id: string; name: string; version: string; path: string; from: 'store' | 'folder'; on: boolean; access: ExtAccess; note: WebExt['note']; rules?: string[]; next?: { version: string; path: string } }
interface Saved { list: Kept[]; checked: number }
type Waiting = ExtOffer & { path: string }

export interface WebExtDeps {
  dir: string
  // Another store, for tests of a build that is not packaged.
  store?: string
  preload: string
  send: (type: string, data: unknown) => void
  pickFolder: () => Promise<string | null>
}
// The browser's side: where an extension's own pages open.
export interface WebExtHost {
  win: BrowserWindow
  // Those that may have extensions, and the one showing.
  tabs: () => { all: WebContents[]; front: WebContents | null }
  open: (url: string | undefined, active: boolean) => WebContents | null
  close: (tab: WebContents) => void
  select: (tab: WebContents) => void
}
export type WebExts = ReturnType<typeof createWebExts>

const read = (folder: string): Manifest => {
  try { return JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')) } catch { throw new Error('There is no Chrome extension in that folder.') }
}

// A name can be kept in the extension's own translations.
function words(folder: string, m: Manifest, text: unknown): string {
  const key = /^__MSG_(\w+)__$/.exec(String(text ?? ''))?.[1]
  if (!key) return String(text ?? '')
  for (const lang of ['en', 'en_GB', 'en_US', m.default_locale]) try {
    const all = JSON.parse(readFileSync(join(folder, '_locales', String(lang), 'messages.json'), 'utf8').replace(/^\uFEFF/, '')) as Record<string, { message: string }>
    const hit = Object.entries(all).find(([k]) => k.toLowerCase() === key.toLowerCase())
    if (hit) return hit[1].message
  } catch { /* Not in that language. */ }
  return key
}

function iconOf(folder: string, m: Manifest): string {
  const sizes = Object.entries((m.icons ?? {}) as Record<string, string>).sort((a, b) => +a[0] - +b[0])
  const pick = sizes.find(([n]) => +n >= 48) ?? sizes.at(-1)
  const path = pick && resolve(folder, `.${sep}${pick[1]}`)
  if (!path || !path.startsWith(folder + sep) || !existsSync(path)) return ''
  const image = nativeImage.createFromPath(path)
  return image.isEmpty() ? '' : image.resize({ width: 48, height: 48, quality: 'best' }).toDataURL()
}

export function createWebExts(deps: WebExtDeps) {
  const file = join(deps.dir, 'list.json')
  let saved: Saved = { list: [], checked: 0 }
  try { saved = { ...saved, ...JSON.parse(readFileSync(file, 'utf8')) } } catch { /* None were added yet. */ }
  let offer: Waiting | null = null
  let busy = false
  let s: Session | null = null
  let lib: any = null
  let rules: Guard | null = null
  let host: WebExtHost | null = null
  let started: Promise<void> | null = null
  const icons = new Map<string, string>()
  const chrome = process.versions.chrome

  const save = () => { mkdirSync(deps.dir, { recursive: true }); writeFileSync(`${file}.new`, JSON.stringify(saved, null, 2)); renameSync(`${file}.new`, file) }
  const kept = (id: string) => { const k = saved.list.find((x) => x.id === id); if (!k) throw new Error('That extension was removed.'); return k }
  const loaded = (id: string) => s?.extensions.getExtension(id) ?? null
  const fresh = (id: string) => join(deps.dir, id, randomBytes(6).toString('hex'))
  // Only folders made here are deleted, never one the person chose.
  const drop = (path: string) => { if (resolve(path).startsWith(resolve(deps.dir) + sep)) rmSync(path, { recursive: true, force: true }) }

  function state(): WebExtState {
    const active = host && lib?.ctx.store.getActiveTabFromWindow(host.win)
    return {
      busy,
      offer: offer && { id: offer.id, name: offer.name, version: offer.version, icon: offer.icon, access: offer.access, from: offer.from, have: offer.have },
      list: saved.list.map((k) => {
        const m = loaded(k.id)?.manifest as Manifest | undefined
        const action = lib?.api.browserAction.actionMap.get(k.id)
        const badge = action?.tabs[active?.id]?.text ?? action?.text ?? ''
        if (!icons.has(k.path)) try { icons.set(k.path, iconOf(k.path, read(k.path))) } catch { icons.set(k.path, '') }
        return { id: k.id, name: k.name, version: k.version, icon: icons.get(k.path)!, on: k.on, from: k.from, access: k.access, note: k.note, button: !!m && !!(m.action ?? m.browser_action), options: !!m && !!(m.options_page ?? m.options_ui?.page), badge: String(badge).slice(0, 5) }
      })
    }
  }
  let telling = false
  const tell = () => { if (!telling) { telling = true; setTimeout(() => { telling = false; deps.send('web-exts', state()) }, 40) } }

  // Nothing of this is set up until there is an extension to run.
  let library: Promise<void> | null = null
  const setUp = () => library ??= (async () => {
    // After the app is ready, or it would register a scheme over Thunder's own.
    const { ElectronChromeExtensions } = await import('electron-chrome-extensions')
    for (const type of ['frame', 'service-worker'] as const) s!.registerPreloadScript({ id: `thunder-ext-${type}`, type, filePath: deps.preload })
    lib = new ElectronChromeExtensions({
      session: s!,
      createTab: async (d) => {
        const wc = host?.open(d.url, d.active !== false)
        if (!wc) throw new Error('Thunder’s browser is not open.')
        return [wc, host!.win]
      },
      selectTab: (t) => host?.select(t as WebContents),
      removeTab: (t) => {
        host?.close(t as WebContents)
        // The library forgets a window with no tabs, and would listen to it all over again.
        if (host && !host.win.isDestroyed()) lib.ctx.store.windows.add(host.win)
      },
      createWindow: async (d) => {
        for (const url of [d.url].flat()) if (!host?.open(url, true)) throw new Error('Thunder’s browser is not open.')
        return host!.win
      },
      removeWindow: () => {},
      requestPermissions: async (e, p) => {
        const m = e.manifest as Manifest
        const held = [...(m.permissions ?? []), ...(m.host_permissions ?? [])]
        return [...(p.permissions ?? []), ...(p.origins ?? [])].every((x) => held.includes(x))
      }
    } as ConstructorParameters<typeof ElectronChromeExtensions>[0])
    rules = guard(lib, s!)
    const update = lib.api.browserAction.onUpdate
    lib.api.browserAction.onUpdate = function (this: unknown) { update.call(this); tell() }
    lib.on('browser-action-popup-created', (popup: { extensionId: string; browserWindow: BrowserWindow; whenReady: () => Promise<void>; isDestroyed: () => boolean; updatePreferredSize: (e: unknown, size: Electron.Size) => void }) => {
      // The library shrinks a panel once it has loaded, and Chromium then often says nothing of the size it should have.
      const wc = popup.browserWindow.webContents
      const fit = async () => {
        const size = await wc.executeJavaScript(MEASURE).catch(() => null) as Electron.Size | null
        if (size && size.width > 25 && size.height > 25 && !popup.isDestroyed()) popup.updatePreferredSize(null, size)
      }
      void popup.whenReady().then(async () => {
        // Many fill their panel in after it has loaded.
        for (const wait of [0, 150, 400, 1000]) { await new Promise((r) => setTimeout(r, wait)); if (popup.isDestroyed()) return; await fit() }
      }).catch(() => {})
      popup.browserWindow.setHasShadow(true)
      keepIn(popup.browserWindow.webContents, popup.extensionId)
    })
    meet()
  })()

  // Pages can be open before the first extension is added, and the window can be a new one.
  function meet(): void {
    if (!host || !lib) return
    const { all, front } = host.tabs()
    for (const t of all) lib.addTab(t, host.win)
    lib.ctx.store.lastFocusedWindowId = host.win.id
    if (front) lib.selectTab(front)
  }

  // A link out of an extension's own page opens as a tab.
  function keepIn(wc: WebContents, id: string): void {
    const out = (url: string) => { const e = loaded(id); if (e && mayOpen(e, url)) host?.open(url, true) }
    wc.setWindowOpenHandler(({ url }) => { out(url); return { action: 'deny' } })
    wc.on('will-navigate', (e) => { if (!e.url.startsWith(`chrome-extension://${id}/`)) { e.preventDefault(); out(e.url) } })
  }

  // Runs on a blank page of the extension's own, for what only an extension may ask of the browser.
  async function inside(e: Extension, code: string): Promise<unknown> {
    const view = new WebContentsView({ webPreferences: { session: s!, sandbox: true, contextIsolation: true } })
    try {
      await view.webContents.loadURL(`${e.url}manifest.json`)
      return await view.webContents.executeJavaScript(code)
    } catch { return null } finally { view.webContents.close() }
  }

  async function start(k: Kept): Promise<void> {
    await setUp()
    if (loaded(k.id)) return
    const e = await s!.extensions.loadExtension(k.path, { allowFileAccess: false }).catch((err: Error) => {
      throw new Error(`This extension doesn’t work here. ${/ failed with: ([^]+)$/.exec(err.message)?.[1]?.trim() ?? ''}`.trim())
    })
    if (e.id !== k.id) { s!.extensions.removeExtension(e.id); throw new Error('The extension’s files changed.') }
    // Chrome switches these on when an extension is added. Electron does not, and a blocker would then block nothing.
    const wants = ((e.manifest as Manifest).declarative_net_request?.rule_resources ?? []).filter((r: Manifest) => r.enabled).map((r: Manifest) => String(r.id)) as string[]
    const more = wants.filter((r) => !k.rules?.includes(r))
    if (more.length) await inside(e, `chrome.declarativeNetRequest.updateEnabledRulesets({enableRulesetIds:${JSON.stringify(more)}})`)
    k.rules = wants
  }
  function stop(id: string): void {
    const popup = lib?.api.browserAction.popup
    if (popup?.extensionId === id) popup.destroy()
    if (host && lib) for (const t of [...lib.ctx.store.tabs] as WebContents[]) if (!t.isDestroyed() && t.getURL().startsWith(`chrome-extension://${id}/`)) host.close(t)
    if (loaded(id)) s!.extensions.removeExtension(id)
  }
  const off = (k: Kept, note: WebExt['note']) => { k.on = false; k.note = note; stop(k.id) }

  // Loads what was on. A failure turns that one off and says so.
  function begin(session: Session): Promise<void> {
    s = session
    return started ??= (async () => {
      for (const k of saved.list.filter((x) => x.on)) try {
        const now = accessOf(read(k.path))
        // Files in a chosen folder can change after they were agreed to.
        if (wider(k.access, now)) off(k, 'more')
        else await start(k)
      } catch { off(k, 'broken') }
      if (saved.list.length) { save(); tell() }
    })()
  }

  async function fetched(query: string): Promise<Response> {
    const url = `${deps.store ?? STORE}?${query}&os=mac&arch=${process.arch === 'arm64' ? 'arm64' : 'x86-64'}&prod=chromecrx&prodchannel=stable&prodversion=${chrome}&acceptformat=crx3`
    return s!.fetch(url, { signal: AbortSignal.timeout(90_000), credentials: 'omit', bypassCustomProtocolHandlers: true })
  }
  async function download(id: string): Promise<string> {
    const r = await fetched(`response=redirect&x=${encodeURIComponent(`id=${id}&uc`)}`).catch(() => { throw new Error('Could not reach the Chrome Web Store.') })
    if (!r.ok || r.status === 204) throw new Error('The Chrome Web Store has no version of this for Thunder’s browser.')
    if (Number(r.headers.get('content-length') ?? 0) > BIGGEST) throw new Error('This extension is too large.')
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > BIGGEST) throw new Error('This extension is too large.')
      parts.push(part)
    }
    const path = fresh(id)
    try { unpack(Buffer.concat(parts), id, path, !deps.store) } catch (e) { drop(path); throw e }
    return path
  }

  // Forgets what was offered, but never the files of one that is here.
  function letGo(): void {
    if (offer && !saved.list.some((k) => k.path === offer!.path || k.next?.path === offer!.path)) drop(offer.path)
    offer = null
  }
  function consider(id: string, path: string, from: Kept['from']): void {
    const m = read(path)
    letGo()
    offer = { id, path, from, name: words(path, m, m.name).slice(0, 80) || 'Unnamed', version: String(m.version ?? ''), icon: iconOf(path, m), access: accessOf(m), have: saved.list.some((k) => k.id === id) }
  }

  // Once a day, as Chrome does. A version that asks for more waits for a yes.
  async function renew(force = false): Promise<void> {
    if (!s || !force && Date.now() - saved.checked < DAY) return
    const mine = saved.list.filter((k) => k.from === 'store')
    if (!mine.length) return
    for (const k of mine) try {
      const r = await fetched(`response=updatecheck&x=${encodeURIComponent(`id=${k.id}&v=${k.version}&uc`)}`)
      if (!r.ok) continue
      const text = await r.text()
      // Taken out of the store, often because it did harm.
      if (/<app\b[^>]*status="error-unknownApplication"/.test(text)) { if (k.note !== 'gone') off(k, 'gone'); continue }
      const version = /<updatecheck\b[^>]*\bversion="([\d.]+)"/.exec(text)?.[1]
      if (!version || !newer(version, k.next?.version ?? k.version)) continue
      const path = await download(k.id)
      const m = read(path)
      if (!newer(String(m.version), k.version) || !saved.list.includes(k)) { drop(path); continue }
      if (k.next) drop(k.next.path)
      k.next = { version: String(m.version), path }
      if (wider(k.access, accessOf(m))) k.note = 'more'
      else await swap(k)
    } catch { /* The version that is here goes on. */ }
    saved.checked = Date.now()
    save()
    tell()
  }
  async function swap(k: Kept): Promise<void> {
    const { path: before, next } = k
    const m = read(next!.path)
    const now: Kept = { ...k, path: next!.path, version: next!.version, access: accessOf(m), name: words(next!.path, m, m.name).slice(0, 80), next: undefined }
    stop(k.id)
    if (k.on) try { await start(now) } catch {
      // A version that does not load is let go, and the one that was here goes on.
      stop(k.id)
      drop(next!.path)
      k.next = undefined
      await start(k).catch(() => off(k, 'broken'))
      return
    }
    Object.assign(k, now)
    if (before !== k.path) drop(before)
  }

  async function act(a: WebExtAction): Promise<WebExtState> {
    if (a.kind === 'list') return state()
    if (busy) throw new Error('One moment, still working on the last one.')
    // Read by whoever is signed in to this window; models have no way to this.
    const work = async (go: () => Promise<void>) => { busy = true; deps.send('web-exts', state()); try { await go() } finally { busy = false; tell() } }
    switch (a.kind) {
      case 'look': {
        const id = storeId(a.url) ?? (EXTENSION_ID.test(a.url) ? a.url : null)
        if (!id) throw new Error('Open an extension’s page in the Chrome Web Store first.')
        await work(async () => consider(id, await download(id), 'store'))
        break
      }
      case 'folder': {
        const picked = await deps.pickFolder()
        if (!picked) break
        const path = realpathSync(picked)
        const m = read(path)
        // Chromium names it by its key, or by where it is.
        consider(idOf(typeof m.key === 'string' ? Buffer.from(m.key, 'base64') : Buffer.from(path)), path, 'folder')
        break
      }
      case 'cancel': letGo(); break
      case 'add': {
        const o = offer
        if (!o) throw new Error('Choose an extension first.')
        if (o.access.never) throw new Error(o.access.never)
        // What is added is what was read out, even if the folder changed since.
        if (wider(o.access, accessOf(read(o.path)))) { offer = null; throw new Error('Its files changed while you were reading. Look at it again.') }
        await work(async () => {
          const old = saved.list.find((k) => k.id === o.id)
          stop(o.id)
          const k: Kept = { id: o.id, name: o.name, version: o.version, path: o.path, from: o.from, on: true, access: o.access, note: '', rules: old?.rules }
          try { await start(k) } catch (e) {
            // The one that was here goes on.
            stop(o.id)
            if (old?.on) await start(old).catch(() => off(old, 'broken'))
            throw e
          }
          if (old) { saved.list[saved.list.indexOf(old)] = k; for (const p of [old.path, old.next?.path]) if (p && p !== k.path) drop(p) } else saved.list.push(k)
          offer = null
          save()
        })
        break
      }
      case 'on': {
        const k = kept(a.id)
        if (a.on && wider(k.access, accessOf(read(k.path)))) { consider(k.id, k.path, k.from); break }
        await work(async () => {
          if (a.on) { await start(k); k.on = true; k.note = k.next ? 'more' : '' } else { k.on = false; stop(k.id) }
          save()
        })
        break
      }
      // Reads out a version, or a changed folder, that asks for more than before.
      case 'review': { const k = kept(a.id); consider(k.id, k.next?.path ?? k.path, k.from); break }
      case 'remove': {
        const k = kept(a.id)
        await work(async () => {
          const e = loaded(k.id)
          // What it kept goes with it.
          if (e) await Promise.race([inside(e, `(async () => { for (const go of [() => chrome.storage.local.clear(), async () => { const n = chrome.declarativeNetRequest; await n.updateEnabledRulesets({ disableRulesetIds: await n.getEnabledRulesets() }); await n.updateDynamicRules({ removeRuleIds: (await n.getDynamicRules()).map((r) => r.id) }) }]) try { await go() } catch {} })()`), new Promise((r) => setTimeout(r, 3000))])
          stop(k.id)
          await s?.clearStorageData({ origin: `chrome-extension://${k.id}` }).catch(() => {})
          if (s?.storagePath) rmSync(join(s.storagePath, 'Local Extension Settings', k.id), { recursive: true, force: true })
          saved.list.splice(saved.list.indexOf(k), 1)
          save()
          drop(join(deps.dir, k.id))
        })
        break
      }
      case 'options': {
        const m = loaded(a.id)?.manifest as Manifest | undefined
        const page = m?.options_page ?? m?.options_ui?.page
        if (page) host?.open(new URL(String(page), `chrome-extension://${a.id}/`).href, true)
        break
      }
      case 'press': {
        const tab = host && lib?.ctx.store.getActiveTabFromWindow(host.win) as WebContents | undefined
        if (!tab || !loaded(a.id)) throw new Error('Open a page first.')
        rules!.pressed(a.id, tab)
        lib.api.browserAction.activateClick({ eventType: 'click', extensionId: a.id, tabId: tab.id, anchorRect: a.at })
        break
      }
    }
    return state()
  }

  return {
    act, begin, renew,
    attach: (h: WebExtHost) => { host = h; meet() },
    detach: (h: WebExtHost) => { if (host === h) host = null },
    name: (url: string) => { const id = /^chrome-extension:\/\/([a-p]{32})\//.exec(url)?.[1]; return id ? loaded(id)?.name ?? 'Extension' : '' },
    // An extension's page may only move within itself.
    within: (from: string, to: string) => /^chrome-extension:\/\/[a-p]{32}\//.exec(from)?.[0] === /^chrome-extension:\/\/[a-p]{32}\//.exec(to)?.[0],
    track: (tab: WebContents) => { if (lib && host && !tab.isDestroyed()) lib.addTab(tab, host.win) },
    active: (tab: WebContents) => { if (lib && host && !tab.isDestroyed()) { lib.addTab(tab, host.win); lib.selectTab(tab); tell() } },
    menu: (tab: WebContents, params: ContextMenuParams): PageMenuItem[] => {
      if (!lib || !lib.ctx.store.tabs.has(tab)) return []
      const flat = (items: Electron.MenuItem[]): PageMenuItem[] => items.flatMap((i) => i.submenu ? flat(i.submenu.items) : i.type === 'separator' || !i.visible ? [] : [{ label: i.label.slice(0, 80), off: !i.enabled, run: () => i.click() }])
      return flat(lib.getContextMenuItems(tab, params)).slice(0, 12)
    }
  }
}
