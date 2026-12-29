// What a Chrome extension asks for, in plain words, and what of it Thunder's browser cannot do.

export type ExtCan = 'see' | 'cookies' | 'net' | 'apps' | 'copied' | 'press'
export interface ExtAccess { sites: string[]; can: ExtCan[]; wont: string[]; never: string }
export interface WebExt {
  id: string
  name: string
  version: string
  icon: string
  on: boolean
  from: 'store' | 'folder'
  access: ExtAccess
  // Its button does something, and it has a page of options.
  button: boolean
  options: boolean
  badge: string
  // Why it is off, or what it waits for.
  note: '' | 'gone' | 'more' | 'broken'
}
// One that was fetched and read, and waits for a yes. Nothing in it has run.
export interface ExtOffer { id: string; name: string; version: string; icon: string; access: ExtAccess; from: 'store' | 'folder'; have: boolean }
export interface WebExtState { list: WebExt[]; offer: ExtOffer | null; busy: boolean }
export type WebExtAction =
  | { kind: 'list' | 'folder' | 'add' | 'cancel' }
  | { kind: 'look'; url: string }
  | { kind: 'on'; id: string; on: boolean }
  | { kind: 'remove' | 'options' | 'review'; id: string }
  | { kind: 'press'; id: string; at: { x: number; y: number; width: number; height: number } }

export type Manifest = Record<string, any>
export const EVERY = '<all_urls>'
const STORE = /^https:\/\/(?:chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail)\/(?:[^/?#]+\/)?([a-p]{32})(?:[/?#]|$)/
export const storeId = (url: string): string | null => STORE.exec(url)?.[1] ?? null

const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
const pattern = (p: string) => p === EVERY || p.includes('://')
const everywhere = (p: string) => p === EVERY || /^(\*|https?):\/\/\*(:\*)?\//.test(p)

export const hostsOf = (m: Manifest): string[] => [...list(m.host_permissions), ...list(m.permissions).filter(pattern)]

// Whether a match pattern, such as *://*.example.com/*, covers an address. Paths are left out, as Chrome does for access.
export function covers(p: string, url: string): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (!/^https?:$/.test(u.protocol)) return false
  if (p === EVERY) return true
  const m = /^(\*|https?):\/\/(\*|(?:\*\.)?[^/*:]+)(?::(\*|\d+))?(?:\/|$)/i.exec(p)
  if (!m || m[1] !== '*' && `${m[1]!.toLowerCase()}:` !== u.protocol) return false
  if (m[3] && m[3] !== '*' && m[3] !== (u.port || (u.protocol === 'https:' ? '443' : '80'))) return false
  const host = m[2]!.toLowerCase()
  return host === '*' || (host.startsWith('*.') ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host)
}

const WONT: [RegExp, string][] = [
  [/^sidePanel$/, 'Side panel'],
  [/^(bookmarks|history|sessions|topSites|readingList)$/, 'Bookmarks and history'],
  [/^downloads/, 'Downloads'],
  [/^identity/, 'Google sign-in'],
  [/^(tabCapture|desktopCapture|pageCapture)$/, 'Recording the screen'],
  [/^(tabGroups|management|browsingData|contentSettings|privacy|fontSettings)$/, 'Browser settings']
]

export function accessOf(m: Manifest): ExtAccess {
  const asks = list(m.permissions).filter((p) => !pattern(p))
  const scripts = (Array.isArray(m.content_scripts) ? m.content_scripts : []).flatMap((c: Manifest) => list(c?.matches))
  const all = [...new Set([...hostsOf(m), ...scripts])]
  const web = all.filter((p) => !/^(file|ftp|chrome[\w-]*):/.test(p))
  const sites = web.some(everywhere) ? [EVERY] : [...new Set(web.map((p) => /^[^:]+:\/\/(?:\*\.)?([^/:]+)/.exec(p)?.[1]?.toLowerCase() ?? p))].sort()
  const has = (...names: string[]) => names.some((n) => asks.includes(n))
  const can: ExtCan[] = []
  if (has('tabs', 'webNavigation', 'webRequest')) can.push('see')
  if (has('cookies')) can.push('cookies')
  if (has('webRequest', 'declarativeNetRequest', 'declarativeNetRequestWithHostAccess')) can.push('net')
  if (has('nativeMessaging')) can.push('apps')
  if (has('clipboardRead')) can.push('copied')
  if (has('activeTab') && !sites.length) can.push('press')
  const wont = new Set<string>()
  for (const [re, words] of WONT) if (asks.some((p) => re.test(p))) wont.add(words)
  if (m.commands) wont.add('Keyboard shortcuts')
  if (m.omnibox) wont.add('Words in the address bar')
  if (m.chrome_url_overrides) wont.add('Its new tab page')
  if (has('activeTab') && !sites.includes(EVERY)) wont.add('Changing a page only when you press it')
  if (list(m.optional_permissions).length || list(m.optional_host_permissions).length) wont.add('Asking for more access later')
  const never = m.theme ? 'Themes change Chrome’s own look, so they can’t work here.'
    : m.app ? 'This is a Chrome app, not an extension.'
      : has('proxy', 'vpnProvider') ? 'It needs to route your traffic, as a VPN does. Thunder can’t do that, so it would not protect you.'
        : has('debugger') ? 'It needs to control the whole browser, which Thunder does not allow.' : ''
  return { sites, can, wont: [...wont], never }
}

// Whether the second asks for something the first did not.
export function wider(before: ExtAccess, after: ExtAccess): boolean {
  const every = before.sites.includes(EVERY)
  const held = (s: string) => every || before.sites.some((b) => b === s || s.endsWith(`.${b}`))
  return after.can.some((c) => c !== 'press' && !before.can.includes(c)) || after.sites.some((s) => !held(s)) || !!after.never && !before.never
}

export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 4; i++) if ((x![i] || 0) !== (y![i] || 0)) return (x![i] || 0) > (y![i] || 0)
  return false
}
