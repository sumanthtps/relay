import type { DiffAnchor } from './reviewDiff'

export type ManualReviewComment = { id: string; body: string; prUrl?: string; path?: string; line?: number }

export function isManualFinding(finding: { authored?: 'human'; anchor?: DiffAnchor }) {
  return finding.authored === 'human' || !!finding.anchor
}
