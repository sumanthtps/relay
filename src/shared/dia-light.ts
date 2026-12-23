import type { DiaInk, DiaNote, DriverState } from '../core/dia/driver'
import type { EngineId } from './types'

export type DiaLightState =
  | { phase: 'idle' | 'warming' | 'resting' }
  | DriverState
export interface DiaDrop { id: string; title: string; state: 'working' | 'needs' | 'done' | 'failed' }
export interface DiaLightEvent { state: DiaLightState; task: string; origin: { x: number; y: number }; drops: DiaDrop[]; talk: boolean; live: boolean; voice: boolean }
export type DiaMark = { kind: 'note'; id: string; note: DiaNote } | { kind: 'ink'; ink: DiaInk } | { kind: 'talk' }
export interface DiaRun {
  id: string; task: string; at: number; ms: number; ok: boolean; say: string; engine: string
  steps: { app: string; say: string; held?: boolean }[]
  notes?: { title: string; text: string }[]
}
export interface DiaPrefs { wake: boolean; talk: boolean; voice: boolean; engine: 'auto' | EngineId }
// Her voice is off until the user turns it on. She still listens, and her words show on screen.
export const diaPrefs: DiaPrefs = { wake: false, talk: false, voice: false, engine: 'auto' }
