import { pickFiles, type FileRisk } from '../shared/reviewRisk'
import { planParts, PART_SIZE, type ReviewPart } from '../shared/reviewParts'

export interface TeamMember { index: number; light: boolean }
export interface Reading { at: number; by: number; paths: string[]; diff: string; first: boolean }

const SMALL = 20_000

// Every part has one reader who answers for it. Lighter models take the tests and docs, so the stronger ones can spend their reading on code.
export function planTeam(diff: string, files: FileRisk[], team: TeamMember[], lead: number, onlyLeadReadsAll: boolean, max = PART_SIZE): { parts: ReviewPart[]; readings: Reading[]; left: string[] } {
  const leadFirst = (a: number, b: number) => Number(b === lead) - Number(a === lead)
  const everyone = team.map((m) => m.index).sort(leadFirst)
  const strong = everyone.filter((i) => !team.find((m) => m.index === i)!.light), light = everyone.filter((i) => !strong.includes(i))
  const main = strong.length ? strong : light
  const split = strong.length > 0 && light.length > 0 && diff.length > SMALL
  const { parts, left } = planParts(diff, files, { max, split })
  const codeParts = parts.filter((p) => p.code).length
  const first = parts.map((part, at): Reading => ({ at, by: split && !part.code ? light[(at - codeParts) % light.length]! : main[at % main.length]!, paths: part.paths, diff: part.diff, first: true }))
  const top = parts[0], again: Reading[] = []
  if (top) {
    // A change that fits in one go is read by everyone. In a bigger one, only the riskiest part gets a second look.
    const others = (parts.length === 1 ? everyone : codeParts === 1 ? main : codeParts ? main.slice(0, 2) : []).filter((i) => i !== first[0]!.by)
    const risky = new Set(files.filter((f) => f.kind === 'risky').map((f) => f.path))
    const paths = onlyLeadReadsAll ? top.paths.filter((p) => risky.has(p)) : top.paths
    if (paths.length) for (const by of others) again.push({ at: 0, by, paths, diff: paths === top.paths ? top.diff : pickFiles(top.diff, (p) => risky.has(p)), first: false })
  }
  return { parts, readings: [...first, ...again], left }
}
