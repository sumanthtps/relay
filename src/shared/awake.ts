import type { Settings } from './types'

export const shouldStayAwake = (when: Settings['keepAwake'], working: boolean, onBattery: boolean) =>
  working && (when === 'always' || (when === 'power' && !onBattery))
