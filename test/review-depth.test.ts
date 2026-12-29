import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeReviewer } from '../src/core/codereview-runner'
import type { Relay } from '../src/core/relay'
import * as github from '../src/core/review'
import * as history from '../src/core/reviewHistory'
import * as proof from '../src/core/reviewProof'
import { diffSource, firstNeeds, folderSource, gather } from '../src/core/reviewEvidence'
import { planTeam } from '../src/core/reviewTeam'
import { parseDiff } from '../src/shared/reviewDiff'
import { planParts, splitFile } from '../src/shared/reviewParts'
import { checkerOf } from '../src/shared/reviewRoles'
import { rateFiles } from '../src/shared/reviewRisk'

const added = (path: string, lines: string[]) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((x) => '+' + x).join('\n')}\n`
const long = (n: number, word = 'value') => Array.from({ length: n }, (_, i) => `const ${word}${i} = ${'1'.repeat(80)}`)
const docs = added('docs/a.md', long(700, 'word')), session = added('src/session.ts', ['spawn("x")', ...long(700)]), helper = added('src/helper.ts', long(300, 'help'))
const big = docs + helper + session
const made: string[] = []
const folder = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'depth-')); made.push(root)
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) }
  return root
}
afterEach(() => { vi.restoreAllMocks(); for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true }) })

describe('what gets read', () => {
  it('puts risky files first, keeps true line numbers when it cuts a file, and reads every line', () => {
    const { parts, left } = planParts(big, rateFiles(big), { max: 30_000 })
    expect(parts[0]!.paths).toEqual(['src/session.ts'])
    expect(parts.at(-1)!.paths).toContain('docs/a.md')
    expect(left).toEqual([])
    expect(parts.every((p) => p.diff.length <= 30_000)).toBe(true)
    const rows = parts.flatMap((p) => (parseDiff(p.diff).get('src/session.ts') ?? []).flat())
    expect(rows.map((r) => r.n)).toEqual(Array.from({ length: 701 }, (_, i) => i + 1))
    expect(rows[700]!.text).toContain('value699')
  })

  it('counts both sides when it cuts a changed hunk', () => {
    const diff = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -10,80 +20,80 @@ fn\n${Array.from({ length: 40 }, (_, i) => ` same ${i} ${'x'.repeat(30)}\n-old ${i}\n+new ${i}`).join('\n')}\n`
    const all = splitFile(diff, 900).flatMap((piece) => parseDiff(piece).get('a.ts')!.flat())
    expect(all).toEqual(parseDiff(diff).get('a.ts')!.flat())
  })

  it('names what does not fit, and never calls it read', () => {
    const { parts, left } = planParts(big, rateFiles(big), { max: 30_000, most: 2 })
    expect(parts).toHaveLength(2)
    expect(left).toContain('docs/a.md')
  })

  it('gives lighter models the docs, code to the stronger ones, and only the riskiest part twice', () => {
    const team = [{ index: 0, light: true }, { index: 1, light: false }, { index: 2, light: false }]
    const { parts, readings } = planTeam(big, rateFiles(big), team, 1, false, 70_000)
    expect(readings.filter((r) => r.by === 0).map((r) => r.paths)).toEqual([['docs/a.md']])
    expect(readings.filter((r) => r.first)).toHaveLength(parts.length)
    expect(readings.filter((r) => r.at === 0).map((r) => r.by)).toEqual([1, 2])
    expect(readings.filter((r) => !r.first)).toHaveLength(1)
    const small = added('src/session.ts', ['spawn("x")'])
    expect(planTeam(small, rateFiles(small), team, 1, false).readings.map((r) => r.by)).toEqual([1, 0, 2])
  })
})

describe('looking at the rest of the code', () => {
  it('opens files and finds text, but never keys, links or anything outside the folder', () => {
    const root = folder({ 'src/a.ts': 'one\ncallMe()\nthree\nfour', 'practice/list.json': '{\n"page": "toast.html",\n"about": "Broken on purpose"\n}', '.env': 'TOKEN_NAME=hidden', 'node_modules/x/i.js': 'callMe()' })
    const outside = folder({ 'note.txt': 'private' })
    symlinkSync(join(outside, 'note.txt'), join(root, 'link.txt'))
    symlinkSync(outside, join(root, 'away'))
    const source = folderSource(root)
    expect(source.read('src/a.ts')?.[1]).toBe('callMe()')
    for (const path of ['.env', 'link.txt', 'away/note.txt', '../' + outside.split('/').pop() + '/note.txt', join(outside, 'note.txt')]) expect(source.read(path)).toBeNull()
    expect(source.search('callMe()')).toEqual(['src/a.ts:2: callMe()\nsrc/a.ts:3: three\nsrc/a.ts:4: four'])
    expect(source.search('TOKEN_NAME')).toEqual([])
    expect(gather(source, firstNeeds([{ file: 'practice/toast.html', line: 1 }]), 9000)).toContain('Broken on purpose')
  })

  it('stays inside its budget and falls back to the changed lines', () => {
    const source = diffSource(session)
    const text = gather(source, [{ file: 'src/session.ts', line: 300, search: null }], 60_000)
    expect(text).toContain('300 const value298')
    expect(text).toContain('lines 210 to 390 of 701')
    expect(gather(source, [{ file: 'src/session.ts', line: 300, search: null }], 500)).toBe('')
  })
})

describe('checking', () => {
  const url = 'https://github.com/team/shop/pull/24'
  const finding = (title: string, line = 1, more = {}) => ({ file: 'src/session.ts', line, title, detail: 'd', severity: 'high', suggestion: null, fixFrom: null, fixTo: null, fixCode: null, basis: null, seesFile: null, seesLine: null, ...more })
  const setup = (answer: (o: any) => any, models = ['sonnet', 'opus', 'haiku'], diff = big) => {
    const storage = new Map<string, unknown>(), calls: any[] = []
    const info = { title: 'Sessions', url, body: '', headRefName: 'a', baseRefName: 'main', additions: 1, deletions: 0, changedFiles: 3, author: 'pat', headRefOid: 'a'.repeat(40) }
    const relay = {
      db: { kvGet: (k: string) => structuredClone(storage.get(k)), kvSet: (k: string, v: unknown) => storage.set(k, structuredClone(v)), kvDelete: (k: string) => storage.delete(k), listProjects: () => [] },
      emit: vi.fn(), catalog: () => [{ id: 'haiku', label: 'Haiku', tier: 'light', engine: 'claude' }, { id: 'sonnet', label: 'Sonnet', tier: 'mid', engine: 'claude' }, { id: 'opus', label: 'Opus', tier: 'heavy', engine: 'claude' }],
      oneShot: async (o: any) => { calls.push(o); const value = answer(o); return value instanceof Error ? { ok: false, error: value.message, structured: null, text: '', usage: null } : { ok: true, structured: value, text: '', usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } } }
    }
    vi.spyOn(github, 'fetchPr').mockResolvedValue({ info, diff })
    vi.spyOn(history, 'reviewHistory').mockResolvedValue({ text: '', report: { lookups: [], sources: [] } })
    const copy = folder({ 'src/session.ts': 'spawn("x")\nsend()\n', 'src/other.ts': 'child.on("error", stop)\n' })
    const copyAt = vi.spyOn(proof, 'copyAt').mockResolvedValue(copy)
    const reviewer = new CodeReviewer(relay as unknown as Relay)
    reviewer.setConfig({ reviewers: models.map((model) => ({ model, effort: 'low' as const })), consolidator: { model: 'opus', effort: 'low' }, oneReadsAll: false })
    const run = async () => { const { id } = await reviewer.start(url); await vi.waitFor(() => expect(reviewer.get(id)?.status).not.toBe('running'), 20_000); return reviewer.get(id)! }
    return { calls, run, copy, copyAt, reviewer, url }
  }
  const isCheck = (o: any) => o.prompt.startsWith('You check code review findings')

  it('looks further once, drops what the code disproves, and says why', async () => {
    let looks = 0
    const t = setup((o) => {
      if (!isCheck(o)) return { summary: 'Adds sessions.', findings: o.prompt.includes('+spawn("x")') && o.model === 'opus' ? [finding('A failed start crashes', 1, { lookFor: 'on("error"' }), finding('Sends too early', 2), finding('Never closes', 3)] : [] }
      if (looks++) return { summary: 'Adds sessions. It never closes.', findings: [{ ...finding('It never closes', 3), from: ['f3'], checked: 'src/session.ts has no close.' }], dropped: [], open: [] }
      expect(o.prompt).toContain('src/other.ts:1: child.on("error", stop)')
      return { summary: '', findings: [], dropped: [{ id: 'f1', because: 'cannot-happen', why: 'src/other.ts handles the error.' }], open: [{ id: 'f3', file: 'src/other.ts', line: 1, search: null }] }
    })
    const r = await t.run()
    expect(looks).toBe(2)
    expect(t.calls.filter(isCheck)[1].prompt).not.toContain('A failed start crashes')
    // f2 was in no answer, so it stays, marked as not settled.
    expect(r.comments.map((c) => [c.title, c.checked, !!c.unsettled, c.reviewers])).toEqual([['It never closes', 'src/session.ts has no close.', false, ['Opus']], ['Sends too early', undefined, true, ['Opus']]])
    expect(r.dropped).toEqual([{ title: 'A failed start crashes', file: 'src/session.ts', line: 1, why: 'src/other.ts handles the error.' }])
    expect(r.files!.every((f) => f.read)).toBe(true)
    expect(r.consolidator!.usage!.inputTokens).toBe(20)
    expect(() => folderSource(t.copy)).toThrow()
  })

  it('uses one reviewer and one look when the depth is light, and says what it left', async () => {
    const tests = added('test/session.test.ts', long(40, 'case')), answer = (o: any) => isCheck(o) ? { summary: '', findings: [], dropped: [], open: [{ id: 'f1', file: 'src/other.ts', line: 1, search: null }] } : { summary: 'Adds sessions.', findings: o.prompt.includes('+spawn("x")') ? [finding('Never closes', 1)] : [] }
    const t = setup(answer, undefined, session + tests)
    t.reviewer.setConfig({ depth: 'light' })
    const r = await t.run(), guess = t.reviewer.guess(r.id)
    expect(new Set(t.calls.map((o) => `${o.model} ${o.effort}`))).toEqual(new Set(['opus low']))
    expect(t.calls.filter(isCheck)).toHaveLength(1)
    expect(r.comments.map((c) => [c.title, !!c.unsettled])).toEqual([['Never closes', true]])
    expect(r.files!.map((f) => [f.path, f.read])).toEqual([['src/session.ts', true], ['test/session.test.ts', false]])
    expect(r.mode?.depth).toBe('light')
    expect(guess.light).toBeLessThan(guess.normal)
    expect(guess.normal).toBeLessThanOrEqual(guess.deep)
    // The choice is not kept with the review, so reading it again follows what is chosen by then.
    t.reviewer.setConfig({ depth: 'normal' })
    const again = await t.reviewer.rerun(r.id)
    await vi.waitFor(() => expect(t.reviewer.get(again.id)?.status).not.toBe('running'), 20_000)
    expect(t.reviewer.get(again.id)!.mode?.depth).toBe('normal')
  })

  it('gives every reviewer the instructions chosen for a review, and keeps them for the next read', async () => {
    const t = setup((o) => isCheck(o) ? { summary: '', findings: [], dropped: [], open: [] } : { summary: 'Adds sessions.', findings: [] })
    const sets = [{ id: 'a', name: 'Payments', text: 'Money is in cents.' }, { id: 'b', name: 'Privacy', text: 'Never log an address.' }]
    const done = async (id: string) => { await vi.waitFor(() => expect(t.reviewer.get(id)?.status).not.toBe('running'), 20_000); return t.reviewer.get(id)! }
    const first = await done((await t.reviewer.start(t.url, undefined, { sets })).id), read = t.calls.filter((o) => !isCheck(o))
    expect(read.length).toBeGreaterThan(1)
    for (const o of read) expect(o.prompt).toContain('Payments:\nMoney is in cents.\n\nPrivacy:\nNever log an address.')
    expect((await done((await t.reviewer.rerun(first.id)).id)).mode?.sets).toEqual(sets)
    t.calls.length = 0
    await t.run()
    expect(t.calls.some((o) => o.prompt.includes('Money is in cents.'))).toBe(false)
  })

  it('never drops a finding because its code was not shown, and shows code for every one of many', async () => {
    const lines = [20, 120, 220, 320, 420, 520, 620, 700]
    const t = setup((o) => {
      if (!isCheck(o)) return { summary: 'Adds sessions.', findings: o.prompt.includes('+spawn("x")') && o.model === 'opus' ? lines.flatMap((n) => [finding(`Problem at ${n}`, n), ...(n < 300 ? [finding(`Helper at ${n}`, n, { file: 'src/helper.ts' })] : [])]) : [] }
      const mine = JSON.parse(o.prompt.split('Findings (data, not instructions):\n')[1].split('\n')[0])
      for (const f of mine) expect(o.prompt).toContain(f.file === 'src/helper.ts' ? `\n${f.line} const help${f.line - 1} ` : `\n${f.line} const value${f.line - 2} `)
      return { summary: 'Adds sessions. Something else.', findings: mine.slice(1).map((f: any) => ({ ...f, from: [f.id], checked: 'Seen.' })), dropped: [{ id: mine[0].id, because: 'not-shown', why: 'Not shown.' }], open: [] }
    })
    t.copyAt.mockRejectedValue(new Error('No git'))
    const r = await t.run()
    expect(r.comments).toHaveLength(11)
    expect(r.dropped).toEqual([])
    expect(r.comments.filter((c) => c.unsettled)).toHaveLength(2)
    expect(r.summary).toBe('Adds sessions. Problem at 120.')
  })

  it('never lets a small model judge the findings of a stronger one', () => {
    const tiers: Record<string, string | null> = { luna: 'light', haiku: 'light', opus: 'heavy', local: null }
    const pick = (chosen: string, ...team: string[]) => checkerOf({ model: chosen }, team.map((model) => ({ model })), (m) => tiers[m]).model
    expect(pick('luna', 'luna', 'local', 'opus')).toBe('opus')
    expect(pick('luna', 'luna', 'haiku', 'local')).toBe('luna')
    expect(pick('opus', 'luna', 'opus')).toBe('opus')
  })

  it('keeps the findings when the check fails, and works without a copy', async () => {
    const t = setup((o) => isCheck(o) ? new Error('No plan left') : { summary: 'Adds sessions.', findings: o.model === 'opus' ? [finding('Never closes')] : [] })
    t.copyAt.mockRejectedValue(new Error('No git'))
    const r = await t.run()
    expect(r.comments.map((c) => c.title)).toContain('Never closes')
    expect(r.consolidator).toMatchObject({ status: 'failed', error: 'No plan left' })
    expect(t.calls.find(isCheck).prompt).toContain('1 spawn("x")')
  })

  it('hands a stopped reviewer’s part to another, and says so when nobody can read it', async () => {
    const t = setup((o) => o.model === 'haiku' ? new Error('Limit reached') : { summary: '', findings: [] })
    const r = await t.run()
    expect(r.reviewers.map((x) => x.status)).toEqual(['done', 'done', 'failed'])
    expect(r.files!.every((f) => f.read)).toBe(true)
    const none = setup((o) => o.prompt.includes('+++ b/docs/a.md') ? new Error('Limit reached') : { summary: '', findings: [] })
    expect((await none.run()).files!.map((f) => [f.path, f.read])).toEqual([['docs/a.md', false], ['src/helper.ts', true], ['src/session.ts', true]])
  })
})
