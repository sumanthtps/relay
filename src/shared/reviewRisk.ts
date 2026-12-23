import { splitDiffByFile } from './reviewDiff'

export type FileKind = 'risky' | 'normal' | 'test' | 'quiet'
export interface FileRisk { path: string; kind: FileKind; score: number; why: string; order: number; added?: number; removed?: number }

const QUIET = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|[^/]+\.lock|[^/]+\.min\.(js|css)|[^/]+\.snap|[^/]+\.map)$|(^|\/)(dist|vendor|node_modules|__snapshots__|generated)\//i
const DOCS = /\.(md|mdx|txt|rst|png|jpe?g|gif|svg|ico|webp|pdf)$/i
const TEST = /(^|\/)(tests?|__tests__|spec|e2e|fixtures)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.go$/i

const PATHS: [RegExp, number, string][] = [
  [/auth|login|session|permission|policy|access|token|secret|crypt|password/i, 4, 'Decides who gets in.'],
  [/pay|refund|billing|invoice|checkout|ledger|price|money|tax/i, 4, 'Handles money.'],
  [/migrat|schema|\.sql$/i, 3, 'Changes stored data.'],
  [/(^|\/)(\.github|docker|k8s|terraform|infra|deploy)|dockerfile|\.tf$/i, 3, 'Changes how it is built or deployed.'],
  [/queue|worker|job|cron|retry|lock|concurren/i, 2, 'Runs in the background.'],
  [/route|controller|handler|endpoint|api\//i, 2, 'Answers requests.']
]
const CODE: [RegExp, number, string][] = [
  [/\b(exec|execFile|spawn|eval|innerHTML|dangerouslySetInnerHTML|child_process|subprocess|pickle|deserialize)\b/, 3, 'Runs or shows outside input.'],
  [/\b(DROP|TRUNCATE|DELETE\s+FROM|ALTER\s+TABLE)\b/i, 3, 'Changes stored data.'],
  [/\b(Promise\.all|setTimeout|setInterval|Mutex|goroutine|Thread|atomic|transaction)\b/, 2, 'Does several things at once.'],
  [/\b(catch|except|rescue|retry|rollback)\b/, 1, 'Changes how failures are handled.'],
  [/\b(fetch|axios|request|http\.)\b/, 1, 'Talks to another service.']
]

export function rateFiles(diff: string): FileRisk[] {
  const files = splitDiffByFile(diff).map(({ path, diff, added, removed, status }) => {
    if (QUIET.test(path)) return { path, kind: 'quiet' as const, score: 0, why: 'Generated.', added, removed }
    if (DOCS.test(path)) return { path, kind: 'quiet' as const, score: 0, why: 'Words and pictures.', added, removed }
    if (TEST.test(path)) return { path, kind: 'test' as const, score: 1, why: 'The tests.', added, removed }
    const changed = diff.split('\n').filter((line) => /^[+-](?![+-]{2} )/.test(line)).join('\n')
    const hits = [...PATHS.filter(([re]) => re.test(path)), ...CODE.filter(([re]) => re.test(changed))].sort((a, b) => b[1] - a[1])
    const size = added + removed
    const score = hits.slice(0, 3).reduce((sum, [, points]) => sum + points, 0) + (size > 200 ? 3 : size > 60 ? 2 : size > 15 ? 1 : 0) + (status === 'deleted' ? 1 : 0)
    const why = hits[0]?.[2] ?? (status === 'added' ? 'A new file.' : status === 'deleted' ? 'Removed.' : size > 60 ? 'A large change.' : size < 4 ? 'A small change.' : 'Uses the change.')
    return { path, kind: score >= 3 ? 'risky' as const : 'normal' as const, score, why, added, removed }
  })
  const rank = { risky: 0, normal: 1, test: 2, quiet: 3 }
  const sorted = [...files].sort((a, b) => rank[a.kind] - rank[b.kind] || b.score - a.score || a.path.localeCompare(b.path))
  return files.map((file) => ({ ...file, order: sorted.indexOf(file) }))
}

export const byReadingOrder = <T extends { order: number }>(files: T[]) => [...files].sort((a, b) => a.order - b.order)

export function pickFiles(diff: string, keep: (path: string) => boolean): string {
  return splitDiffByFile(diff).filter((file) => keep(file.path)).map((file) => file.diff).join('')
}

// Pull requests that define something others use should merge first.
export function mergeOrder(diffs: { key: string; diff: string }[]): string[] {
  const names = diffs.map(({ diff }) => {
    const added = diff.split('\n').filter((line) => /^\+(?!\+\+ )/.test(line)).join('\n')
    const defined = new Set([...added.matchAll(/\b(?:function|class|interface|type|const|def|func|fn|struct|enum)\s+([A-Za-z_]\w{3,})/g)].map((m) => m[1]!))
    const used = new Set(added.match(/\b[A-Za-z_]\w{3,}\b/g) ?? [])
    return { defined, used }
  })
  const needs = diffs.map((_, i) => new Set(diffs.flatMap((_, j) => i !== j && [...names[j]!.defined].some((name) => names[i]!.used.has(name) && !names[i]!.defined.has(name)) ? [j] : [])))
  const left = new Set(diffs.map((_, i) => i))
  const out: string[] = []
  while (left.size) {
    const next = [...left].find((i) => [...needs[i]!].every((j) => !left.has(j))) ?? [...left][0]!
    left.delete(next)
    out.push(diffs[next]!.key)
  }
  return out
}
