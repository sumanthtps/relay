import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { cleanEnv, findOnPath, searchPath } from './env'
import { ghPath, githubJson } from './review'
import type { GithubRepo } from '../shared/github'

const run = promisify(execFile)
export interface RepoName { owner: string; repo: string }

export function sameRepo(url: string, { owner, repo }: RepoName): boolean {
  return new RegExp(`[/:]${`${owner}/${repo}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.git)?/?$`, 'i').test(url.trim())
}

// The name of the remote that is this repository, or null when the folder is something else.
export async function remoteOf(folder: string, name: RepoName): Promise<string | null> {
  const out = await run('git', ['-C', folder, 'remote', '-v'], { timeout: 4000 }).then((x) => x.stdout, () => '')
  const hits = out.split('\n').flatMap((row) => { const [remote, url] = row.split(/\s+/); return remote && url && sameRepo(url, name) ? [remote] : [] })
  return hits.includes('origin') ? 'origin' : hits[0] ?? null
}

const isFolder = (path: string) => { try { return statSync(path).isDirectory() } catch { return false } }
const COMMON = ['Developer', 'Projects', 'Code', 'code', 'repos', 'Repos', 'src', 'git', 'GitHub', 'dev', 'work']

// The remote addresses written down in a folder. A worktree has a .git file instead of a folder, and is somebody's work in progress.
function urlsIn(folder: string): string[] {
  try { return readFileSync(join(folder, '.git', 'config'), 'utf8').split('\n').flatMap((row) => /^\s*url\s*=\s*(.+)$/.exec(row)?.[1] ?? []) } catch { return [] }
}

// Looks beside folders the person already works in. macOS asks before an app opens the guarded ones, so those are left alone.
function foldersNear(near: string[], home: string): Set<string> {
  const guarded = ['Documents', 'Desktop', 'Downloads', 'Library', 'Pictures', 'Movies', 'Music'].map((x) => join(home, x))
  const ok = (path: string) => path.startsWith(home + '/') && !guarded.some((x) => path === x || path.startsWith(x + '/'))
  const known = near.filter(ok)
  const parents = [...new Set([...known.map(dirname), ...COMMON.map((x) => join(home, x))])].filter((x) => x !== home && ok(x)).slice(0, 40)
  const beside = parents.flatMap((dir) => { try { return readdirSync(dir).filter((x) => !x.startsWith('.')).slice(0, 400).map((x) => join(dir, x)) } catch { return [] } })
  return new Set([...known, ...beside])
}

export async function findOnMac(name: RepoName, near: string[] = [], home = homedir()): Promise<string | null> {
  for (const folder of foldersNear(near, home)) if (urlsIn(folder).some((url) => sameRepo(url, name)) && await remoteOf(folder, name)) return folder
  return null
}

// Your repositories on GitHub, the ones changed last first, each with the folder it already has on this Mac.
export async function listRepos(near: string[] = [], home = homedir()): Promise<GithubRepo[]> {
  const rows: Omit<GithubRepo, 'folder'>[] = []
  for (let page = 1; page <= 5; page++) {
    const next = await githubJson<typeof rows>(['api', `user/repos?per_page=100&sort=pushed&page=${page}`, '--jq', '[.[] | {name: .full_name, private, about: (.description // "")}]'])
    rows.push(...next)
    if (next.length < 100) break
  }
  const here = [...new Set([...near, ...foldersNear(near, home)])].flatMap((folder) => urlsIn(folder).map((url) => ({ folder, url })))
  return rows.map((r) => {
    const [owner, repo] = r.name.split('/') as [string, string]
    return { ...r, folder: here.find((x) => sameRepo(x.url, { owner, repo }))?.folder ?? null }
  })
}

// A folder Thunder already works in, then one elsewhere on this Mac, and a new copy only when there is none.
export async function repoFolder(name: RepoName, near: string[] = [], home = homedir()): Promise<string> {
  for (const folder of near) if (isFolder(folder) && await remoteOf(folder, name)) return folder
  return await findOnMac(name, near, home) ?? await copyRepo(name)
}

const copying = new Map<string, Promise<string>>()

export function copyRepo(name: RepoName, into = join(homedir(), 'Documents', 'Thunder', 'Projects'), from = `https://github.com/${name.owner}/${name.repo}.git`): Promise<string> {
  const key = `${into}/${name.owner}/${name.repo}`.toLowerCase()
  const busy = copying.get(key)
  if (busy) return busy
  const work = (async () => {
    if (![name.owner, name.repo].every((x) => /^[\w.-]+$/.test(x) && !/^\.+$/.test(x))) throw new Error('That repository name is not valid.')
    const gh = ghPath(), git = findOnPath('git', searchPath())
    if (!gh || !git) throw new Error('Git and the GitHub CLI are needed to copy it.')
    mkdirSync(into, { recursive: true })
    let target = join(into, name.repo)
    for (let i = 2; existsSync(target); i++) {
      if (isFolder(target) && await remoteOf(target, name)) return target
      target = join(into, `${name.repo}-${i}`)
    }
    const part = mkdtempSync(join(into, '.copying-'))
    try {
      await run(git, ['-c', `credential.helper=!'${gh.replace(/'/g, `'\\''`)}' auth git-credential`, 'clone', '-q', from, join(part, 'repo')], { env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0' }, timeout: 15 * 60_000, maxBuffer: 10 * 1024 * 1024 })
      renameSync(join(part, 'repo'), target)
      return realpathSync(target)
    } catch {
      throw new Error(`Could not copy ${name.owner}/${name.repo} from GitHub. Check your connection, and that you can open it on GitHub.`)
    } finally {
      rmSync(part, { recursive: true, force: true })
    }
  })().finally(() => copying.delete(key))
  copying.set(key, work)
  return work
}
