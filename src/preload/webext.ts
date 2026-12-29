import { contextBridge } from 'electron'

// Runs inside a Chrome extension's own pages and background, before its code and before electron-chrome-extensions adds its features.
// Chrome offers the same features as chrome.* and browser.*; the library fills in only the first.
// Features with no counterpart here answer with nothing, so one of them does not stop the whole extension.
function fill() {
  const g = globalThis as any
  const chrome = g.chrome
  if (!chrome?.runtime?.id) return
  Object.defineProperty(g, 'browser', { value: chrome, configurable: true, writable: true })
  const manifest = chrome.runtime.getManifest?.() ?? {}
  const asked = new Set([...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? []), ...(manifest.omnibox ? ['omnibox'] : [])])
  const event = { addListener() {}, removeListener() {}, hasListener: () => false, hasListeners: () => false }
  for (const name of ['sidePanel', 'omnibox', 'fontSettings', 'bookmarks', 'history', 'sessions', 'search', 'tabGroups', 'readingList', 'tts', 'identity']) {
    if (!asked.has(name) || chrome[name]) continue
    const value = new Proxy({}, {
      get: (_t, key) => typeof key !== 'string' || key === 'then' ? undefined : /^on[A-Z]/.test(key) ? event : (...args: any[]) => {
        const back = args.at(-1)
        const none = /^(get|search|query)/.test(key) ? [] : undefined
        if (typeof back === 'function') back(none)
        return Promise.resolve(none)
      }
    })
    Object.defineProperty(chrome, name, { value, enumerable: true, configurable: true })
  }
}

if ((process.type as string) === 'service-worker' || globalThis.location?.href.startsWith('chrome-extension://')) {
  try { (contextBridge as any).executeInMainWorld({ func: fill }) } catch (e) { console.error(e) }
}
