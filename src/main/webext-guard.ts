import type { Extension, Session, WebContents } from 'electron'
import { covers, hostsOf, type Manifest } from '../shared/webext'

// electron-chrome-extensions answers any extension that asks, whatever its manifest says. This holds each one to what was agreed when it was added.

type Ev = { extension: Extension; sender: WebContents }
type Handler = { callback: (event: Ev, ...args: any[]) => unknown }
type Tab = { id: number; url?: string; title?: string; favIconUrl?: string; pendingUrl?: string }

const NEEDS: [RegExp, string][] = [
  [/^cookies\./, 'cookies'], [/^notifications\./, 'notifications'], [/^contextMenus\./, 'contextMenus'], [/^webNavigation\./, 'webNavigation'], [/^runtime\.(connect|send|disconnect)Native/, 'nativeMessaging']
]
const has = (e: Extension, name: string) => ((e.manifest as Manifest).permissions ?? []).includes(name)
export const sees = (e: Extension, url: string) => hostsOf(e.manifest as Manifest).some((p) => covers(p, url))
const cookieUrl = (c: { domain?: string; secure?: boolean; path?: string }) => `http${c.secure ? 's' : ''}://${(c.domain ?? '').replace(/^\./, '')}/`

// Its own pages, and the web. Never a file on this Mac.
export function mayOpen(e: Extension, url: unknown): boolean {
  if (url === undefined) return true
  try {
    const u = new URL(String(url), e.url)
    return /^https?:$/.test(u.protocol) || u.href.startsWith(e.url) || u.href === 'about:blank'
  } catch { return false }
}

export interface Guard { pressed: (id: string, tab: WebContents) => void }

export function guard(lib: any, s: Session): Guard {
  const { router, store } = lib.ctx as { router: any; store: any }
  const handlers = router.handlers as Map<string, Handler>
  // Pressing an extension's button shows it the address of that page, until the page goes to another site.
  const shown = new Map<string, { tab: number; origin: string }>()
  const origin = (url: string) => { try { return new URL(url).origin } catch { return '' } }
  const maySee = (e: Extension, t: Tab) => {
    const url = t.url ?? ''
    const g = shown.get(e.id)
    return has(e, 'tabs') || url.startsWith(e.url) || sees(e, url) || has(e, 'activeTab') && !!g && g.tab === t.id && g.origin === origin(url)
  }
  const tab = (e: Extension, t: any): any => {
    if (!t || typeof t !== 'object' || typeof t.id !== 'number' || maySee(e, t)) return t
    const { url: _u, title: _t, favIconUrl: _f, pendingUrl: _p, ...rest } = t
    return rest
  }
  const win = (e: Extension, w: any): any => w && Array.isArray(w.tabs) ? { ...w, tabs: w.tabs.map((t: any) => tab(e, t)) } : w
  const no = (e: Extension, what: string): never => { throw new Error(`${e.name} may not ${what}.`) }

  const wrap = (name: string, how: (e: Extension, args: any[], go: (...args: any[]) => Promise<any>) => unknown) => {
    const h = handlers.get(name)
    if (!h) return
    const { callback } = h
    h.callback = (event, ...args) => how(event.extension, args, async (...a) => callback(event, ...a))
  }
  for (const n of ['get', 'getCurrent', 'reload', 'goBack', 'goForward']) wrap(`tabs.${n}`, async (e, a, go) => tab(e, await go(...a)))
  wrap('tabs.getAllInWindow', async (e, a, go) => (await go(...a) ?? []).map((t: any) => tab(e, t)))
  wrap('tabs.query', async (e, [info, ...a], go) => {
    const out = await go(info, ...a) as Tab[]
    // Asking which tabs match an address would tell it the address.
    return (info?.url || info?.title ? out.filter((t) => maySee(e, t)) : out).map((t) => tab(e, t))
  })
  wrap('tabs.create', async (e, [d, ...a], go) => mayOpen(e, d?.url) ? tab(e, await go(d, ...a)) : no(e, 'open that address'))
  wrap('tabs.update', async (e, a, go) => mayOpen(e, a.find((x) => x && typeof x === 'object')?.url) ? tab(e, await go(...a)) : no(e, 'open that address'))
  wrap('tabs.insertCSS', async (e, [id, ...a], go) => { const t = store.getTabById(id); return t && sees(e, t.getURL()) ? go(id, ...a) : no(e, 'change that page') })
  for (const n of ['get', 'getCurrent', 'getLastFocused']) wrap(`windows.${n}`, async (e, a, go) => win(e, await go(...a)))
  wrap('windows.getAll', async (e, a, go) => (await go(...a)).map((w: any) => win(e, w)))
  wrap('windows.create', async (e, [d, ...a], go) => [d?.url].flat().every((u) => mayOpen(e, u)) ? win(e, await go(d ?? {}, ...a)) : no(e, 'open that address'))
  // The window is Thunder, not the extension's to move or close.
  const get = handlers.get('windows.get')!.callback
  handlers.get('windows.update')!.callback = (event, id) => get(event, id)
  handlers.get('windows.remove')!.callback = () => undefined
  for (const n of ['get', 'set', 'remove']) wrap(`cookies.${n}`, (e, [d, ...a], go) => sees(e, d?.url ?? '') ? go(d, ...a) : no(e, 'use cookies of that site'))
  wrap('cookies.getAll', async (e, a, go) => (await go(a[0] ?? {})).filter((c: any) => sees(e, cookieUrl(c))))
  for (const [re, need] of NEEDS) for (const name of handlers.keys()) if (re.test(name)) {
    const { callback } = handlers.get(name)!
    handlers.get(name)!.callback = (event, ...args) => has(event.extension, need) ? callback(event, ...args) : no(event.extension, `use ${need}`)
  }
  // For the library's own toolbar, which is not used here.
  for (const n of ['getState', 'activate', 'addObserver', 'removeObserver']) handlers.delete(`browserAction.${n}`)

  const send = router.sendEvent.bind(router)
  const told = (e: Extension, name: string, a: any[]): any[] | null => {
    if (name === 'cookies.onChanged') return has(e, 'cookies') && sees(e, cookieUrl(a[0]?.cookie ?? {})) ? a : null
    if (name === 'tabs.onUpdated') {
      if (maySee(e, a[2] ?? {})) return a
      const { url: _u, title: _t, favIconUrl: _f, ...change } = a[1] ?? {}
      return Object.keys(change).length ? [a[0], change, tab(e, a[2])] : null
    }
    if (name.startsWith('webNavigation.')) return has(e, 'webNavigation') ? a : null
    if (name.startsWith('windows.')) return a.map((w) => win(e, w))
    if (name === 'contextMenus.onClicked') return [a[0], tab(e, a[1])]
    if (name === 'tabs.onCreated' || name.endsWith('.onClicked')) return a.map((t) => tab(e, t))
    return a
  }
  router.sendEvent = (target: string | undefined, name: string, ...args: any[]) => {
    const ids = target ? [target] : [...new Set<string>((router.listeners.get(name) ?? []).map((l: { extensionId: string }) => l.extensionId))]
    for (const id of ids) {
      const e = s.extensions.getExtension(id)
      const out = e && told(e, name, args)
      if (out) send(id, name, ...out)
    }
  }
  return { pressed: (id, t) => shown.set(id, { tab: t.id, origin: origin(t.getURL()) }) }
}
