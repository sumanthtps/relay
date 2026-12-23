import { execFile, spawn } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { cleanEnv, findOnPath, searchPath } from './env'
import { ghPath, githubJson, type PrRef } from './review'
import type { ReviewProof } from './codereview'

const run = promisify(execFile)
const RUNNERS = ['node', 'python3', 'go', 'cargo', 'ruby', 'bun', 'deno', 'swift']
const LIMIT = 90_000

export interface ProofPlan { file: string; code: string; command: string[] }
export const PROOF_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['file', 'code', 'command'],
  properties: { file: { type: 'string' }, code: { type: 'string' }, command: { type: 'array', maxItems: 12, items: { type: 'string' } } }
}

export function sandboxProfile(folder: string): string {
  const own = JSON.stringify(folder)
  return [
    '(version 1)', '(deny default)', '(allow process-fork)', '(allow process-exec*)', '(allow signal (target same-sandbox))', '(allow sysctl-read)',
    '(allow file-read*)',
    '(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/Library/Keychains") (subpath "/private/var/db") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/etc/ssh"))',
    '(allow file-read-metadata)',
    `(allow file-read* file-write* (subpath ${own}))`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))'
  ].join('\n')
}

export function readVerdict(output: string): Pick<ReviewProof, 'status' | 'text'> {
  const line = output.split('\n').findLast((row) => /^\s*(NOT PROVEN|PROVEN):/.test(row))
  if (!line) return { status: 'unclear', text: 'The test did not reach an answer.' }
  const text = line.replace(/^\s*(NOT PROVEN|PROVEN):\s*/, '').trim().slice(0, 300)
  return /^\s*PROVEN:/.test(line) ? { status: 'proven', text: text || 'The test shows the problem.' } : { status: 'refuted', text: text || 'The test could not cause the problem.' }
}

// True when the code comes from someone who cannot already push to the repository.
export async function fromOutside(pr: PrRef): Promise<boolean> {
  const row = await githubJson<{ author_association?: string; head?: { repo?: { full_name?: string } | null }; base?: { repo?: { full_name?: string } } }>(['api', `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`])
  return !['OWNER', 'MEMBER', 'COLLABORATOR'].includes(row.author_association ?? '') || !row.head?.repo || row.head.repo.full_name !== row.base?.repo?.full_name
}

export async function copyAt(pr: PrRef & { commit: string }, signal: AbortSignal): Promise<string> {
  const gh = ghPath()
  const git = findOnPath('git', searchPath())
  if (!gh || !git) throw new Error('Git and the GitHub CLI are needed to make a copy.')
  if (!/^[0-9a-f]{40}$/i.test(pr.commit)) throw new Error('Review it again first, so the copy matches the code you see.')
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'thunder-proof-')))
  const env = { ...cleanEnv(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' }
  const at = (args: string[]) => run(git, ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', '-c', 'core.fsmonitor=false', ...args], { cwd: folder, env, signal, timeout: 120_000, maxBuffer: 10 * 1024 * 1024 })
  try {
    await at(['init', '-q'])
    await at(['-c', `credential.helper=!'${gh.replace(/'/g, `'\\''`)}' auth git-credential`, 'fetch', '-q', '--depth', '1', '--no-tags', `https://github.com/${pr.owner}/${pr.repo}.git`, pr.commit])
    await at(['checkout', '-q', '--detach', 'FETCH_HEAD'])
    rmSync(join(folder, '.git'), { recursive: true, force: true })
    return folder
  } catch (error) {
    rmSync(folder, { recursive: true, force: true })
    if (signal.aborted) throw error
    throw new Error('Could not copy the code from GitHub.')
  }
}

const LOCKS = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']

// Installed packages come from the person's own checkout, and only when the lock file is the same.
export async function borrowPackages(folder: string, repo: string, projects: string[]): Promise<boolean> {
  const lock = LOCKS.find((name) => existsSync(join(folder, name)))
  if (!lock) return false
  for (const path of projects) {
    try {
      const { stdout } = await run('git', ['-C', path, 'remote', 'get-url', 'origin'], { timeout: 4000 })
      if (!stdout.trim().toLowerCase().replace(/\.git$/, '').endsWith(repo.toLowerCase())) continue
      const modules = join(path, 'node_modules')
      if (lstatSync(modules).isSymbolicLink() || readFileSync(join(path, lock), 'utf8') !== readFileSync(join(folder, lock), 'utf8')) continue
      await run('/bin/cp', ['-Rc', modules, join(folder, 'node_modules')], { timeout: 90_000 }).catch(() => cpSync(modules, join(folder, 'node_modules'), { recursive: true }))
      return true
    } catch { }
  }
  return false
}

export function checkPlan(folder: string, value: any): ProofPlan {
  const file = String(value?.file ?? '')
  const code = String(value?.code ?? '')
  const command = Array.isArray(value?.command) ? value.command.map(String) : []
  const target = resolve(folder, file)
  if (!file || relative(folder, target).startsWith('..') || !target.startsWith(folder + sep) || existsSync(target)) throw new Error('The test had to go in a new file.')
  if (!code.trim() || code.length > 60_000 || !RUNNERS.includes(command[0])) throw new Error('No test could be written for this one.')
  return { file, code, command }
}

export async function runProof(folder: string, plan: ProofPlan, signal: AbortSignal): Promise<{ output: string; timedOut: boolean }> {
  const bin = findOnPath(plan.command[0]!, searchPath())
  if (!bin || !existsSync('/usr/bin/sandbox-exec')) throw new Error(`${plan.command[0]} is not installed on this Mac.`)
  const target = join(folder, plan.file)
  mkdirSync(dirname(target), { recursive: true })
  if (!realpathSync(dirname(target)).startsWith(folder)) throw new Error('The test had to stay in the copy.')
  writeFileSync(target, plan.code)
  const real = realpathSync(bin)
  if (real.startsWith('/Users/')) throw new Error(`${plan.command[0]} is installed in your home folder, which the test may not open.`)
  const env = { PATH: `${dirname(bin)}:/usr/bin:/bin`, HOME: folder, TMPDIR: folder, LANG: 'en_US.UTF-8', CI: '1', NO_COLOR: '1', GOFLAGS: '-mod=mod', GOPROXY: 'off', GOCACHE: join(folder, '.gocache') }
  return new Promise((done, fail) => {
    const child = spawn('/usr/bin/sandbox-exec', ['-p', sandboxProfile(folder), real, ...plan.command.slice(1)], { cwd: folder, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    let timedOut = false
    const kill = () => { try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') } }
    const timer = setTimeout(() => { timedOut = true; kill() }, LIMIT)
    signal.addEventListener('abort', kill, { once: true })
    const add = (data: Buffer) => { output = (output + data.toString('utf8')).slice(-40_000) }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    child.on('error', fail)
    child.on('close', () => { clearTimeout(timer); signal.removeEventListener('abort', kill); kill(); done({ output, timedOut }) })
  })
}
