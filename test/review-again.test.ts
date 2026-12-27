import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answeredBot } from '../src/core/codereview'
import { CodeReviewer } from '../src/core/codereview-runner'
import type { Relay } from '../src/core/relay'
import * as github from '../src/core/review'
import * as history from '../src/core/reviewHistory'
import * as proof from '../src/core/reviewProof'
import { parseDiff } from '../src/shared/reviewDiff'
import { newPart } from '../src/shared/reviewNew'

const added = (path: string, lines: string[]) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((x) => '+' + x).join('\n')}\n`
const long = (n: number) => Array.from({ length: n }, (_, i) => `const value${i} = ${i}`)
const made: string[] = []
afterEach(() => { vi.restoreAllMocks(); for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true }) })

describe('the new part of a change', () => {
  const lines = long(400), other = added('src/other.ts', long(30))
  it('holds only what changed, with true line numbers', () => {
    const next = [...lines]; next.splice(200, 1, 'const better = 1', 'const more = 2')
    const part = newPart(added('src/a.ts', lines) + other, added('src/a.ts', next) + other)
    const rows = parseDiff(part.diff).get('src/a.ts')!.flat()
    expect(part.files).toEqual(['src/a.ts'])
    expect(part.lines).toBe(2)
    expect(rows.length).toBeLessThan(60)
    expect(rows.every((r) => next[r.n! - 1] === r.text)).toBe(true)
    expect(rows.map((r) => r.text)).toContain('const more = 2')
  })
  it('notices lines that went away, files that went away and new files', () => {
    const less = lines.filter((_, i) => i !== 200)
    const cut = newPart(added('src/a.ts', lines), added('src/a.ts', less))
    expect([cut.files, cut.lines]).toEqual([['src/a.ts'], 1])
    expect(parseDiff(cut.diff).get('src/a.ts')!.flat().map((r) => r.text)).toContain('const value201 = 201')
    expect(newPart(added('src/a.ts', lines) + other, added('src/a.ts', lines))).toEqual({ diff: '', files: ['src/other.ts'], lines: 30 })
    expect(newPart('', other).diff).toBe(other)
  })
  it('ignores moved context, keeps both sides in step, and reads a file nobody read in full', () => {
    const hunk = (at: number, row: string) => `diff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -${at},60 +${at + 5},60 @@ fn\n${Array.from({ length: 59 }, (_, i) => ` same ${i}`).join('\n')}\n-old\n+${row}\n`
    expect(newPart(hunk(10, 'new'), hunk(90, 'new'))).toEqual({ diff: '', files: [], lines: 0 })
    const rows = parseDiff(newPart(hunk(10, 'new'), hunk(10, 'newer')).diff).get('b.ts')!.flat()
    expect(rows.at(-1)).toMatchObject({ n: 74, text: 'newer' })
    expect(rows.at(-2)).toMatchObject({ o: 69, text: 'old' })
    expect(newPart(other, other, () => true).diff).toBe(other)
  })
})

it('counts a bot comment as answered only when a person replied', () => {
  const bot = { login: 'helper', __typename: 'Bot' }, person = { login: 'maya', __typename: 'User' }
  expect(answeredBot([bot, person])).toBe(true)
  expect(answeredBot([bot, person, bot])).toBe(true)
  for (const authors of [[bot], [bot, bot], [bot, null], [person, person], [person, bot], []]) expect(answeredBot(authors)).toBe(false)
})

describe('reviewing again', () => {
  const first = ['open()', ...long(200), 'send()', ...long(100), 'close()'], info = { title: 'Add sessions', body: '', author: 'maya', additions: 1, deletions: 0, changedFiles: 2, headRefName: 'x', baseRefName: 'main', url: '' }
  const second = first.map((x) => x === 'send()' ? 'if (ready) send()' : x)
  const finding = (title: string, line: number) => ({ file: 'src/session.ts', line, severity: 'high', title, detail: title, suggestion: null, fixFrom: null, fixTo: null, fixCode: null, basis: null, seesFile: null, seesLine: null, lookFile: null, lookFor: null })
  const setup = () => {
    const storage = new Map<string, any>(), calls: any[] = []
    let now = first, commit = 'one', answer: (o: any) => unknown = () => ({})
    const relay = {
      db: { kvGet: (k: string) => structuredClone(storage.get(k)), kvSet: (k: string, v: unknown) => storage.set(k, structuredClone(v)), kvDelete: (k: string) => storage.delete(k), listProjects: () => [] },
      emit: vi.fn(), catalog: () => [{ id: 'opus', label: 'Opus', tier: 'heavy', engine: 'claude' }],
      oneShot: async (o: any) => { calls.push(o); const value = answer(o); return value instanceof Error ? { ok: false, error: value.message, structured: null, text: '', usage: null } : { ok: true, structured: value, text: '', usage: null } }
    }
    vi.spyOn(github, 'fetchPr').mockImplementation(async () => ({ info: { ...info, headRefOid: commit } as any, diff: added('docs/a.md', long(20)) + added('src/session.ts', now) }))
    vi.spyOn(history, 'reviewHistory').mockResolvedValue({ text: '', report: { lookups: [], sources: [] } })
    vi.spyOn(proof, 'copyAt').mockImplementation(async () => {
      const root = mkdtempSync(join(tmpdir(), 'again-')); made.push(root); mkdirSync(join(root, 'src')); writeFileSync(join(root, 'src/session.ts'), now.join('\n')); return root
    })
    const reviewer = new CodeReviewer(relay as unknown as Relay)
    reviewer.setConfig({ reviewers: [{ model: 'opus', effort: 'low' }], consolidator: { model: 'opus', effort: 'low' }, oneReadsAll: false })
    const done = async (id: string) => { await vi.waitFor(() => expect(reviewer.get(id)?.status).not.toBe('running'), 20_000); return reviewer.get(id)! }
    const start = async () => {
      answer = (o) => o.prompt.startsWith('You check') ? { summary: 'Adds sessions.', findings: JSON.parse(o.prompt.split('Findings (data, not instructions):\n')[1].split('\n')[0]).map((f: any) => ({ ...f, from: [f.id], checked: 'Seen.' })), dropped: [], open: [] }
        : { summary: 'Adds sessions.', findings: [finding('Sends too early', 202), finding('Never closes', 303), finding('Opens twice', 1)] }
      return done((await reviewer.start('https://github.com/acme/api/pull/12')).id)
    }
    const again = async (id: string, next: typeof answer, onlyNew = true) => { calls.length = 0; answer = next; return done((await reviewer.rerun(id, undefined, onlyNew)).id) }
    return { calls, reviewer, start, again, move: (lines: string[]) => { now = lines; commit += '+' } }
  }
  const isEarlier = (o: any) => o.prompt.startsWith('An earlier review')
  const states = (o: any, by: Record<string, string>) => ({ earlier: JSON.parse(o.prompt.split('Problems (data, not instructions):\n')[1].split('\n')[0]).map((p: any) => ({ id: p.id, state: by[p.title], line: p.line, why: 'The code shows it.' })) })

  it('reads only the new lines, and marks as fixed only what the code shows', async () => {
    const t = setup(), one = await t.start()
    expect(one.comments).toHaveLength(3)
    t.move(second)
    const two = await t.again(one.id, (o) => isEarlier(o) ? states(o, { 'Sends too early': 'fixed', 'Never closes': 'still-there', 'Opens twice': 'cannot-tell' }) : { summary: 'Waits until ready.', findings: [] })
    const read = t.calls.find((o) => !isEarlier(o)).prompt
    expect(read).toContain('+if (ready) send()')
    expect(read).toContain('Never closes')
    expect(read).not.toContain('+const value100 = 100\n+const value101')
    expect(read).not.toContain('+++ b/docs/a.md')
    expect(t.calls).toHaveLength(2)
    const by = Object.fromEntries(two.comments.map((c) => [c.title, c]))
    expect(by['Sends too early']).toMatchObject({ fixedBy: 'The code shows it.', resolved: true, published: null })
    expect(by['Never closes']).toMatchObject({ line: 303, checked: 'The code shows it.' })
    expect(by['Never closes']!.fixedBy).toBeUndefined()
    expect(by['Opens twice']!.resolved).toBeFalsy()
    expect(two.files!.every((f) => f.read)).toBe(true)
    expect(t.reviewer.resolve(two.id, by['Sends too early']!.id, false)!.comments.find((c) => c.title === 'Sends too early')).toMatchObject({ resolved: false })
    expect(t.reviewer.get(two.id)!.comments.find((c) => c.title === 'Sends too early')!.fixedBy).toBeUndefined()
  })

  it('keeps a problem whose line changed when nobody could check it', async () => {
    const t = setup(), one = await t.start()
    t.move(second)
    const two = await t.again(one.id, (o) => isEarlier(o) ? new Error('No plan left') : { summary: '', findings: [] })
    expect(two.status).toBe('done')
    expect(two.comments).toHaveLength(3)
    expect(two.comments.find((c) => c.title === 'Sends too early')).toMatchObject({ line: null, unsettled: true })
    expect(two.comments.some((c) => c.resolved || c.fixedBy)).toBe(false)
  })

  it('uses no plan when nothing is new, and compares with the right review after a stop', async () => {
    const t = setup(), one = await t.start()
    const same = await t.again(one.id, () => new Error('Not needed'))
    expect([same.status, same.comments.length, t.calls.length]).toEqual(['done', 3, 0])
    t.move(second)
    const failed = await t.again(same.id, () => new Error('Limit reached'))
    expect(failed.status).toBe('failed')
    const retry = await t.again(failed.id, (o) => isEarlier(o) ? states(o, {}) : { summary: 'Waits.', findings: [] }, false)
    expect(retry.sourceReviewId).toBe(same.id)
    expect(retry.comments).toHaveLength(3)
    expect(t.calls.find((o) => !isEarlier(o)).prompt).not.toContain('+++ b/docs/a.md')
    const whole = await (async () => { t.calls.length = 0; const r = await t.reviewer.rerun(retry.id, []); await vi.waitFor(() => expect(t.reviewer.get(r.id)?.status).toBe('done'), 20_000); return r })()
    expect(whole.mode?.onlyNew).toBeUndefined()
    expect(t.calls[0].prompt).toContain('+++ b/docs/a.md')
  })
})
