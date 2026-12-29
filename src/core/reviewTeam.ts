import { splitDiffByFile } from '../shared/reviewDiff'
import { pickFiles, type FileRisk } from '../shared/reviewRisk'
import type { Depth } from '../shared/reviewReport'
import { planParts, PART_SIZE, type ReviewPart } from '../shared/reviewParts'

export interface TeamMember { index: number; light: boolean }
export interface Reading { at: number; by: number; paths: string[]; diff: string; first: boolean }

const SMALL = 20_000

// Every part has one reader who answers for it. Lighter models take the tests and docs, so the stronger ones can spend their reading on code.
export function planTeam(diff: string, files: FileRisk[], team: TeamMember[], lead: number, onlyLeadReadsAll: boolean, max = PART_SIZE, depth: Depth = 'normal'): { parts: ReviewPart[]; readings: Reading[]; left: string[] } {
  const leadFirst = (a: number, b: number) => Number(b === lead) - Number(a === lead)
  const everyone = team.map((m) => m.index).sort(leadFirst)
  const strong = everyone.filter((i) => !team.find((m) => m.index === i)!.light), light = everyone.filter((i) => !strong.includes(i))
  const main = strong.length ? strong : light
  const split = strong.length > 0 && light.length > 0 && diff.length > SMALL
  // A light review leaves the tests and docs unread, and says so.
  const small = new Set(files.filter((f) => f.kind === 'test' || f.kind === 'quiet').map((f) => f.path)), skips = depth === 'light' && files.some((f) => !small.has(f.path))
  const plan = planParts(skips ? pickFiles(diff, (path) => !small.has(path)) : diff, files, { max, split })
  const parts = plan.parts, left = [...plan.left, ...(skips ? splitDiffByFile(diff).map((f) => f.path).filter((path) => small.has(path)) : [])]
  const codeParts = parts.filter((p) => p.code).length
  const first = parts.map((part, at): Reading => ({ at, by: split && !part.code ? light[(at - codeParts) % light.length]! : main[at % main.length]!, paths: part.paths, diff: part.diff, first: true }))
  const top = parts[0], again: Reading[] = [], deep = depth === 'deep'
  if (top) {
    // A change that fits in one go is read by everyone. In a bigger one, only the riskiest part gets a second look.
    const others = (parts.length === 1 ? everyone : codeParts === 1 || deep ? main : codeParts ? main.slice(0, 2) : []).filter((i) => i !== first[0]!.by)
    const risky = new Set(files.filter((f) => f.kind === 'risky').map((f) => f.path))
    const paths = onlyLeadReadsAll && !deep ? top.paths.filter((p) => risky.has(p)) : top.paths
    if (paths.length) for (const by of others) again.push({ at: 0, by, paths, diff: paths === top.paths ? top.diff : pickFiles(top.diff, (p) => risky.has(p)), first: false })
  }
  // A deep review has two readers for the rest of the code as well.
  if (deep) for (const x of first.slice(1, codeParts)) { const by = main.find((i) => i !== x.by) ?? light.find((i) => i !== x.by); if (by !== undefined) again.push({ ...x, by, first: false }) }
  return { parts, readings: [...first, ...again], left }
}

// A rough guess, from the size of the change and what one call costs before it reads anything.
const CALL = 14_000
export function guessTokens(plan: { parts: ReviewPart[]; readings: Reading[] }, depth: Depth): number {
  const reading = plan.readings.reduce((n, r) => n + CALL + r.diff.length / 3.3, 0), code = plan.parts.filter((p) => p.code).length
  return Math.round(reading + Math.min(depth === 'light' ? 2 : 5, code + (depth === 'light' ? 0 : 1)) * (CALL + 11_000))
}
