import { useCallback, useSyncExternalStore } from 'react'

const KEY = 'relay.river.read'
const CHANGED = 'relay:thread-read'
interface Read { since: number; at: Record<string, number> }

let raw: string | null = null
let read: Read = { since: 0, at: {} }

function current(): Read {
  const now = localStorage.getItem(KEY)
  if (now !== null && now === raw) return read
  try { read = JSON.parse(now!) as Read } catch { read = null! }
  if (!read?.since || !read.at) {
    // Work from before this was kept does not count as unread.
    read = { since: Date.now(), at: {} }
    localStorage.setItem(KEY, JSON.stringify(read))
  }
  raw = localStorage.getItem(KEY)
  return read
}

export function markRead(id: string): void {
  const { since, at } = current()
  const { [id]: _, ...rest } = at
  localStorage.setItem(KEY, JSON.stringify({ since, at: Object.fromEntries([...Object.entries(rest).slice(-499), [id, Date.now()]]) }))
  window.dispatchEvent(new Event(CHANGED))
}

const follow = (f: () => void) => {
  window.addEventListener(CHANGED, f)
  window.addEventListener('storage', f)
  return () => { window.removeEventListener(CHANGED, f); window.removeEventListener('storage', f) }
}

export function useUnread(): (id: string, news: number) => boolean {
  const { since, at } = useSyncExternalStore(follow, current)
  return useCallback((id, news) => news > (at[id] ?? since), [since, at])
}
