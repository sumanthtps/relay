import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { cleanEnv } from './env'
import { prefixDiffPaths, splitDiffByFile } from '../shared/reviewDiff'
import { hunksOf, pieces } from '../shared/extras'
import type { ThreadDiff, ThreadTree } from '../shared/types'

// Each thread that edits a Git project works in its own copy of the folder. Its changes reach the
// project only when the user merges them. Copies start from the folder as it is, uncommitted work included.
const run = promisify(execFile)
const MAX_UNTRACKED = 200 * 1024 * 1024
const LINKED = ['node_modules', '.venv', 'venv']
const WHO = ['-c', 'user.name=Thunder', '-c', 'user.email=thunder@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  try {
    return (await run('git', [...WHO, ...args], { cwd, env: { ...cleanEnv(), ...env }, maxBuffer: 128 * 1024 * 1024, timeout: 120_000 })).stdout
  } catch (e) {
    throw Object.assign(new Error(String((e as any).stderr || (e as Error).message).trim().slice(0, 400)), { stdout: String((e as any).stdout ?? ''), code: (e as any).code })
  }
}

export function treesDir(dataDir: string): string {
  // Build scripts often break on spaces, and the default data folder has one.
  return dataDir.includes(' ') ? join(homedir(), '.thunder', 'threads') : join(dataDir, 'threads')
}

export async function repoOf(folder: string): Promise<{ root: string; sub: string } | null> {
  try {
    const root = realpathSync((await git(folder, ['rev-parse', '--show-toplevel'])).trim())
    await git(root, ['rev-parse', '--verify', 'HEAD'])
    return { root, sub: relative(root, realpathSync(folder)) }
  } catch { return null }
}

// Record the folder's current contents as a commit without touching its index, branch or files.
export async function snapshot(root: string, scratch: string): Promise<string> {
  mkdirSync(scratch, { recursive: true })
  const index = join(scratch, `index-${process.pid}-${Math.random().toString(36).slice(2)}`)
  const env = { GIT_INDEX_FILE: index }
  try {
    await git(root, ['read-tree', 'HEAD'], env)
    await git(root, ['add', '-A', '--', '.'], env)
    const tree = (await git(root, ['write-tree'], env)).trim()
    return (await git(root, ['commit-tree', tree, '-p', 'HEAD', '-m', 'Thunder thread'])).trim()
  } finally {
    rmSync(index, { force: true })
    rmSync(index + '.lock', { force: true })
  }
}

async function tooBig(root: string): Promise<boolean> {
  let sum = 0
  for (const f of (await git(root, ['ls-files', '-o', '--exclude-standard', '-z'])).split('\0')) {
    if (!f) continue
    try { sum += statSync(join(root, f)).size } catch { continue }
    if (sum > MAX_UNTRACKED) return true
  }
  return false
}

async function linkInstalled(repo: { root: string; sub: string }, path: string): Promise<void> {
  for (const at of new Set(['', repo.sub])) for (const name of LINKED) {
    const from = join(repo.root, at, name)
    const to = join(path, at, name)
    // Only link folders Git ignores, so the link never shows up as a change.
    if (!existsSync(from) || existsSync(to) || !existsSync(dirname(to))) continue
    const ignored = await git(repo.root, ['check-ignore', '-q', '--no-index', join(at, name)]).then(() => true, () => false)
    if (ignored) symlinkSync(from, to)
  }
}

export async function openTree(folder: string, dir: string, id: string, link = true): Promise<ThreadTree | null> {
  const repo = await repoOf(folder)
  if (!repo || await tooBig(repo.root)) return null
  const path = join(dir, id)
  await closeTree({ ...repo, path, base: '' })
  const base = await snapshot(repo.root, dir)
  mkdirSync(dir, { recursive: true })
  await git(repo.root, ['worktree', 'add', '--detach', '--force', path, base])
  if (link) await linkInstalled(repo, path)
  return { ...repo, path: realpathSync(path), base }
}

export async function closeTree(t: ThreadTree): Promise<void> {
  await git(t.root, ['worktree', 'remove', '--force', t.path]).catch(() => undefined)
  rmSync(t.path, { recursive: true, force: true })
  await git(t.root, ['worktree', 'prune']).catch(() => undefined)
}

const linkExcludes = LINKED.flatMap((n) => [`:(exclude,top)${n}`, `:(exclude,glob,top)**/${n}`])

// Writes everything in a commit or tree to a new folder. Leaves the project and its index alone.
export async function copyTree(root: string, tree: string, to: string, dir: string): Promise<void> {
  mkdirSync(to, { recursive: true, mode: 0o700 })
  const index = join(dir, `index-${process.pid}-${Math.random().toString(36).slice(2)}`)
  const env = { GIT_INDEX_FILE: index }
  try {
    await git(root, ['read-tree', tree], env)
    await git(root, ['checkout-index', '-a', '-f', `--prefix=${to}/`], env)
  } finally { rmSync(index, { force: true }) }
}

export async function threadTree(t: ThreadTree, dir: string): Promise<string> {
  // A linked folder is a symlink here, which "node_modules/" in .gitignore does not match.
  const index = join(dir, `index-${process.pid}-${Math.random().toString(36).slice(2)}`)
  const env = { GIT_INDEX_FILE: index }
  try {
    await git(t.path, ['read-tree', t.base], env)
    await git(t.path, ['add', '-A', '--', '.', ...linkExcludes], env)
    const tree = (await git(t.path, ['write-tree'], env)).trim()
    return (await git(t.path, ['commit-tree', tree, '-p', t.base, '-m', 'Thunder thread'])).trim()
  } finally { rmSync(index, { force: true }) }
}

// What the copy holds right now, as a commit to compare with or go back to.
export async function markTree(t: ThreadTree, dir: string): Promise<{ commit: string; tree: string }> {
  const commit = await threadTree(t, dir)
  return { commit, tree: (await git(t.root, ['rev-parse', `${commit}^{tree}`])).trim() }
}

const changedNames = async (t: ThreadTree, from: string, to: string): Promise<{ kind: string; path: string }[]> => {
  const parts = (await git(t.root, ['diff', '--name-status', '--no-renames', '--no-ext-diff', '-z', from, to])).split('\0')
  return parts.flatMap((kind, i) => i % 2 || !kind ? [] : [{ kind, path: parts[i + 1]! }])
}

// A check may tidy the files the thread changed. Anything else it touched goes back to how it was.
export async function keepOwn(t: ThreadTree, dir: string, mark: string, own: boolean): Promise<void> {
  const mine = new Set(own ? (await changedNames(t, t.base, mark)).map((f) => f.path) : [])
  const stray = (await changedNames(t, mark, await threadTree(t, dir))).filter((f) => !mine.has(f.path))
  for (const f of stray) if (f.kind === 'A') rmSync(join(t.path, f.path), { force: true })
  const back = stray.filter((f) => f.kind !== 'A').map((f) => f.path)
  for (let i = 0; i < back.length; i += 200) await git(t.path, ['--literal-pathspecs', 'restore', `--source=${mark}`, '--worktree', '--', ...back.slice(i, i + 200)])
}

// The project as it was before the thread changed anything.
export async function withBefore<T>(t: ThreadTree, dir: string, id: string, work: (folder: string) => Promise<T>): Promise<T> {
  const path = join(dir, `${id}-before`)
  await closeTree({ ...t, path })
  try {
    await git(t.root, ['worktree', 'add', '--detach', '--force', path, t.base])
    await linkInstalled(t, path)
    return await work(join(path, t.sub))
  } finally { await closeTree({ ...t, path }) }
}

const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M']

export async function threadDiff(t: ThreadTree, dir: string, around = 3): Promise<ThreadDiff> {
  const head = await threadTree(t, dir)
  const raw = await git(t.root, [...DIFF, `-U${around}`, t.base, head])
  const files = splitDiffByFile(t.name ? prefixDiffPaths(raw, t.name) : raw).map((f) => ({ path: f.path, added: f.added, removed: f.removed, status: f.status, diff: f.diff }))
  return { files, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) }
}

export async function threadDiffs(trees: ThreadTree[], dir: string, around = 3): Promise<ThreadDiff> {
  const all: ThreadDiff = { files: [], added: 0, removed: 0 }
  for (const t of trees) {
    const d = await threadDiff(t, dir, around)
    all.files.push(...d.files)
    all.added += d.added
    all.removed += d.removed
  }
  return all
}

// Takes one part of a thread's changes back out of its copy, and leaves the rest.
export async function dropHunk(t: ThreadTree, dir: string, key: string): Promise<boolean> {
  const raw = await git(t.root, [...DIFF, t.base, await threadTree(t, dir)])
  for (const f of splitDiffByFile(raw)) {
    const { head, hunks } = hunksOf(f.diff)
    const [piece] = [shown(t, f.path)].flatMap((path) => pieces({ files: [{ ...f, path }], added: 0, removed: 0 }).map((p, i) => ({ p, i })).filter((x) => x.p.key === key))
    if (!piece) continue
    // A new or deleted file is one part. In any other file only the lines go back, not its name.
    const whole = /^(new|deleted) file mode/m.test(head)
    const to = /^\+\+\+ .*$/m.exec(head)?.[0]
    if (!whole && !to) return false
    const file = join(dir, `drop-${process.pid}-${Math.random().toString(36).slice(2)}.patch`)
    writeFileSync(file, (whole ? head : `${to!.replace(/^\+\+\+ ("?)b\//, '--- $1a/')}\n${to}\n`) + hunks[piece.i], { mode: 0o600 })
    try { await git(t.path, ['apply', '-R', '--recount', '--whitespace=nowarn', file]) } finally { rmSync(file, { force: true }) }
    return true
  }
  return false
}

// How much changed between two marks of the same copy. Null when Git no longer has them.
export async function changedBetween(t: ThreadTree, from: string, to: string): Promise<{ path: string; added: number; removed: number }[] | null> {
  const raw = await git(t.root, ['diff', '--numstat', '--no-renames', '--no-ext-diff', '-z', from, to]).catch(() => null)
  return raw === null ? null : raw.split('\0').filter(Boolean).map((l) => { const [a, r, ...path] = l.split('\t'); return { path: path.join('\t'), added: Number(a) || 0, removed: Number(r) || 0 } })
}

export class MergeConflict extends Error {
  constructor(readonly files: string[]) {
    super(`The project changed in the same place${files.length ? `: ${files.slice(0, 3).join(', ')}` : ''}.`)
  }
}

export function patchFile(dir: string, id: string): string {
  return join(dir, `${id}.patch`)
}

// A thread's copies by the name their patch and folder go by.
export const treeId = (planId: string, t: ThreadTree): string => t.name ? `${planId}-${t.name}` : planId
const shown = (t: ThreadTree, path: string) => t.name ? `${t.name}/${path}` : path

async function mergePatch(t: ThreadTree, dir: string): Promise<string> {
  const [ours, theirs] = [await snapshot(t.root, dir), await threadTree(t, dir)]
  let merged: string
  try {
    merged = (await git(t.root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${t.base}`, ours, theirs])).trim().split('\n')[0]
  } catch (e) {
    if ((e as any).code === 1) throw new MergeConflict([...new Set(String((e as any).stdout).trim().split('\n').slice(1).filter(Boolean))].map((f) => shown(t, f)))
    throw e
  }
  return git(t.root, ['diff', '--no-ext-diff', '--no-textconv', '--binary', '--full-index', '--no-renames', ours, merged])
}

const apply = (t: ThreadTree, file: string, ...how: string[]) => git(t.root, ['apply', ...how, '--whitespace=nowarn', file])
const isEmpty = (file: string) => !readFileSync(file).length

// Every repository takes its part, or none does.
export async function mergeTrees(trees: ThreadTree[], dir: string, planId: string): Promise<number> {
  const conflicts: string[] = []
  const parts: { t: ThreadTree; patch: string; file: string }[] = []
  for (const t of trees) {
    try { parts.push({ t, patch: await mergePatch(t, dir), file: patchFile(dir, treeId(planId, t)) }) } catch (e) {
      if (!(e instanceof MergeConflict)) throw e
      conflicts.push(...e.files)
    }
  }
  if (conflicts.length || parts.length < trees.length) throw new MergeConflict(conflicts)
  if (parts.every((p) => !p.patch)) return 0
  const done: typeof parts = []
  try {
    for (const p of parts) writeFileSync(p.file, p.patch, { mode: 0o600 })
    for (const p of parts) if (p.patch) await apply(p.t, p.file, '--check')
    for (const p of parts) if (p.patch) { await apply(p.t, p.file); done.push(p) }
  } catch (e) {
    for (const p of done.reverse()) await apply(p.t, p.file, '-R')
    for (const p of parts) rmSync(p.file, { force: true })
    throw e
  }
  return parts.reduce((n, p) => n + (p.patch.match(/^diff --git /gm) ?? []).length, 0)
}

export async function undoMerge(trees: ThreadTree[], dir: string, planId: string): Promise<void> {
  const parts = trees.map((t) => ({ t, file: patchFile(dir, treeId(planId, t)) }))
  if (parts.some((p) => !existsSync(p.file))) throw new Error('This merge can no longer be undone.')
  const full = parts.filter((p) => !isEmpty(p.file))
  try { for (const p of full) await apply(p.t, p.file, '-R', '--check') }
  catch { throw new Error('These files changed after the merge, so undoing it would lose that work.') }
  const done: typeof full = []
  try { for (const p of full) { await apply(p.t, p.file, '-R'); done.push(p) } }
  catch (e) { for (const p of done.reverse()) await apply(p.t, p.file); throw e }
  for (const p of parts) rmSync(p.file, { force: true })
}

async function moveTree(t: ThreadTree, content: string, base: string): Promise<ThreadTree> {
  await git(t.path, ['add', '-A', '--', '.', ...linkExcludes])
  await git(t.path, ['read-tree', '--reset', '-u', content])
  await git(t.path, ['update-ref', '--no-deref', 'HEAD', base])
  return { ...t, base }
}

// Start a merged thread's next piece of work from the project as it is now.
export async function refreshTree(t: ThreadTree, dir: string): Promise<ThreadTree> {
  const now = await snapshot(t.root, dir)
  return moveTree(t, now, now)
}

// Bring the project's newer changes into the thread's copy. Files both sides changed get conflict markers.
export async function catchUp(t: ThreadTree, dir: string): Promise<{ tree: ThreadTree; conflicts: string[] }> {
  const [ours, theirs] = [await snapshot(t.root, dir), await threadTree(t, dir)]
  let out = ''
  let conflicts: string[] = []
  const args = ['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${t.base}`, ours, theirs]
  try { out = await git(t.root, args) } catch (e) {
    if ((e as any).code !== 1) throw e
    out = String((e as any).stdout)
    conflicts = [...new Set(out.trim().split('\n').slice(1).filter(Boolean))].map((f) => shown(t, f))
  }
  return { tree: await moveTree(t, out.trim().split('\n')[0], ours), conflicts }
}
