const kinds = ['point','move','click','double_click','right_click','drag','scroll','type','key','open_app','done','ask'] as const
type Kind = typeof kinds[number]
const positioned = new Set<Kind>(['point','move','click','double_click','right_click','drag','scroll'])
export type DiaReviewAction = { kind: Kind; x: number; y: number; x2?: number; y2?: number; value: string; explanation: string }
export type DiaReviewPoint = { x: number; y: number }
const ratio = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1
export const isPositioned = (kind: Kind) => positioned.has(kind)

export function parseDiaReviewAction(raw: unknown): DiaReviewAction {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Dia did not produce a reviewable action.')
  const p = raw as Record<string, unknown>
  const kind = kinds.find((k) => k === p.kind)
  const value = p.value === undefined ? '' : p.value
  if (!kind || typeof value !== 'string' || value.length > 1000 ||
      typeof p.explanation !== 'string' || !p.explanation.trim() || p.explanation.length > 1000) {
    throw Error('Dia did not produce a reviewable action.')
  }
  if (isPositioned(kind) && (!ratio(p.x) || !ratio(p.y))) throw Error('Dia could not locate the target. Try a closer view.')
  if (kind === 'drag' && (!ratio(p.x2) || !ratio(p.y2))) throw Error('Dia could not locate both ends of the drag.')
  if (['type','key','open_app','scroll'].includes(kind) && !value.trim()) throw Error('Dia did not specify what to do.')
  return {
    kind, x: ratio(p.x) ? p.x : 0.5, y: ratio(p.y) ? p.y : 0.5,
    ...(kind === 'drag' && ratio(p.x2) && ratio(p.y2) ? { x2:p.x2, y2:p.y2 } : {}),
    value, explanation:p.explanation.trim()
  }
}

export function parseDiaPoint(raw: unknown): DiaReviewPoint {
  if (!Array.isArray(raw) || raw.length !== 2 || raw.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    throw Error('Dia could not verify the target location.')
  }
  return { x:raw[0], y:raw[1] }
}

export function matchesDiaReview(proposal: { id: string; sender: number; share: AbortController; expires: number },
    id: string, sender: number | undefined, share: AbortController | undefined, now: number) {
  return proposal.id === id && sender === proposal.sender && share === proposal.share &&
    !proposal.share.signal.aborted && now <= proposal.expires
}
