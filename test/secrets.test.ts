import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitPush } from '../src/core/gitreview'
import { secretScanner, secretsInCommand, secretsToPush } from '../src/core/secrets'

// Every value that looks like a key is put together here, at run time, so none is ever in the repository.
const letters = (n: number) => { let x = 7; return Array.from({ length: n }, () => 'aZ3kQ9xB7mT2vR5wL8nC4pD6'[(x = (x * 1103515245 + 12345) % 2147483648) % 23]).join('') }
const github = () => ['gh', 'p_', letters(36)].join('')
const link = () => ['postgres:/', `/shop:${letters(12)}`, 'db.internal/shop'].join('').replace('db.', '@db.')

let dir = '', repo = '', remote = ''
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const commit = (file: string, text: string, message = 'Change') => { writeFileSync(join(repo, file), text); git('add', '-A'); git('commit', '-qm', message) }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thunder-secrets-'))
  repo = join(dir, 'repo'); remote = join(dir, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('remote', 'add', 'origin', remote)
  commit('a.txt', 'one\ntwo\n')
  git('push', '-q', '-u', 'origin', 'main')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const atRemote = () => git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]

describe('secrets in a push', () => {
  it('names the file and line, never the value, and holds the push until the person has seen it', async () => {
    const value = github(), before = atRemote()
    commit('config.ts', `export const a = 1\n\nexport const t = '${value}'\n`)
    const first = await gitPush(repo)
    expect(first.held).toMatchObject([{ file: 'config.ts', line: 3, kind: 'GitHub token' }])
    expect(JSON.stringify(first)).not.toContain(value.slice(6, 20))
    expect(atRemote()).toBe(before)
    commit('more.ts', `export const u = '${github().split('').reverse().join('').replace(/^/, ['gl', 'pat-'].join(''))}'\n`)
    expect((await gitPush(repo, first.held!.map((f) => f.id))).held).toHaveLength(2)
    expect(atRemote()).toBe(before)
    const all = (await gitPush(repo)).held!
    expect((await gitPush(repo, all.map((f) => f.id))).pushed).toBeTruthy()
    expect(atRemote()).toBe(git('rev-parse', 'HEAD'))
    commit('b.txt', 'fine\n')
    expect((await gitPush(repo)).held).toBeUndefined()
  })

  it('finds one that a later commit removed, one in a merge, one in a message and a key file', async () => {
    commit('x.py', `db = "${link()}"\n`)
    commit('x.py', 'db = None\n')
    commit('c.txt', 'c\n', `Try ${github()}`)
    writeFileSync(join(repo, 'id_ed25519'), 'x\n'); git('add', '-A'); git('commit', '-qm', 'Key')
    git('checkout', '-qb', 'side', 'origin/main'); commit('s.txt', 's\n'); git('checkout', '-q', 'main')
    git('merge', '-q', '--no-commit', '--no-ff', 'side'); commit('merged.env', `API_TOKEN=${letters(30)}\n`, 'Merge')
    const found = await secretsToPush(repo)
    expect(found.map((f) => `${f.kind}:${f.file}:${f.line}`).sort()).toEqual(['Address with a password in it:x.py:1', 'GitHub token:Commit message:1', 'Key file:id_ed25519:1', 'Password or key:merged.env:1'])
  })

  it('leaves ordinary code and made-up values alone', () => {
    const scan = secretScanner()
    const lines = ['const password = process.env.DB_PASSWORD', "token: 'your-token-goes-here-123'", 'https://user:${PASSWORD}@host/x', "const apiKey = 'xxxxxxxxxxxxxxxxxxxx'", 'https://user:password@localhost/x', "secret: 'a plain english sentence here'", 'integrity: "sha512-abc"', 'https://github.com/a/b/pull/2:3@4', "import { tokenizeEverything2 } from './token'"]
    for (const l of ['\0abc', 'm', 'diff --git a/a.ts b/a.ts', '+++ b/a.ts', `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => '+' + l)]) scan.line(l)
    expect(scan.found()).toEqual([])
  })

  it('stays quick on a very long line', () => {
    const scan = secretScanner(), started = Date.now()
    for (const l of ['\0abc', 'diff --git a/a.js b/a.js', '+++ b/a.js', '@@ -0,0 +1,1 @@', '+' + 'token:sk-eyJ://aA1-'.repeat(60_000) + github()]) scan.line(l)
    expect(scan.found().some((f) => f.kind === 'GitHub token')).toBe(true)
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('reads every push in a command, each in its own folder', async () => {
    const other = join(dir, 'api'), there = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: other, encoding: 'utf8' })
    execFileSync('git', ['clone', '-q', remote, other])
    writeFileSync(join(other, 'key.ts'), `export const t = '${github()}'\n`); there('add', '-A'); there('commit', '-qm', 'Key')
    commit('b.txt', 'fine\n')
    for (const command of [
      'git push && cd ../api && git push', 'git push; git -C ../api push origin main', '(cd ../api && git push) && git push', 'git push\ncd ../api\ngit push',
      'git push && pushd ../api && git push && popd', 'if true; then cd ../api && git push; fi', 'git push --dry-run && git -C ../api push'
    ]) expect((await secretsInCommand(command, repo))?.map((f) => f.file), command).toEqual(['key.ts'])
    // Back in the first folder, where nothing is wrong.
    for (const command of ['(cd ../api && git status) && git push', 'pushd ../api && ls && popd && git push']) expect(await secretsInCommand(command, repo), command).toEqual([])
    // A folder that cannot be known holds the push instead of passing it.
    await expect(secretsInCommand('git push && for d in ../api; do git -C "$d" push; done', repo)).rejects.toThrow('could not be found')
    expect(await secretsInCommand('git push --dry-run', repo)).toBeNull()
  })

  it('reads the push inside a command, wherever it runs, and what the same command commits first', async () => {
    expect(await secretsInCommand('git status && npm test', repo)).toBeNull()
    expect(await secretsInCommand('git push origin main', repo)).toEqual([])
    writeFileSync(join(repo, 'new.ts'), `const k = '${github()}'\n`)
    expect(await secretsInCommand('git push', repo)).toEqual([])
    expect(await secretsInCommand('git add -A && git commit -m x && git push', repo)).toMatchObject([{ file: 'new.ts', line: 1 }])
    git('checkout', '-qb', 'other'); git('add', '-A'); git('commit', '-qm', 'x'); git('checkout', '-q', 'main')
    for (const c of [`cd ${repo} && git push origin other`, `git -C ${repo} push -u origin other:main`, `zsh -lc 'cd ${repo} && git push --all'`]) expect(await secretsInCommand(c, dir), c).toHaveLength(1)
    await expect(secretsInCommand('git push', join(dir, 'gone'))).rejects.toThrow()
  })
})
