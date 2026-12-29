import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CodeReview } from '../src/core/codereview'
import { CodeReviewer } from '../src/core/codereview-runner'
import * as github from '../src/core/review'
import { commitDiff, standing } from '../src/core/pullStanding'
import { diffSource, folderSource, leftBehind } from '../src/core/reviewEvidence'
import { guessTokens, planTeam } from '../src/core/reviewTeam'
import { instantFacts, movedLines, nameChanges, untested } from '../src/shared/reviewFacts'
import { asMarkdown, laterAt, planUse, scores } from '../src/shared/reviewReport'
import { rateFiles } from '../src/shared/reviewRisk'

const file = (path: string, rows: string[], from = 1) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${from},${rows.filter((r) => r[0] !== '+').length} +${from},${rows.filter((r) => r[0] !== '-').length} @@\n${rows.join('\n')}\n`

describe('facts from the changed lines', () => {
  const facts = (diff: string) => instantFacts(diff, rateFiles(diff)).map((f) => [f.kind, f.file, f.line])
  it('finds keys, conflicts, leftovers and new packages, and never repeats a key', () => {
    const key = ['gh', 'p_'].join('') + 'a1B2'.repeat(9), link = ['postgres', '://maya:', 'hunter-22', '@db.example.com'].join('')
    const diff = file('src/a.ts', [' ok', `+const a = "${key}"`, `+const b = "${link}"`, '+debugger', '+console.log(1)', '+console.log(2)', '+<<<<<<< HEAD', '-debugger;'])
      + file('test/a.test.ts', ['+it.only("x", () => {', '+console.log(3)']) + file('package.json', ['-    "zod": "^4.0.0",', '+    "zod": "^4.1.0",', '+    "left-pad": "^1.3.0",', '+  "version": "2.0.0",'])
    expect(facts(diff)).toEqual([['key', 'src/a.ts', 2], ['stop', 'src/a.ts', 4], ['conflict', 'src/a.ts', 7], ['only', 'test/a.test.ts', 1], ['print', 'src/a.ts', 5], ['package', 'package.json', 2]])
    const text = JSON.stringify(instantFacts(diff, rateFiles(diff)))
    expect(text).not.toContain(key)
    expect(text).toContain('2 console.log lines were added')
  })
  it('stays quiet about ordinary code', () => {
    expect(facts(file('src/a.ts', ['+const url = `https://${user}:${pass}@host/x`', '+expect.only', '+const debuggerOn = true', '+// see https://example.com/a:b@c', '-<<<<<<< HEAD']))).toEqual([])
  })
  it('names code that changed without a test of its own', () => {
    const grown = Array.from({ length: 6 }, (_, i) => `+const a${i} = 1`)
    expect(untested(rateFiles(file('src/pay.ts', grown) + file('src/Row.tsx', grown) + file('test/pay.test.ts', ['+x']) + file('src/tiny.ts', ['+x']) + file('README.md', grown)))).toEqual(['src/Row.tsx'])
  })
  it('marks blocks that only moved, on both sides, even when indented again', () => {
    const block = ['const one = 1', 'const two = 2', 'return one + two']
    const moved = movedLines(file('a.ts', [...block.map((x) => '-' + x), ' keep', '-gone()']) + file('b.ts', [' top', ...block.map((x) => '+  ' + x), '+fresh()']))
    expect([...moved.get('a.ts')!]).toEqual(['o1', 'o2', 'o3'])
    expect([...moved.get('b.ts')!]).toEqual(['n2', 'n3', 'n4'])
    expect(movedLines(file('a.ts', ['-}', '-}', '-}', ' x', '+}', '+}', '+}'])).size).toBe(0)
  })
})

describe('other code that still uses a name', () => {
  const diff = file('src/pay.ts', ['-export function refund(order: Order) {', '+export function refund(order: Order, key: string) {', '-export const oldTotal = (x) => x', '-export const sameName = (x) => x + 1', '+export const sameName = (x) => x + 2'])
  it('tells a removed name from one that takes something else', () => {
    expect(nameChanges(diff).map((x) => [x.name, x.how])).toEqual([['refund', 'changed'], ['oldTotal', 'gone']])
  })
  it('lists the places, and says nothing without the whole code', () => {
    const root = mkdtempSync(join(tmpdir(), 'uses-'))
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src/shop.ts'), 'import { refund } from "./pay"\n// refund is slow\nrefunds()\nrefund(order)\n')
    writeFileSync(join(root, 'src/pay.ts'), 'export function refund(order, key) {}\n')
    writeFileSync(join(root, 'src/sum.ts'), 'oldTotal(3)\n')
    expect(leftBehind(folderSource(root), diff).map((u) => [u.name, u.at.map((x) => `${x.file}:${x.line}`)])).toEqual([['refund', ['src/shop.ts:1']], ['oldTotal', ['src/sum.ts:1']]])
    expect(leftBehind(diffSource(diff), diff)).toEqual([])
    rmSync(root, { recursive: true })
  })
})

describe('how deep to read', () => {
  const big = file('src/session.ts', Array.from({ length: 900 }, (_, i) => `+const a${i} = ${'1'.repeat(70)}`)) + file('src/other.ts', Array.from({ length: 900 }, (_, i) => `+const b${i} = ${'1'.repeat(70)}`)) + file('test/x.test.ts', Array.from({ length: 300 }, (_, i) => `+const t${i} = ${'1'.repeat(70)}`))
  const team = [{ index: 0, light: true }, { index: 1, light: false }, { index: 2, light: false }], files = rateFiles(big)
  it('reads more parts twice the deeper it goes, and names what a light one leaves', () => {
    const normal = planTeam(big, files, team, 1, false), deep = planTeam(big, files, team, 1, false, undefined, 'deep'), light = planTeam(big, files, [team[1]!], 1, false, undefined, 'light')
    expect(light.left).toEqual(['test/x.test.ts'])
    expect(light.readings.every((r) => r.first)).toBe(true)
    for (const at of deep.parts.flatMap((p, i) => p.code ? [i] : [])) expect(new Set(deep.readings.filter((r) => r.at === at).map((r) => r.by)).size).toBe(2)
    expect(deep.readings.length).toBeGreaterThan(normal.readings.length)
    expect(guessTokens(light, 'light')).toBeLessThan(guessTokens(normal, 'normal') / 1.5)
    expect(guessTokens(normal, 'normal')).toBeLessThan(guessTokens(deep, 'deep'))
    const small = file('src/session.ts', ['+spawn()'])
    expect(planTeam(small, rateFiles(small), team, 1, true, undefined, 'deep').readings.map((r) => r.by)).toEqual([1, 0, 2])
    const docs = file('test/x.test.ts', ['+x'])
    expect(planTeam(docs, rateFiles(docs), [team[1]!], 1, false, undefined, 'light').left).toEqual([])
  })
})

describe('what is kept about reviews', () => {
  const comment = (id: string, more = {}) => ({ id, file: 'a.ts', line: 1, severity: 'high', title: id, detail: 'Because\nof this.', suggestion: null, reviewers: ['Opus'], published: null, ...more })
  const review = (at: number, comments: unknown[], more = {}) => ({ createdAt: at, comments, reviewers: [], consolidator: null, pr: { title: 'Retry', url: 'https://github.com/acme/api/pull/1' }, summary: 'It retries.', files: [], checks: [], ...more }) as unknown as CodeReview
  it('counts a comment carried into a repeat review once, with its newest state', () => {
    const got = scores([review(2, [comment('a', { fixedBy: 'Gone.' }), comment('b', { published: 'x' })]), review(1, [comment('a'), comment('c', { disposition: 'false-positive', reviewers: ['Opus', 'Luna'] })])])
    expect(got.get('Opus')).toEqual({ found: 3, sent: 1, dropped: 1, fixed: 1 })
    expect(got.get('Luna')).toEqual({ found: 1, sent: 0, dropped: 1, fixed: 0 })
  })
  it('adds up plan use for each plan, without reused input or local models', () => {
    const run = (model: string) => ({ model, usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 9999, cacheWriteTokens: 5 } })
    expect(planUse(review(1, [], { reviewers: [run('luna'), run('opus'), run('local')], consolidator: run('luna') }), (m) => m === 'luna' ? 'codex' : m === 'opus' ? 'claude' : null)).toEqual([{ engine: 'codex', tokens: 230 }, { engine: 'claude', tokens: 115 }])
  })
  it('writes what is open, what is not proven and what is fixed, and leaves out what was dropped', () => {
    const text = asMarkdown(review(1, [comment('Pays twice'), comment('Maybe slow', { unsettled: true }), comment('Was empty', { fixedBy: 'It stops now.' }), comment('Wrong one', { disposition: 'false-positive' })]))
    expect(text).toContain('## Found\n\n- **Pays twice** (high), `a.ts:1`\n  Because of this.')
    expect(text).toContain('## Worth a look, not proven')
    expect(text).toContain('- Was empty: It stops now.')
    expect(text).not.toContain('Wrong one')
  })
  it('brings a pull request back when its time comes, once', () => {
    const kv = new Map<string, any>(), emit = vi.fn()
    const reviewer = new CodeReviewer({ db: { kvGet: (k: string) => structuredClone(kv.get(k)), kvSet: (k: string, v: unknown) => kv.set(k, v) }, emit, catalog: () => [] } as any)
    const url = 'https://github.com/Acme/api/pull/7'
    expect(Object.keys(reviewer.later(url, 'Retry', Date.now() + 5000).later)).toEqual([url.toLowerCase()])
    expect(reviewer.remindLater()).toBe(0)
    expect(reviewer.remindLater(Date.now() + 6000)).toBe(1)
    expect(reviewer.remindLater(Date.now() + 6000)).toBe(0)
    expect(emit).toHaveBeenCalledTimes(1)
    const sunday = new Date(2026, 11, 27, 15), monday = new Date(2026, 11, 28, 8)
    expect(new Date(laterAt(7, sunday)).getDate()).toBe(28)
    expect(new Date(laterAt(7, monday)).toDateString()).toBe(new Date(2027, 0, 4).toDateString())
    expect(new Date(laterAt(1, sunday)).getHours()).toBe(9)
  })
})

it('says whether it can merge and who else changes the same files', async () => {
  const pull = (number: number, paths: string[]) => ({ number, title: `P${number}`, url: '', isDraft: false, author: { login: 'maya' }, files: { nodes: paths.map((path) => ({ path })) } })
  const answer = (more: object) => vi.spyOn(github, 'githubJson').mockResolvedValue({ data: { repository: { pullRequest: { ...pull(1, []), state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', baseRefName: 'main', ...more }, pullRequests: { nodes: [pull(1, ['a.ts']), pull(2, ['b.ts']), pull(3, ['a.ts', 'c.ts'])] } } } })
  const ref = { owner: 'acme', repo: 'api', number: 1, url: '' }
  answer({})
  expect(await standing(ref, ['a.ts'])).toMatchObject({ state: 'ready', others: [{ number: 3, files: ['a.ts'] }] })
  for (const [more, state] of [[{ mergeable: 'CONFLICTING' }, 'conflict'], [{ mergeStateStatus: 'BLOCKED' }, 'waiting'], [{ mergeStateStatus: 'BEHIND' }, 'behind'], [{ state: 'MERGED' }, 'closed']] as const) { answer(more); expect((await standing(ref, [])).state).toBe(state) }
  await expect(commitDiff(ref, 'main; rm')).rejects.toThrow('Commit not found')
  vi.restoreAllMocks()
})
