import { createContext, useContext } from 'react'
import type { ReviewConfig } from '../../../core/codereview'
import type { PrThread } from '../../../core/codereview'
import type { LostPart } from './Lost'
import type { Isle, Leaf } from './model'

export type Pane = '' | 'main' | 'setup' | 'know' | 'send'
export interface Spot { file: string; line: number | null; id?: string }
export interface Since { files: string[]; lines: number; answered: string[] }
export interface Room {
  isle: Isle | null
  isles: Isle[]
  me: string
  leaves: Leaf[]
  threads: PrThread[]
  since: Since | null
  lost: { diff: LostPart; rest: LostPart[]; open: LostPart }
  cfg: ReviewConfig
  setCfg: (patch: Partial<ReviewConfig>) => void
  putCfg: (cfg: ReviewConfig | null) => void
  seen: (path: string) => number
  see: (path: string, value: number) => void
  shown: Set<string>
  showFix: (id: string) => void
  go: (spot: Spot) => void
  open: (key: string) => void
  pane: (pane: Pane) => void
  shut: () => void
  start: (urls: string[], asks: string[]) => void
  again: (onlyNew?: boolean) => void
  walk: () => void
  refresh: () => void
}
export const RoomContext = createContext<Room | null>(null)
export const useRoom = () => useContext(RoomContext)!
