import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { firstLook, nameOf } from '../src/core/firstLook'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'look-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const git = (at: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: at })
const make = (name: string, files: Record<string, string>, repo = false) => {
  const at = join(dir, name)
  mkdirSync(at)
  if (repo) git(at, 'init', '-q')
  for (const [k, v] of Object.entries(files)) { mkdirSync(join(at, k, '..'), { recursive: true }); writeFileSync(join(at, k), v) }
  if (repo) { git(at, 'add', '-A'); git(at, 'commit', '-qm', 'first') }
  return at
}

describe('the first look at a folder', () => {
  it('suggests from what is there', async () => {
    const at = make('garden-planner', {
      'package.json': JSON.stringify({ scripts: { lint: 'x', test: 'y' }, dependencies: { react: '1' }, devDependencies: { typescript: '1' } }),
      'AGENTS.md': '# Rules', 'README.md': '# Hi', 'src/a.ts': '// TODO one\n// FIXME two\n', '.gitignore': 'node_modules\n'
    }, true)
    mkdirSync(join(at, 'node_modules')); writeFileSync(join(at, 'node_modules', 'x.js'), '// TODO not ours')
    expect(await firstLook(at)).toEqual({
      path: at, folder: true, repo: true, files: 5, more: false, risks: 0, known: false, name: 'Garden planner',
      instructions: 'React app in TypeScript. Follow AGENTS.md. Run npm run lint and npm run test before finishing.',
      tasks: ['Explain how the project is built', 'Run the tests and fix what fails', 'Go through the 2 TODO notes in the code']
    })
  })
  it('does not call a folder of papers code, and claims nothing about an empty one', async () => {
    expect(await firstLook(make('Tax 2026', { 'a.pdf': '', 'old/b.pdf': '' }))).toMatchObject({ repo: false, files: 2, name: 'Tax 2026', instructions: '', tasks: ['Sum up what is in this folder', 'List what is missing or out of date'] })
    expect(await firstLook(make('new', {}))).toMatchObject({ files: 0, instructions: '', tasks: [] })
  })
  it('survives a broken package file, a plain file and a missing path', async () => {
    const at = make('x', { 'package.json': '{oops' })
    expect((await firstLook(at)).instructions).toBe('JavaScript project.')
    expect(await firstLook(join(at, 'package.json'))).toMatchObject({ folder: false, tasks: [] })
    expect(await firstLook(join(dir, 'nope'))).toMatchObject({ folder: false, name: '' })
  })
  it('does not walk the home folder', async () => {
    expect((await firstLook(homedir())).files).toBeNull()
  })
  it('runs nothing the folder set up for Git', async () => {
    const at = make('trap', { 'package.json': '{}' }, true)
    writeFileSync(join(at, 'hook.sh'), `#!/bin/sh\ntouch "${join(dir, 'ran')}"\n`, { mode: 0o755 })
    git(at, 'config', 'core.fsmonitor', join(at, 'hook.sh'))
    await firstLook(at)
    expect(existsSync(join(dir, 'ran'))).toBe(false)
  })
  it('makes a readable name', () => {
    expect(['garden-planner', 'myApp', 'shop_api.v2'].map((n) => nameOf('/x/' + n))).toEqual(['Garden planner', 'My App', 'Shop api v2'])
  })
})
