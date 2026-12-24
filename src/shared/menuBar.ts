import type { EngineStatus, LimitWindow } from './types'

export type BarPlace = { to: 'app' | 'new-chat' | 'settings' } | { to: 'chat'; sessionId: string; planId?: string | null } | { to: 'review'; id: string }
export interface BarDia { mark: string; text: string; stop: string }

const NAME = { claude: 'Claude', codex: 'Codex' } as const
const fresh = (w: LimitWindow, now: number) => !w.resetsAt || w.resetsAt > now

// How much of a plan is left, by whichever of its limits is closest. Null when it is signed out or has no reading.
export function leftOf(st: EngineStatus, now = Date.now()): number | null {
  if (!st.signedIn) return null
  if (st.state === 'exhausted' && (!st.resetsAt || st.resetsAt > now)) return 0
  const list = st.windows.filter((w) => fresh(w, now))
  return list.length ? Math.max(0, Math.round(100 - Math.max(...list.map((w) => w.usedPercent)))) : null
}

export const lowest = (list: EngineStatus[], now = Date.now()): number | null =>
  list.reduce<number | null>((a, st) => { const n = leftOf(st, now); return n === null ? a : a === null ? n : Math.min(a, n) }, null)

export const barTitle = (dia: BarDia | null, asks: number, left: number | null, number: boolean): string =>
  [dia?.mark, asks ? `${asks} waiting` : '', number && left !== null ? `${left}%` : ''].filter(Boolean).join('  ')

export const barTip = (list: EngineStatus[], asks: number, dia: BarDia | null, now = Date.now()): string =>
  ['Thunder', ...list.flatMap((st) => { const n = leftOf(st, now); return n === null ? [] : [`${NAME[st.engine]}: ${n}% left`] }), ...(asks ? [`${asks === 1 ? '1 question' : `${asks} questions`} waiting`] : []), ...(dia ? [dia.text] : [])].join('\n')

// The bolt from Thunder's own icon, in a square of 1.
const BOLT = [[0.64, 0.02], [0.5, 0.4], [0.86, 0.36], [0.36, 0.98], [0.46, 0.6], [0.12, 0.65]]
const inside = (x: number, y: number) => {
  let hit = false
  for (let i = 0, j = BOLT.length - 1; i < BOLT.length; j = i++) {
    const [xi, yi] = BOLT[i]!, [xj, yj] = BOLT[j]!
    if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) hit = !hit
  }
  return hit
}
// Pixels for macOS to colour itself: solid up to what is left, faint above it. Full when nothing is known.
export function boltPixels(size: number, left: number | null): Buffer {
  const out = Buffer.alloc(size * size * 4), top = 1 - (left ?? 100) / 100, n = 4
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let sum = 0
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const px = (x + (a + 0.5) / n) / size, py = (y + (b + 0.5) / n) / size
      if (inside(px, py)) sum += (py - 0.02) / 0.96 >= top ? 1 : 0.38
    }
    out[(y * size + x) * 4 + 3] = Math.round((sum / (n * n)) * 255)
  }
  return out
}
