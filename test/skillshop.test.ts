import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { placeSkill, printOnDisk, readSkill, searchSkills, searchWords } from '../src/core/skillshop'
import { alike, findRepeat, gist } from '../src/core/repeats'

let home = ''
const asked: string[] = []
const sha = 'a'.repeat(40)
let tree = [{ path: 'skills/home-budget/SKILL.md', type: 'blob', mode: '100644', size: 30 }, { path: 'skills/home-budget/run.sh', type: 'blob', mode: '100755', size: 9 }, { path: 'skills/home-budget/link', type: 'blob', mode: '120000', size: 9 }, { path: 'other/SKILL.md', type: 'blob', mode: '100644', size: 9 }]
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'shop-'))
  asked.length = 0
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (url.includes('/api/search')) return Response.json({ skills: [{ source: 'lab/paper', skillId: 'home-budget', name: 'home-budget', installs: 41000 }, { source: '../x', skillId: 'y', name: 'bad', installs: 1 }] })
    if (url.includes('/audit')) return Response.json({ 'home-budget': { ath: { risk: 'safe' }, snyk: { risk: 'high' } } })
    if (url.includes('/commits/')) return new Response(sha)
    if (url.includes('/git/trees/')) return Response.json({ tree })
    return new Response(url.endsWith('SKILL.md') ? '---\nname: home-budget\n---\nRead bills.' : 'echo hi')
  })
})
afterEach(() => { vi.unstubAllGlobals(); rmSync(home, { recursive: true, force: true }) })

test('sends only plain words to the directory', async () => {
  expect(searchWords('budget for ravi@home.in from /Users/ravi/bill.pdf ₹4471')).toBe('budget for from')
  const hits = await searchSkills('monthly budget 2026')
  expect(asked[0]).toBe('https://skills.sh/api/search?q=monthly%20budget&limit=8')
  expect(hits).toEqual([{ source: 'lab/paper', id: 'home-budget', name: 'home-budget', installs: 41000, checks: [{ by: 'Gen', risk: 'safe' }, { by: 'Snyk', risk: 'high' }] }])
})

test('reads one fixed version, points out scripts, and skips links', async () => {
  const got = await readSkill('lab/paper', 'home-budget')
  expect(got).toMatchObject({ sha, files: ['SKILL.md', 'run.sh'], scripts: ['run.sh'] })
  expect(got.text).toContain('Read bills.')
  expect(asked.filter((u) => u.includes('raw.')).every((u) => u.includes(sha))).toBe(true)
  await expect(readSkill('lab/../x', 'home-budget')).rejects.toThrow('not a skill')
})

test('adds one copy for both, never over an existing skill, and notices changes', async () => {
  const got = await readSkill('lab/paper', 'home-budget')
  const dir = placeSkill('home-budget', got.bodies, home)
  expect(lstatSync(join(home, '.claude/skills/home-budget')).isSymbolicLink()).toBe(true)
  expect(readFileSync(join(home, '.claude/skills/home-budget/SKILL.md'), 'utf8')).toContain('Read bills.')
  expect(lstatSync(join(dir, 'run.sh')).mode & 0o111).toBe(0)
  expect(printOnDisk(dir)).toBe(got.print)
  writeFileSync(join(dir, 'SKILL.md'), 'mine')
  expect(printOnDisk(dir)).not.toBe(got.print)
  expect(() => placeSkill('home-budget', got.bodies, home)).toThrow('already have')
  mkdirSync(join(home, '.codex/skills/other'), { recursive: true })
  expect(() => placeSkill('other', got.bodies, home)).toThrow('already have')
})

test('refuses a skill that is too large', async () => {
  const was = tree
  tree = [...tree, { path: 'skills/home-budget/big.bin', type: 'blob', mode: '100644', size: 9_000_000 }]
  await expect(readSkill('lab/paper', 'home-budget')).rejects.toThrow('too large')
  tree = was
})

const at = (t: string, d: number) => ({ text: t, at: d })
test('notices the third time, whatever the month', () => {
  const past = [at('Put November’s electricity bill in the sheet', 2), at('Put October’s electricity bill in the sheet', 1), at('What is the capital of Peru?', 3)]
  expect(findRepeat('Put December’s electricity bill in the sheet', past, [])).toEqual(['Put October’s electricity bill in the sheet', 'Put November’s electricity bill in the sheet', 'Put December’s electricity bill in the sheet'])
  expect(findRepeat('Put December’s electricity bill in the sheet', past.slice(0, 1), [])).toBeNull()
  expect(findRepeat('Write a poem about electricity', past, [])).toBeNull()
  const words = gist('Put December’s electricity bill in the sheet')
  expect(findRepeat('Put December’s electricity bill in the sheet', past, [{ words, n: 1 }])).not.toBeNull()
  expect(findRepeat('Put December’s electricity bill in the sheet', past, [{ words, n: 2 }])).toBeNull()
  expect(findRepeat('/bills december', past, [])).toBeNull()
  expect(alike(['thanks'], ['thanks'])).toBe(false)
})
