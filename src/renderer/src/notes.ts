import { getState, set } from './store'
import type { ThreadNote } from '../../shared/threadNotes'

const KEY = 'relay:thread-notes'

const load = (): Record<string, ThreadNote[]> => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} }
}
set({ notes: load() })
// Another window may be showing the same thread.
window.addEventListener('storage', (e) => { if (e.key === KEY) set({ notes: load() }) })

export const NO_NOTES: ThreadNote[] = []

export function saveNotes(planId: string, list: ThreadNote[]): void {
  const all = { ...getState().notes }
  if (list.length) all[planId] = list
  else delete all[planId]
  localStorage.setItem(KEY, JSON.stringify(all))
  set({ notes: all })
}
