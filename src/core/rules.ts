import { readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { alike, gist } from './repeats'
import type { EngineId } from '../shared/types'
import type { RuleIdea } from '../shared/rules'

const read = (path: string): string | null => { try { return statSync(path).size < 256 * 1024 ? readFileSync(path, 'utf8').trim() : null } catch { return null } }
const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b) } catch { return false } }

// Claude Code reads CLAUDE.md and Codex reads AGENTS.md. Each is pointed at the other's file, so rules are written once.
export function otherRules(folders: string[], engine: EngineId): string | null {
  const [own, other] = engine === 'claude' ? ['CLAUDE.md', 'AGENTS.md'] : ['AGENTS.md', 'CLAUDE.md']
  const base = folders[0]!
  const missed = folders.filter((f) => {
    const [mine, theirs] = [read(join(f, own)), read(join(f, other))]
    return !!theirs && theirs !== mine && !same(join(f, own), join(f, other)) && !(engine === 'claude' && mine?.includes(`@${other}`))
  }).map((f) => f === base ? other : relative(base, f).startsWith('..') ? join(f, other) : join(relative(base, f), other))
  return missed.length ? `This project's rules are shared by Claude and Codex. Also read and follow ${missed.join(' and ')} before you change anything. The user's own instructions come first.` : null
}

const CORRECTS = /\b(always|never|don['’]?t|do not|stop|instead|rather than|from now on|every time|should(n['’]?t| not)?|must(n['’]?t| not)?|only use|again)\b|^no\b|^use\b.*\bnot\b|\bnot\b.*\buse\b/i
const LEAD = /^(no|nope|ok(ay)?|hey|and|but|so|again|please|as i said|i (already )?(said|told you)( to)?|like i said|remember( to)?)\b[\s,.:!-]*/i

function corrections(text: string): string[] {
  if (text.length > 1200) return []
  return text.replace(/```[^]*?```/g, ' ').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 8 && s.length <= 200 && !s.endsWith('?') && CORRECTS.test(s))
}

function tidy(s: string): string {
  let out = s.replace(/^[-*\d.)\s]+/, '')
  for (let was = ''; was !== out;) { was = out; out = out.replace(LEAD, '') }
  out = out.replace(/[\s,]+(please|again|thanks)[.!]*$/i, '').replace(/[.!\s]+$/, '').trim()
  return out ? `${out[0]!.toUpperCase()}${out.slice(1)}.` : ''
}

// The same correction in two different messages could be a rule. Found on this Mac, without a model.
export function ruleIdeas(said: { text: string; at: number }[], rules: string, refused: string[][]): RuleIdea[] {
  const groups: { words: string[]; text: string; times: number; at: number }[] = []
  const known = rules.split(/\n|(?<=[.!?])\s+/).map(gist)
  for (const m of [...said].sort((a, b) => a.at - b.at)) {
    const seen = new Set<object>()
    for (const s of corrections(m.text)) {
      const words = gist(s)
      if (words.length < 2) continue
      const g = groups.find((x) => alike(x.words, words))
      if (!g) { const made = { words, text: s, times: 1, at: m.at }; groups.push(made); seen.add(made) }
      else if (!seen.has(g)) { seen.add(g); Object.assign(g, { words, text: s, times: g.times + 1, at: m.at }) }
    }
  }
  return groups.filter((g) => g.times >= 2 && ![...known, ...refused].some((k) => alike(k, g.words)) && tidy(g.text))
    .sort((a, b) => b.at - a.at).slice(0, 3).map((g) => ({ id: g.words.join(' '), text: tidy(g.text), times: g.times }))
}
