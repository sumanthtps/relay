import type { ReviewComment } from '../core/codereview'
import type { Finding } from '../core/review'
import { isManualFinding } from './reviewNotes'

const severityStyle = {
  high: { icon: '🔴', label: 'High', priority: 'P1' },
  medium: { icon: '🟠', label: 'Medium', priority: 'P2' },
  low: { icon: '🔵', label: 'Low', priority: 'P3' }
} as const

type GitHubFinding = Finding & Pick<ReviewComment, 'anchor' | 'priority' | 'authored'>

function codeSpan(text: string) {
  const ticks = '`'.repeat(1 + Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length)))
  return text.includes('`') ? `${ticks} ${text} ${ticks}` : `${ticks}${text}${ticks}`
}

export function githubCommentBody(finding: GitHubFinding, showLocation = false): string {
  if (isManualFinding(finding)) {
    return showLocation && finding.file
      ? codeSpan(finding.file + (finding.line ? `:${finding.line}` : '')) + '\n\n' + finding.detail
      : finding.detail
  }
  const { icon, label, priority } = severityStyle[finding.severity]
  const title = finding.title.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  const location = showLocation ? ' · ' + codeSpan(finding.file + (finding.line ? `:${finding.line}` : '')) : ''
  return [
    `### ${title}`,
    `${icon} **${finding.priority ?? priority} · ${label}**${location}`,
    finding.detail.trim(),
    finding.suggestion?.trim() ? `**Suggested fix**\n\n${finding.suggestion.trim()}` : ''
  ].filter(Boolean).join('\n\n')
}

export function githubReviewBody(summary: string, additional: GitHubFinding[]): string {
  const findings = additional.filter((finding) => !isManualFinding(finding))
  const manual = additional.filter(isManualFinding)
  return [
    summary,
    ...(findings.length ? ['## Additional findings', ...findings.map((finding) => githubCommentBody(finding, true))] : []),
    ...(manual.length ? ['## Reviewer comments', ...manual.map((finding) => githubCommentBody(finding, true))] : [])
  ].filter(Boolean).join('\n\n')
}
