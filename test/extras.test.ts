import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pieces, placeExtras, readExtras } from '../src/shared/extras'
import { dropHunk, openTree, threadDiff } from '../src/core/trees'

const lines = (n: number, over: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => over[i + 1] ?? `line ${i + 1}`).join('\n') + '\n'

describe('one part of a thread’s changes', () => {
  it('is taken out alone, whatever kind of change it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'extras-')), work = join(dir, 'work'), trees = join(dir, 'trees')
    mkdirSync(work)
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work, encoding: 'utf8' })
    git('init', '-q')
    for (const [f, n] of [['a b.txt', 60], ['gone.txt', 3], ['old.txt', 40]] as const) writeFileSync(join(work, f), lines(n))
    git('add', '-A'); git('commit', '-qm', 'first')
    const t = (await openTree(work, trees, 'x'))!
    const at = (f: string) => join(t.path, f)
    writeFileSync(at('a b.txt'), lines(60, { 2: 'line 2\nadded', 30: 'changed', 60: 'last' }))
    writeFileSync(at('new é.txt'), 'new\n')
    execFileSync('rm', [at('gone.txt')])
    execFileSync('mv', [at('old.txt'), at('named.txt')])
    writeFileSync(at('named.txt'), lines(40, { 20: 'twenty' }))
    let diff = await threadDiff(t, trees)
    const all = pieces(diff)
    expect(all.map((p) => [p.file, p.line])).toEqual([['a b.txt', 3], ['a b.txt', 31], ['a b.txt', 61], ['gone.txt', null], ['named.txt', 20], ['new é.txt', 1]])
    const marked = readExtras({ extras: [{ n: 1, why: 'x' }, { n: 2, why: 'y' }, { n: 2, why: 'again' }, { n: 40, why: 'z' }, { n: 3, why: '' }] }, all)
    expect(marked.map((x) => x.why)).toEqual(['x', 'y'])
    expect(await dropHunk(t, trees, all[0]!.key)).toBe(true)
    expect(readFileSync(at('a b.txt'), 'utf8')).toBe(lines(60, { 30: 'changed', 60: 'last' }))
    diff = await threadDiff(t, trees)
    expect(placeExtras(marked, diff)).toMatchObject([{ why: 'y', line: 30 }])
    for (const i of [3, 4, 5]) expect(await dropHunk(t, trees, all[i]!.key), all[i]!.file).toBe(true)
    expect(readFileSync(at('gone.txt'), 'utf8')).toBe(lines(3))
    expect(readFileSync(at('named.txt'), 'utf8')).toBe(lines(40))
    expect([existsSync(at('new é.txt')), existsSync(at('old.txt'))]).toEqual([false, false])
    expect(await dropHunk(t, trees, 'nothing')).toBe(false)
  })
})
