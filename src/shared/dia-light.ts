import type { DiaInk, DiaNote, DriverState } from '../core/dia/driver'

export type DiaLightState =
  | { phase: 'idle' | 'warming' | 'resting' }
  | DriverState
export interface DiaDrop { id: string; title: string; state: 'working' | 'needs' | 'done' | 'failed' }
export interface DiaLightEvent { state: DiaLightState; task: string; origin: { x: number; y: number }; drops: DiaDrop[]; talk: boolean; live: boolean; voice: boolean }
export type DiaMark = { kind: 'note'; id: string; note: DiaNote } | { kind: 'ink'; ink: DiaInk } | { kind: 'talk' }
export interface DiaRun {
  id: string; task: string; at: number; ms: number; ok: boolean; say: string; engine: string; model?: string
  steps: { app: string; say: string; held?: boolean }[]
  notes?: { title: string; text: string }[]
}
export interface DiaApp { id: string; name: string }
// blocked: apps on this Mac she must never see or touch.
export interface DiaPrefs { wake: boolean; talk: boolean; voice: boolean; blocked: DiaApp[] }
// Her voice is off until the user turns it on. She still listens, and her words show on screen.
export const diaPrefs: DiaPrefs = { wake: false, talk: false, voice: false, blocked: [] }
// Same rule as `avoided` in native/dia-hand.swift: an app, and the helpers that belong to it.
export const isBlocked = (blocked: DiaApp[], id: string): boolean => blocked.some((a) => id.toLowerCase() === a.id.toLowerCase() || id.toLowerCase().startsWith(a.id.toLowerCase() + '.'))
export const offLimits = (name: string): string => `${name} is on your list of apps I never touch, so I stopped. You can change the list in Settings, under Dia.`
