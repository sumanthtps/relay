import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cleanEnv } from './env'
import { ghPath } from './review'

const run = promisify(execFile)

async function git(cwd: string, args: string[], allowFail = false): Promise<string> {
  try {
    const { stdout } = await run('git', args, { cwd, env: cleanEnv(), maxBuffer: 64 * 1024 * 1024, timeout: 60000 })
    return stdout
  } catch (e) {
    if (allowFail) return String((e as any).stdout ?? '')
    throw new Error(String((e as any).stderr || (e as Error).message).trim().slice(0, 400))
  }
}

export interface ChangedFile { path: string; added: number; removed: number; status: 'modified' | 'added' | 'deleted' | 'untracked' | 'renamed'; diff: string; staged?: 'all' | 'some' | 'none' }
export interface GitState { repo: boolean; root: string | null; branch: string | null; upstream: string | null; remote: string | null; ahead: number; behind: number; added: number; removed: number; files: ChangedFile[]; branches: string[]; truncated: boolean }

const MAX_FILES = 200

export async function gitState(cwd: string): Promise<GitState> {
  const empty: GitState = { repo: false, root: null, branch: null, upstream: null, remote: null, ahead: 0, behind: 0, added: 0, removed: 0, files: [], branches: [], truncated: false }
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'], true)).trim()
  if (!root) return empty
  const hasHead = !!(await git(root, ['rev-parse', '--verify', 'HEAD'], true)).trim()
  const branch = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], true)).trim() || null
  const upstream = (await git(root, ['rev-parse', '--abbrev-ref', '@{u}'], true)).trim() || null
  const remote = (await git(root, ['remote', 'get-url', 'origin'], true)).trim().replace(/^https:\/\/github\.com\//, '').replace(/^git@github\.com:/, '').replace(/\.git$/, '') || null
  let ahead = 0
  let behind = 0
  if (upstream) {
    const lr = (await git(root, ['rev-list', '--left-right', '--count', `${upstream}...HEAD`], true)).trim().split(/\s+/)
    behind = Number(lr[0] ?? 0) || 0
    ahead = Number(lr[1] ?? 0) || 0
  }
  const base = hasHead ? ['HEAD'] : []
  const numstat = (await git(root, ['diff', ...base, '--numstat', '-M'], true)).trim().split('\n').filter(Boolean)
  const nameStatus = new Map((await git(root, ['diff', ...base, '--name-status', '-M'], true)).trim().split('\n').filter(Boolean).map((l) => { const p = l.split('\t'); return [p[p.length - 1]!, p[0]!] as const }))
  const files: ChangedFile[] = []
  for (const l of numstat.slice(0, MAX_FILES)) {
    const [a, r, ...rest] = l.split('\t')
    const path = rest.join('\t').replace(/^.*=> /, '').replace(/[{}]/g, '')
    const st = nameStatus.get(path) ?? 'M'
    files.push({ path, added: Number(a) || 0, removed: Number(r) || 0, status: st.startsWith('A') ? 'added' : st.startsWith('D') ? 'deleted' : st.startsWith('R') ? 'renamed' : 'modified', diff: '' })
  }
  const cached = new Set((await git(root, ['diff', '--cached', '--name-only'], true)).trim().split('\n').filter(Boolean))
  const unstagedSet = new Set((await git(root, ['diff', '--name-only'], true)).trim().split('\n').filter(Boolean))
  for (const f of files) f.staged = cached.has(f.path) ? (unstagedSet.has(f.path) ? 'some' : 'all') : 'none'
  const untracked = (await git(root, ['ls-files', '--others', '--exclude-standard'], true)).trim().split('\n').filter(Boolean)
  for (const p of untracked.slice(0, Math.max(0, MAX_FILES - files.length))) {
    const d = await git(root, ['diff', '--no-index', '--', '/dev/null', p], true)
    files.push({ path: p, added: d.split('\n').filter((x) => x.startsWith('+') && !x.startsWith('+++')).length, removed: 0, status: 'untracked', diff: d, staged: 'none' })
  }
  for (const f of files) if (!f.diff) f.diff = await git(root, ['diff', ...base, '-M', '--', f.path], true)
  const branches = (await git(root, ['branch', '--format=%(refname:short)'], true)).trim().split('\n').filter(Boolean).slice(0, 50)
  return { repo: true, root, branch, upstream, remote, ahead, behind, added: files.reduce((s, f) => s + f.added, 0), removed: files.reduce((s, f) => s + f.removed, 0), files, branches, truncated: numstat.length + untracked.length > MAX_FILES }
}

export function combinedDiff(st: GitState): string {
  return st.files.map((f) => f.diff).join('\n')
}

export async function gitCommit(cwd: string, message: string, paths?: string[]): Promise<string> {
  if (!message.trim()) throw new Error('Write a commit message')
  if (paths?.length) await git(cwd, ['add', '--', ...paths])
  else await git(cwd, ['add', '-A'])
  await git(cwd, ['commit', '-m', message.trim()])
  return (await git(cwd, ['rev-parse', '--short', 'HEAD'])).trim()
}

export async function gitPush(cwd: string): Promise<string> {
  const out = await run('git', ['push', '-u', 'origin', 'HEAD'], { cwd, env: cleanEnv(), timeout: 120000 }).then((r) => `${r.stdout}${r.stderr}`).catch((e) => { throw new Error(String(e.stderr || e.message).trim().slice(0, 400)) })
  return out.trim().split('\n').slice(-2).join(' ')
}

export async function gitSwitch(cwd: string, branch: string, create = false): Promise<void> {
  if (!/^[\w./-]+$/.test(branch)) throw new Error('Use letters, digits, dots, dashes and slashes in branch names')
  await git(cwd, create ? ['switch', '-c', branch] : ['switch', branch])
}

export async function openPr(cwd: string): Promise<string> {
  const gh = ghPath()
  if (!gh) throw new Error('GitHub CLI (gh) is not installed')
  const env = cleanEnv()
  delete env.GITHUB_TOKEN
  delete env.GH_TOKEN
  const existing = await run(gh, ['pr', 'view', '--json', 'url', '--jq', '.url'], { cwd, env, timeout: 30000 }).then((r) => r.stdout.trim()).catch(() => '')
  if (existing) return existing
  const r = await run(gh, ['pr', 'create', '--fill', '--draft'], { cwd, env, timeout: 60000 }).catch((e) => { throw new Error(String(e.stderr || e.message).trim().slice(0, 400)) })
  return (r.stdout.trim().split('\n').find((l) => l.startsWith('https://')) ?? r.stdout.trim())
}

export type ReviewScope = 'all' | 'unstaged' | 'staged' | 'branch' | 'commit'

export async function scopedDiff(cwd: string, scope: ReviewScope, st: GitState): Promise<{ diff: string; label: string }> {
  if (scope === 'all') return { diff: combinedDiff(st), label: 'All uncommitted changes' }
  if (scope === 'unstaged') return { diff: await git(cwd, ['diff', '--no-color', '--no-ext-diff']), label: 'Unstaged changes' }
  if (scope === 'staged') return { diff: await git(cwd, ['diff', '--cached', '--no-color', '--no-ext-diff']), label: 'Staged changes' }
  if (scope === 'commit') return { diff: await git(cwd, ['show', '--no-color', '--no-ext-diff', '--format=', 'HEAD']), label: 'Last commit' }
  const head = (await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], true)).trim()
  const candidates = [head, 'origin/main', 'origin/master', 'main', 'master'].filter(Boolean)
  for (const base of candidates) {
    if (!(await git(cwd, ['rev-parse', '--verify', base], true)).trim()) continue
    return { diff: await git(cwd, ['diff', '--no-color', '--no-ext-diff', `${base}...HEAD`]), label: `Branch against ${base}` }
  }
  throw new Error('Could not find a base branch to compare against')
}

export function reviewRules(text: string): string {
  const m = /^##\s+Code Review Rules\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(text)
  return m ? m[1]!.trim() : ''
}

export function changedPaths(diff: string): string[] {
  return [...new Set([...diff.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((m) => m[1]!))]
}

export function agentsFilesFor(paths: string[]): string[] {
  const dirs = new Set<string>([''])
  for (const p of paths) {
    const parts = p.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  return [...dirs].sort((a, b) => a.length - b.length).slice(0, 12).map((d) => (d ? d + '/' : '') + 'AGENTS.md')
}

function safePath(root: string, path: string): string {
  if (!path || path.startsWith('/') || path.split('/').includes('..')) throw new Error('Invalid path')
  return path
}

export async function gitStage(cwd: string, path: string, on: boolean): Promise<void> {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim()
  const p = safePath(root, path)
  if (on) await git(root, ['add', '--', p])
  else await git(root, ['restore', '--staged', '--', p])
}

export async function gitRevert(cwd: string, path: string): Promise<void> {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim()
  const p = safePath(root, path)
  const tracked = (await git(root, ['ls-files', '--error-unmatch', '--', p], true)).trim()
  if (tracked) await git(root, ['restore', '--staged', '--worktree', '--source=HEAD', '--', p])
  else await git(root, ['clean', '-f', '--', p])
}
