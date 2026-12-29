import { execFile } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import type { FirstLook } from '../shared/firstLook'
import { findChecks } from './checks'
import { cleanEnv } from './env'
import { repoRisks } from './repoSafety'
import { repoOf } from './trees'

const run = promisify(execFile)
const MAX = 5000
const SKIP = new Set(['node_modules', 'venv', 'dist', 'build', 'target', 'Pods', 'Library'])

const read = (path: string): string => { try { return statSync(path).size < 1e6 ? readFileSync(path, 'utf8') : '' } catch { return '' } }

// A folder that was only just picked must not run anything through its own Git settings.
async function git(cwd: string, args: string[]): Promise<string> {
  try { return (await run('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, env: cleanEnv(), maxBuffer: 64 * 1024 * 1024, timeout: 10_000 })).stdout } catch { return '' }
}

async function count(folder: string): Promise<{ files: number; more: boolean }> {
  let files = 0
  const todo = [folder]
  while (todo.length) {
    for (const e of await readdir(todo.pop()!, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.')) continue
      if (e.isDirectory()) { if (!SKIP.has(e.name)) todo.push(join(e.parentPath, e.name)) }
      else if (e.isFile() && ++files >= MAX) return { files, more: true }
    }
  }
  return { files, more: false }
}

export function nameOf(folder: string): string {
  const words = basename(folder).replace(/[-_.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 80)
}

const WEB: [string, string][] = [['electron', 'Electron'], ['react-native', 'React Native'], ['next', 'Next.js'], ['svelte', 'Svelte'], ['vue', 'Vue'], ['react', 'React']]

async function kindOf(folder: string): Promise<string | null> {
  const has = (name: string) => existsSync(join(folder, name))
  const top = await readdir(folder).catch(() => [] as string[])
  if (has('package.json')) {
    let pkg: any = {}
    try { pkg = JSON.parse(read(join(folder, 'package.json'))) ?? {} } catch { /* The rest of the folder still counts. */ }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }
    const main = WEB.find(([k]) => k in deps)?.[1]
    const lang = 'typescript' in deps || has('tsconfig.json') ? 'TypeScript' : 'JavaScript'
    return main ? `${main} app in ${lang}` : `${lang} project`
  }
  if (has('Package.swift') || top.some((f) => /\.(xcodeproj|xcworkspace)$/.test(f))) return 'Swift project'
  if (has('Cargo.toml')) return 'Rust project'
  if (has('go.mod')) return 'Go project'
  if (has('pyproject.toml') || has('requirements.txt') || has('setup.py')) return 'Python project'
  if (has('build.gradle') || has('build.gradle.kts') || has('pom.xml')) return 'Java or Kotlin project'
  return null
}

// Read on this Mac only, without a model, so it is quick and costs nothing.
export async function firstLook(path: string): Promise<FirstLook> {
  const look: FirstLook = { path, folder: false, repo: false, files: null, more: false, name: '', instructions: '', tasks: [], known: false, risks: 0 }
  try { look.folder = statSync(path).isDirectory() } catch { return look }
  if (!look.folder) return look
  look.name = nameOf(path)
  look.risks = (await repoRisks(path)).length
  look.repo = !!await repoOf(path)
  const listed = look.repo ? (await git(path, ['ls-files', '-co', '--exclude-standard', '-z'])).split('\0').filter(Boolean).length : 0
  if (listed) look.files = listed
  // Counting the whole home folder would take long and make macOS ask about every part of it.
  else if (path !== homedir() && path !== '/') Object.assign(look, await count(path))
  if (!look.files) return look

  const kind = await kindOf(path)
  const checks = findChecks(path)
  const say = checks.filter((c) => c.kind !== 'format').map((c) => c.command)
  // Claude Code reads CLAUDE.md and Codex reads AGENTS.md. With one of them, the other tool has to be told.
  const own = ['CLAUDE.md', 'AGENTS.md'].filter((f) => existsSync(join(path, f)))
  look.instructions = [
    kind && `${kind}.`,
    own.length === 1 && `Follow ${own[0]}.`,
    say.length && `Run ${say.join(', ').replace(/, ([^,]*)$/, ' and $1')} before finishing.`
  ].filter(Boolean).join(' ')

  if (!kind) {
    look.tasks = ['Sum up what is in this folder', 'List what is missing or out of date']
    return look
  }
  const todos = look.repo ? (await git(path, ['grep', '-cIwE', '--no-textconv', 'TODO|FIXME'])).split('\n').reduce((n, l) => n + (Number(l.slice(l.lastIndexOf(':') + 1)) || 0), 0) : 0
  const readme = (await readdir(path).catch(() => [] as string[])).some((f) => /^readme/i.test(f))
  look.tasks = [
    'Explain how the project is built',
    checks.some((c) => c.kind === 'test') ? 'Run the tests and fix what fails' : 'Add tests for the most important part',
    todos ? `Go through the ${todos === 1 ? 'one TODO note' : `${todos} TODO notes`} in the code` : readme ? 'List what is out of date' : 'Write a README'
  ]
  return look
}
