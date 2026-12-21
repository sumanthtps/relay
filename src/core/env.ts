import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, delimiter } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const STRIPPED_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  'ELECTRON_RUN_AS_NODE'
]

export function cleanEnv(base: NodeJS.ProcessEnv = process.env, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const key of STRIPPED_ENV_KEYS) delete env[key]
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLAUDE_CODE_') && key !== 'CLAUDE_CODE_USE_BEDROCK') delete env[key]
  }
  env.PATH = searchPath(base.PATH)
  return { ...env, ...extra }
}

export function searchPath(existing = process.env.PATH ?? ''): string {
  const home = homedir()
  const extra = [
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
  const parts = existing.split(delimiter).filter(Boolean)
  for (const p of extra) if (!parts.includes(p)) parts.push(p)
  return parts.join(delimiter)
}

export function claudeDesktopBundledBinaries(home = homedir()): string[] {
  const root = join(home, 'Library', 'Application Support', 'Claude', 'claude-code')
  if (!existsSync(root)) return []
  const found: { path: string; mtime: number }[] = []
  for (const version of safeReaddir(root)) {
    for (const build of safeReaddir(join(root, version))) {
      const bin = join(root, version, build, 'claude.app', 'Contents', 'MacOS', 'claude')
      if (existsSync(bin)) found.push({ path: bin, mtime: statSync(bin).mtimeMs })
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime).map((f) => f.path)
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

export function findOnPath(name: string, pathValue = searchPath()): string | null {
  for (const dir of pathValue.split(delimiter)) {
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return null
}

export interface CliInfo {
  name: 'claude' | 'codex'
  path: string | null
  version: string | null
  source: 'path' | 'claude-desktop' | 'codex-desktop' | 'override' | 'missing'
}

export async function versionOf(bin: string): Promise<string | null> {
  try {
    const { stdout } = await run(bin, ['--version'], { env: cleanEnv(), timeout: 15000 })
    const m = stdout.match(/\d+\.\d+\.\d+/)
    return m ? m[0] : stdout.trim()
  } catch {
    return null
  }
}

export async function locateCli(name: 'claude' | 'codex', override?: string | null): Promise<CliInfo> {
  if (override && existsSync(override)) return { name, path: override, version: await versionOf(override), source: 'override' }
  const onPath = findOnPath(name)
  if (onPath) return { name, path: onPath, version: await versionOf(onPath), source: 'path' }
  if (name === 'claude') {
    for (const bin of claudeDesktopBundledBinaries()) {
      const version = await versionOf(bin)
      if (version) return { name, path: bin, version, source: 'claude-desktop' }
    }
  } else if (process.platform === 'darwin') {
    for (const root of ['/Applications', join(homedir(), 'Applications')]) {
      for (const app of ['ChatGPT.app', 'Codex.app']) {
        const bin = join(root, app, 'Contents', 'Resources', 'codex-cli', 'bin', 'codex')
        if (!existsSync(bin)) continue
        const version = await versionOf(bin)
        if (version) return { name, path: bin, version, source: 'codex-desktop' }
      }
    }
  }
  return { name, path: null, version: null, source: 'missing' }
}

export const INSTALL_COMMANDS: Record<'claude' | 'codex', string> = {
  claude: 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'npm install -g @openai/codex'
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export const MIN_VERSIONS = { claude: '2.1.300', codex: '0.170.0' }
