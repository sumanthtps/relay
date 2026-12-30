import { artifactType, suggested } from './artifacts'
import type { ArtifactItem, EngineId, Touch } from './types'

export type Kind = 'Pages' | 'Slides' | 'Sheets' | 'Images' | 'Sites' | 'Video' | 'Audio' | 'Code' | 'File'
// What the kinds are called on the page. The first five have a shelf of their own.
export const KINDS: Record<Kind, { many: string; one: string }> = {
  Pages: { many: 'Documents', one: 'Document' },
  Slides: { many: 'Slides', one: 'Slides' },
  Sheets: { many: 'Sheets', one: 'Sheet' },
  Images: { many: 'Images', one: 'Image' },
  Sites: { many: 'Websites', one: 'Website' },
  Video: { many: 'Video', one: 'Video' },
  Audio: { many: 'Audio', one: 'Audio' },
  Code: { many: 'Code', one: 'Code' },
  File: { many: 'Other', one: 'File' }
}
export const SHELVES: Kind[] = ['Pages', 'Slides', 'Sheets', 'Images', 'Sites', 'Video', 'Audio']
export const kindOf = (path: string): Kind => artifactType(path)
export const nameOf = (path: string): string => path.split('/').pop() || path

export interface ShelfFile extends ArtifactItem {
  kind2: Kind
  finished: boolean
  engines: EngineId[]
  story: Touch[]
}

// One file is one cover, whoever worked on it. Its story keeps every chat that touched it.
export function collapse(items: ArtifactItem[]): ShelfFile[] {
  const by = new Map<string, ShelfFile>()
  for (const item of [...items].sort((a, b) => b.at - a.at)) {
    const own: Touch[] = item.story?.length ? item.story : [{ engine: item.engine, sessionId: item.sessionId, title: item.sessionTitle, at: item.at, native: item.native }]
    const had = by.get(item.path)
    if (!had) {
      by.set(item.path, { ...item, kind2: kindOf(item.path), finished: suggested(item), engines: [item.engine], story: own })
      continue
    }
    if (!had.engines.includes(item.engine)) had.engines.push(item.engine)
    had.imported ||= item.imported
    had.finished ||= suggested(item)
    had.diff ??= item.diff
    had.projectId ??= item.projectId
    had.story = [...had.story, ...own.filter((t) => !had.story.some((x) => x.engine === t.engine && x.sessionId === t.sessionId))].sort((a, b) => b.at - a.at)
  }
  return [...by.values()]
}

export interface OwnShelf { id: string; name: string; paths: string[] }
export interface ShelfState { kept: string[]; shelves: OwnShelf[] }
export const noShelves: ShelfState = { kept: [], shelves: [] }

// Whatever was stored or sent, what comes out can be shown.
export function readShelves(value: unknown): ShelfState {
  const v = value as Partial<ShelfState> | null
  const paths = (list: unknown) => Array.isArray(list) ? [...new Set(list.filter((p): p is string => typeof p === 'string' && p.startsWith('/')))].slice(0, 2000) : []
  const seen = new Set<string>()
  return {
    kept: paths(v?.kept),
    shelves: (Array.isArray(v?.shelves) ? v.shelves : []).flatMap((s) => {
      const name = typeof s?.name === 'string' ? s.name.trim().slice(0, 40) : ''
      if (!name || typeof s.id !== 'string' || seen.has(s.id)) return []
      seen.add(s.id)
      return [{ id: s.id, name, paths: paths(s.paths) }]
    }).slice(0, 50)
  }
}

export const put = (list: string[], paths: string[], on: boolean): string[] => on ? [...new Set([...list, ...paths])] : list.filter((p) => !paths.includes(p))

export const words = (query: string): string[] => query.trim().toLowerCase().split(/\s+/).filter(Boolean)

// The first line with the most of the words, cut around the first of them. Null when a word is nowhere in the text.
export function lineWith(text: string, find: string[]): string | null {
  if (!find.length) return null
  const low = text.toLowerCase()
  if (!find.every((w) => low.includes(w))) return null
  let best = '', most = 0
  for (const line of text.split('\n')) {
    const l = line.toLowerCase(), n = find.filter((w) => l.includes(w)).length
    if (n > most) { best = line; most = n; if (n === find.length) break }
  }
  const flat = best.trim().replace(/\s+/g, ' ')
  const at = Math.min(...find.map((w) => flat.toLowerCase().indexOf(w)).filter((i) => i >= 0), Infinity)
  const from = at === Infinity || at < 50 ? 0 : at - 40
  return `${from ? '…' : ''}${flat.slice(from, from + 140)}${flat.length > from + 140 ? '…' : ''}`
}

export const dayStart = (at: number): number => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime() }

// How much was made on each of the last days, the newest last.
export function dayCounts(times: number[], now: number, days: number): { at: number; n: number }[] {
  const count = new Map<number, number>()
  for (const t of times) count.set(dayStart(t), (count.get(dayStart(t)) ?? 0) + 1)
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - (days - 1 - i))
    return { at: d.getTime(), n: count.get(d.getTime()) ?? 0 }
  })
}
