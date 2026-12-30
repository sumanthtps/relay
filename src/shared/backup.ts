export interface BackupInfo { version: string; at: number; chats: number; projects: number }
export interface BackupState {
  last: { at: number; file: string } | null
  error: string | null
  folder: string | null
  undo: boolean
  // Projects whose folder is not on this Mac.
  missing: { id: string; name: string; path: string }[]
}

const SECRET = /(?:^|[:_.-])(?:api[_-]?keys?|keys?|secrets?|tokens?|passwords?|credentials?|cipher(?:text)?|encrypted)(?:$|[:_.-])/i
const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
// Sign-ins and saved keys never go into a backup. A saved value goes whole when its name says it is one, else only that part of it.
export function withoutKeys(key: string, value: string): string | null {
  if (SECRET.test(words(key.split(':').slice(0, 2).join(':'))) && key !== 'tokensPerPercent') return null
  let hit = false
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (!v || typeof v !== 'object') return v
    return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
      if (typeof x === 'string' && x && /^(?:(?:.*-)?(?:api-key|secret|password|access-token|refresh-token|auth-token|bearer-token|credential|cipher(?:text)?|encrypted)|token|locked)$/i.test(words(k).replace(/_/g, '-'))) { hit = true; return [] }
      return [[k, walk(x)]]
    }))
  }
  try { const next = walk(JSON.parse(value)); return hit ? JSON.stringify(next) : value } catch { return value }
}

export const rewriteHome = (path: string, from: string, to: string) => path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path

const DAY = 86_400_000
export const backupDue = (every: 'off' | 'day' | 'week', last: number | null, now = Date.now()) =>
  every !== 'off' && (last === null || last > now || now - last >= (every === 'day' ? DAY : 7 * DAY))
