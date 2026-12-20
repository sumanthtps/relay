import type { CodeReview } from '../core/codereview'

export type GuidanceKind = 'instruction' | 'memory'
export type MemoryOrigin = 'relay' | 'custom'

export interface ReviewGuidanceEntry {
  id: string
  text: string
  scope: string
  area?: 'frontend' | 'backend'
  on: boolean
  title?: string
  origin?: MemoryOrigin
  archived?: boolean
  source?: { reviewId: string; label: string; file?: string; url?: string }
}

export type GuidanceChange =
  | { action: 'save'; entries: ReviewGuidanceEntry[] }
  | { action: 'state'; id: string; on?: boolean; archived?: boolean }
  | { action: 'move'; id: string; direction: -1 | 1 }

export function instructionsFor(cfg: { instructions: string; instructionEntries?: ReviewGuidanceEntry[] }): ReviewGuidanceEntry[] {
  const text = cfg.instructions?.trim()
  const entries = cfg.instructionEntries ?? []
  return text && !entries.some((entry) => entry.id === 'legacy-instructions')
    ? [{ id: 'legacy-instructions', title: 'Existing instructions', text, scope: '', on: true }, ...entries]
    : entries
}

export function scopeMatches(scope: string, targets: string[]) {
  if (!scope) return true
  return targets.some((target) => scope.startsWith('/') ? target === scope : target.toLowerCase() === scope.toLowerCase())
}

export function guidanceKey(entry: Pick<ReviewGuidanceEntry, 'scope' | 'area' | 'text'>) {
  const scope = entry.scope.trim()
  return JSON.stringify([scope.startsWith('/') ? scope : scope.toLowerCase(), entry.area || '', entry.text.trim().replace(/\s+/g, ' ').toLowerCase()])
}

export function guidanceTitle(entry: ReviewGuidanceEntry) {
  return entry.title?.trim() || entry.text.trim().split('\n')[0]!.slice(0, 90)
}

export function validGuidanceScope(scope: string) {
  return !scope || /^(?:[\w.-]+\/[\w.-]+|\/.+)$/.test(scope)
}

export function reviewLessons(review: CodeReview): ReviewGuidanceEntry[] {
  if (review.status !== 'done' || !review.history) return []
  const { checks, sources } = review.history
  return (checks ?? []).flatMap(({ sourceId, file, check }, index) => {
    const source = sources[sourceId - 1]
    if (!source || !check.trim()) return []
    return [{
      id: `lesson:${review.id}:${index}`, text: check, on: false, origin: 'relay',
      scope: review.local?.github || review.local?.cwd || source.repo,
      area: source.area === 'other' ? undefined : source.area,
      source: {
        reviewId: review.id, file,
        label: source.repo + (source.number ? '#' + source.number : ' · Local review'),
        url: source.url?.startsWith('https://github.com/') ? source.url : undefined
      }
    }]
  })
}
