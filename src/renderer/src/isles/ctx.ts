import { createContext, useContext } from 'react'
import type { ReviewConfig } from '../../../core/codereview'
import type { PrThread } from '../../../core/codereview'
import type { PullCommit } from '../../../core/pullStanding'
import type { Score } from '../../../shared/reviewReport'
import type { LostPart } from './Lost'
import type { Isle, Leaf } from './model'

export type Pane = '' | 'main' | 'setup' | 'know' | 'send' | 'keys' | 'sets'
export interface Spot { file: string; line: number | null; id?: string }
export interface Since { files: string[]; lines: number; answered: string[] }
export interface Room {
  isle: Isle | null
  isles: Isle[]
  me: string
  leaves: Leaf[]
  diff: string
  commits: { value?: PullCommit[]; why?: string; busy: boolean; again: () => void }
  readCommit: (sha: string) => void
  only: boolean
  picks: string[]
  pick: (ids: string[]) => void
  scores: Map<string, Score>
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
