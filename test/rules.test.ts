import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { otherRules, ruleIdeas } from '../src/core/rules'

const say = (...list: string[]) => list.map((text, at) => ({ text, at }))
const ideas = (list: string[], rules = '', no: string[][] = []) => ruleIdeas(say(...list), rules, no).map((x) => x.text)

describe('one set of rules', () => {
  it('suggests a correction that was given twice, in the latest words', () => {
    expect(ideas(['Fix the total. Use tabs, not spaces.', 'What changed?', 'No, again: use tabs not spaces please.'])).toEqual(['Use tabs not spaces.'])
    expect(ideas(["Don't touch the vendor folder", "I told you, don't touch vendor folder!"])).toEqual(["Don't touch vendor folder."])
  })

  it('does not suggest what was said once, asked, is a rule already, or was refused', () => {
    expect(ideas(['Use tabs, not spaces. Always use tabs, not spaces.', 'Fix the total'])).toEqual([])
    expect(ideas(['Should we use tabs instead of spaces?', 'Should we use tabs instead of spaces?'])).toEqual([])
    expect(ideas(['Fix the receipt page', 'Fix the receipt page'])).toEqual([])
    const twice = ['Use tabs, not spaces', 'Use tabs, not spaces']
    expect(ideas(twice, '- Use tabs, not spaces.')).toEqual([])
    expect(ideas(twice, '', [ruleIdeas(say(...twice), '', [])[0]!.id.split(' ')])).toEqual([])
  })

  it('points each tool at the file it does not read, unless both say the same', () => {
    const at = mkdtempSync(join(tmpdir(), 'rules-'))
    expect(otherRules([at], 'codex')).toBeNull()
    writeFileSync(join(at, 'CLAUDE.md'), 'Use tabs.')
    expect(otherRules([at], 'codex')).toContain('follow CLAUDE.md before')
    expect(otherRules([at], 'claude')).toBeNull()
    writeFileSync(join(at, 'AGENTS.md'), 'Be brief.')
    expect(otherRules([at], 'claude')).toContain('follow AGENTS.md before')
    writeFileSync(join(at, 'CLAUDE.md'), '@AGENTS.md\nUse tabs.')
    expect(otherRules([at], 'claude')).toBeNull()
    writeFileSync(join(at, 'CLAUDE.md'), 'Be brief.\n')
    expect([otherRules([at], 'claude'), otherRules([at], 'codex')]).toEqual([null, null])
    const linked = join(at, 'api'); mkdirSync(linked)
    writeFileSync(join(linked, 'AGENTS.md'), 'x'); symlinkSync('AGENTS.md', join(linked, 'CLAUDE.md'))
    expect(otherRules([at, linked], 'codex')).toBeNull()
  })
})
