import type { SubtaskKind } from './types'

// The jobs on the Models page, and the kinds of step each one covers.
export const JOBS = [
  { id: 'quick', name: 'Quick questions', kinds: ['answer', 'summarize', 'extract', 'search_code'], hard: 1 },
  { id: 'edits', name: 'Everyday edits', kinds: ['edit_small', 'edit_multi', 'docs', 'test_write'], hard: 3 },
  { id: 'bugs', name: 'Hard bugs', kinds: ['debug_hard', 'refactor'], hard: 4 },
  { id: 'review', name: 'Reviews', kinds: ['review'], hard: 3 }
] as const satisfies { id: string; name: string; kinds: SubtaskKind[]; hard: number }[]
export type JobId = (typeof JOBS)[number]['id']
export interface JobModel { id: JobId; model: string; yours: boolean }
export const jobRule = (kind: SubtaskKind) => `job-${kind}`
