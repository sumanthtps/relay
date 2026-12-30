import type { Need } from './sidebar'
import type { Session } from './types'

// While it is set, Thunder keeps its questions to itself. `later` is what was put off before it began.
export interface Focus { since: number; until: number | null; later: Record<string, number>; missed: string[] }
export interface FocusOver { byHand: boolean; waiting: number; finished: number; missed: string[] }

export const FOCUS_FOR = [30, 60, 120]
export const focusName = (minutes: number): string => minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const focusLine = (f: Focus, held: number): string => [f.until ? `Focus until ${clock(f.until)}` : 'Focus time', held ? `${held} held` : ''].filter(Boolean).join(' · ')

const isDia = (s: Pick<Session, 'title' | 'projectId'> | null | undefined) => !!s && !s.projectId && s.title.startsWith('Dia · ')
// Dia works in front of the person, so what she asks is part of what they are doing.
export const holds = (f: Focus | null, n: Pick<Need, 'source'>): boolean => !!f && n.source !== 'dia'
export const holdsSession = (f: Focus | null, s: Pick<Session, 'title' | 'projectId'> | null | undefined): boolean => !!f && !isDia(s)

const things = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
export function overLine(o: Pick<FocusOver, 'waiting' | 'finished' | 'missed'>): string {
  const main = [o.waiting && `${things(o.waiting, 'thing')} ${o.waiting === 1 ? 'needs' : 'need'} you`, o.finished && `${things(o.finished, 'thread')} finished`].filter(Boolean).join(', ')
  return [main && `${main}.`, ...o.missed].filter(Boolean).join('\n') || 'Nothing came up.'
}
