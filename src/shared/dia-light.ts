import type { DriverState } from '../core/dia/driver'

export type DiaLightState =
  | { phase: 'idle' | 'warming' }
  | DriverState
export interface DiaLightEvent { state: DiaLightState; task: string; origin: { x: number; y: number } }
export interface DiaRun { id: string; task: string; at: number; ms: number; ok: boolean; say: string; engine: string; steps: { app: string; say: string; held?: boolean }[] }
