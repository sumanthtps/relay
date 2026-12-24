import { useSyncExternalStore } from 'react'

// Which files have been read, kept for each revision of a pull request.
type Seen = Record<string, Record<string, number>>
const KEY = 'thunder:cr-seen'
let all: Seen = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Seen } catch { return {} } })()
const heard = new Set<() => void>()
let saving = 0

export const seenOf = (key: string, path: string) => all[key]?.[path] ?? 0
export function see(key: string, path: string, value: number) {
  if (seenOf(key, path) === value) return
  const { [key]: mine = {}, ...rest } = all
  all = Object.fromEntries([[key, { ...mine, [path]: value }] as const, ...Object.entries(rest)].slice(0, 80))
  for (const f of heard) f()
  clearTimeout(saving)
  saving = window.setTimeout(() => localStorage.setItem(KEY, JSON.stringify(all)), 400)
}
export const useSeen = () => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f) }, () => all)
