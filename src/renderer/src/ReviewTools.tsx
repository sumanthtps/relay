import type { CodeReview, ReviewComment } from '../../core/codereview'
import { api, safe, toast } from './store'

export function copyReviewText(text: string, feedback: string) {
  void safe(api.call('copyText', text)).then((result) => { if (result !== null) toast(feedback) })
}

export function findingLineLink(review: CodeReview, finding: ReviewComment, path: string) {
  if (review.local || !finding.line || finding.anchor?.side === 'LEFT' || !path) return null
  const targets = [review.pr, ...(review.related ?? [])]
  const key = (p: CodeReview['pr']) => `${p.repo}#${p.number}/`
  const target = targets.length === 1 ? targets[0] : targets.find((p) => path.startsWith(key(p)))
  if (!target?.commit) return null
  const file = targets.length === 1 ? path : path.slice(key(target).length)
  const location = file.split('/').map(encodeURIComponent).join('/')
  const lines = finding.anchor && finding.anchor.start !== finding.line ? `L${finding.anchor.start}-L${finding.line}` : `L${finding.line}`
  return `https://github.com/${target.owner}/${target.repo}/blob/${encodeURIComponent(target.commit)}/${location}#${lines}`
}

