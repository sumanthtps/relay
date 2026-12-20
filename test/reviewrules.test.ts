import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentsFilesFor, changedPaths, gitState, localReviewContents, reviewRules, scopedDiff } from '../src/core/gitreview'
import { reviewerPrompt, defaultConfig } from '../src/core/codereview'

describe('review rules', () => {
  it('reads only the Code Review Rules section', () => {
    const text = '# Repo\n\n## Build\nnpm run build\n\n## Code Review Rules\n- Money is in cents\n- No raw SQL\n\n## Other\nx'
    expect(reviewRules(text)).toBe('- Money is in cents\n- No raw SQL')
    expect(reviewRules('## Code Review Rules\nlast section only')).toBe('last section only')
    expect(reviewRules('# nothing here')).toBe('')
  })
  it('finds AGENTS.md from the root down to each changed folder', () => {
    expect(agentsFilesFor(['src/api/a.ts', 'README.md'])).toEqual(['AGENTS.md', 'src/AGENTS.md', 'src/api/AGENTS.md'])
    expect(changedPaths('+++ b/a.ts\n+++ b/src/b.ts\n+++ b/a.ts')).toEqual(['a.ts', 'src/b.ts'])
  })
  it('puts focus, security mode and rules into the reviewer prompt', () => {
    const info = { title: 't', body: '', author: 'a', baseRefName: 'main', headRefName: 'x', additions: 1, deletions: 0, changedFiles: 1, url: '', headRefOid: '' }
    const p = reviewerPrompt(info, 'diff', false, defaultConfig(), '', '', '', { focus: 'the migration', security: true }, '- Money is in cents')
    expect(p).toMatch(/security review/)
    expect(p).toMatch(/focus on: the migration/)
    expect(p).toMatch(/Money is in cents/)
  })
})

describe('review scopes', () => {
  it('diffs staged, unstaged and the last commit separately', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'scope-'))
    const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' }).toString()
    g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't')
    writeFileSync(join(dir, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'one')
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n'); g('commit', '-qam', 'two')
    mkdirSync(join(dir, 's'))
    writeFileSync(join(dir, 's', 'b.txt'), 'staged\n'); g('add', '.')
    writeFileSync(join(dir, 's', 'b.txt'), 'working copy\n')
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n')
    writeFileSync(join(dir, 'new file.txt'), 'untracked\n')
    const st = await gitState(dir)
    expect((await scopedDiff(dir, 'staged', st)).diff).toMatch(/\+staged/)
    expect((await scopedDiff(dir, 'staged', st)).diff).not.toMatch(/three/)
    expect((await scopedDiff(dir, 'unstaged', st)).diff).toMatch(/\+three/)
    expect((await scopedDiff(dir, 'unstaged', st)).diff).toContain('+untracked')
    expect((await scopedDiff(dir, 'commit', st)).diff).toMatch(/\+two/)
    expect(await localReviewContents(dir, 's/b.txt', 'staged')).toBe('staged\n')
    expect(await localReviewContents(dir, 's/b.txt', 'unstaged')).toBe('working copy\n')
  })
})
