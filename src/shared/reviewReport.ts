import type { CodeReview, ReviewComment } from '../core/codereview'
import { isManualFinding } from './reviewNotes'

export const DEPTHS = { light: 'Light', normal: 'Normal', deep: 'Deep' } as const
export type Depth = keyof typeof DEPTHS

const about = (n: number) => n < 1000 ? 'less than 1k' : n < 100_000 ? `${Math.round(n / 1000)}k` : `${Math.round(n / 10_000) * 10}k`
export const tokens = (n: number) => `${about(n)} tokens`

// What a review took from each plan. Reused input counts for little, so it is left out.
export function planUse(r: CodeReview, engineOf: (model: string) => 'claude' | 'codex' | null): { engine: 'claude' | 'codex'; tokens: number }[] {
  const sum = { codex: 0, claude: 0 }
  for (const row of [...r.reviewers, r.consolidator]) {
    const engine = row?.usage && engineOf(row.model)
    if (engine) sum[engine] += row!.usage!.inputTokens + row!.usage!.cacheWriteTokens + row!.usage!.outputTokens
  }
  return (['codex', 'claude'] as const).filter((e) => sum[e]).map((engine) => ({ engine, tokens: sum[engine] }))
}

export interface Score { found: number; sent: number; dropped: number; fixed: number }
export function scores(reviews: CodeReview[]): Map<string, Score> {
  const all = new Map<string, ReviewComment>(), out = new Map<string, Score>()
  // A repeat review carries comments over, so the newest copy of each one counts.
  for (const r of [...reviews].sort((a, b) => a.createdAt - b.createdAt)) for (const c of r.comments) if (!isManualFinding(c)) all.set(c.id, c)
  for (const c of all.values()) for (const name of c.reviewers) {
    const s = out.get(name) ?? { found: 0, sent: 0, dropped: 0, fixed: 0 }
    s.found++
    if (c.published) s.sent++
    if (c.disposition === 'false-positive') s.dropped++
    if (c.fixedBy) s.fixed++
    out.set(name, s)
  }
  return out
}

// Text from code or people must not turn into other formatting.
const one = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim()
export function asMarkdown(r: CodeReview): string {
  const open = r.comments.filter((c) => !c.resolved && !c.fixedBy && c.disposition !== 'false-positive' && !c.aside)
  const line = (c: ReviewComment) => `- **${one(c.title)}** (${c.severity}), \`${c.file}${c.line ? `:${c.line}` : ''}\`${c.detail && c.detail !== c.title ? `\n  ${one(c.detail)}` : ''}${c.published ? `\n  ${c.published}` : ''}`
  const part = (title: string, rows: string[]) => rows.length ? `## ${title}\n\n${rows.join('\n')}` : ''
  return [
    `# ${one(r.pr.title)}`, r.pr.url, r.summary,
    part('Found', open.filter((c) => !c.unsettled).map(line)), part('Worth a look, not proven', open.filter((c) => c.unsettled).map(line)),
    part('Fixed since the last review', r.comments.filter((c) => c.fixedBy).map((c) => `- ${one(c.title)}: ${one(c.fixedBy!)}`)),
    part('Checks that do not hold', (r.checks ?? []).filter((c) => c.state === 'no').map((c) => `- ${one(c.text)}${c.note ? `: ${one(c.note)}` : ''}`)),
    part('Files no reviewer read', (r.files ?? []).filter((f) => !f.read && f.kind !== 'quiet' && r.reviewers.length).map((f) => `- \`${f.path}\``))
  ].filter(Boolean).join('\n\n') + '\n'
}

export const LATER = [['In 3 hours', 0], ['Tomorrow', 1], ['Next week', 7]] as const
export function laterAt(days: number, now = new Date()): number {
  if (!days) return now.getTime() + 3 * 3600e3
  const at = new Date(now)
  at.setHours(9, 0, 0, 0)
  // Next week means Monday.
  at.setDate(at.getDate() + (days === 7 ? (8 - at.getDay()) % 7 || 7 : days))
  return at.getTime()
}
