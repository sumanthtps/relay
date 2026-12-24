import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { promisify } from 'node:util'
import { cleanEnv } from './env'
import type { RewindFile } from '../shared/types'

// Keeps how a chat's folder looked before each message, in a store of Thunder's own. The folder's Git history is never touched.
const run = promisify(execFile)
const MAX_BYTES = 300 * 1024 * 1024
const MAX_FILES = 40_000
const KEEP_DAYS = 30
const WHO = ['-c', 'user.name=Thunder', '-c', 'user.email=thunder@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false']
// Secrets are never copied, so they are never put back either.
const LEFT_OUT = ['.DS_Store', 'node_modules/', '.venv/', 'venv/', '__pycache__/', '.env', '.env.*', '!.env.example', '!.env.sample', '*.pem', '*.key', '*.p12', 'id_rsa*', 'id_ed25519*', '.netrc', 'credentials.json']

export class CannotKeep extends Error {}

export interface Marked { tree: string; nested: string[] }

export class Rewinder {
  private busy = new Map<string, Promise<unknown>>()
  private pruned = new Set<string>()

  constructor(private dir: string) {}

  private at(folder: string): string {
    return join(this.dir, `${createHash('sha1').update(realpathSync(folder)).digest('hex')}.git`)
  }

  private async git(folder: string, args: string[], index?: string): Promise<string> {
    const env = { ...cleanEnv(), GIT_DIR: this.at(folder), GIT_WORK_TREE: realpathSync(folder), GIT_LITERAL_PATHSPECS: '0', GIT_OPTIONAL_LOCKS: '0', ...(index ? { GIT_INDEX_FILE: index } : {}) }
    try {
      return (await run('git', [...WHO, ...args], { cwd: folder, env, maxBuffer: 256 * 1024 * 1024, timeout: 60_000 })).stdout
    } catch (e) {
      throw new Error(String((e as { stderr?: string }).stderr || (e as Error).message).trim().slice(0, 300))
    }
  }

  // One at a time for each folder, as they share an index.
  private inTurn<T>(folder: string, work: () => Promise<T>): Promise<T> {
    const key = this.at(folder)
    const next = (this.busy.get(key) ?? Promise.resolve()).catch(() => undefined).then(work)
    this.busy.set(key, next)
    return next
  }

  private async open(folder: string): Promise<void> {
    const real = realpathSync(folder)
    const home = realpathSync(homedir())
    if (real === '/' || real === home || home.startsWith(real + sep)) throw new CannotKeep('This chat works in your home folder, which is too big to keep copies of.')
    const store = this.at(folder)
    if (!existsSync(join(store, 'HEAD'))) {
      mkdirSync(store, { recursive: true, mode: 0o700 })
      await run('git', ['init', '-q', '--bare', store], { env: cleanEnv() })
      await this.git(folder, ['config', 'core.bare', 'false'])
    }
    mkdirSync(join(store, 'info'), { recursive: true })
    writeFileSync(join(store, 'info', 'exclude'), LEFT_OUT.join('\n') + '\n')
    // Keep files byte for byte, whatever the project's own rules say.
    writeFileSync(join(store, 'info', 'attributes'), '* -text -filter -ident -working-tree-encoding\n')
    if (!this.pruned.has(store)) {
      this.pruned.add(store)
      const old = (await this.git(folder, ['for-each-ref', '--format=%(refname) %(committerdate:unix)', 'refs/marks'])).split('\n').map((l) => l.split(' ')).filter(([ref, at]) => ref && Number(at) * 1000 < Date.now() - KEEP_DAYS * 86400_000)
      for (const [ref] of old) await this.git(folder, ['update-ref', '-d', ref!])
      if (old.length) await this.git(folder, ['gc', '-q', '--prune=now']).catch(() => undefined)
    }
  }

  private async take(folder: string): Promise<Marked> {
    await this.open(folder)
    const fresh = (await this.git(folder, ['ls-files', '-o', '--exclude-standard', '-z'])).split('\0').filter(Boolean)
    const nested = fresh.filter((f) => f.endsWith('/')).map((f) => f.slice(0, -1))
    let bytes = 0
    if (fresh.length > MAX_FILES) throw new CannotKeep('This folder has too many files to keep copies of.')
    for (const f of fresh) {
      try { bytes += lstatSync(join(folder, f)).size } catch { continue }
      if (bytes > MAX_BYTES) throw new CannotKeep('This folder is too big to keep copies of.')
    }
    await this.git(folder, ['add', '-A', '--', '.', ...nested.map((n) => `:(exclude,literal,top)${n}`)])
    return { tree: (await this.git(folder, ['write-tree'])).trim(), nested }
  }

  now(folder: string): Promise<Marked> {
    return this.inTurn(folder, () => this.take(folder))
  }

  async mark(folder: string, chat: string, message: string, still = () => true): Promise<Marked> {
    return this.inTurn(folder, async () => {
      const m = await this.take(folder)
      // Too late means the work may have begun, and this would no longer be how things were.
      if (still()) await this.hold(folder, m.tree, `refs/marks/${chat}/${message}`)
      return m
    })
  }

  private async hold(folder: string, tree: string, ref: string): Promise<void> {
    await this.git(folder, ['update-ref', ref, (await this.git(folder, ['commit-tree', tree, '-m', 'Thunder'])).trim()])
  }

  async find(folder: string, chat: string, message: string): Promise<string | null> {
    if (!existsSync(folder) || !existsSync(join(this.at(folder), 'HEAD'))) return null
    return this.git(folder, ['rev-parse', '--verify', '-q', `refs/marks/${chat}/${message}^{tree}`]).then((t) => t.trim() || null, () => null)
  }

  // Writes a tree to a new folder, away from the chat's own.
  async copy(folder: string, tree: string, to: string): Promise<void> {
    mkdirSync(to, { recursive: true, mode: 0o700 })
    const index = join(this.at(folder), `index-${randomUUID()}`)
    try {
      await this.git(folder, ['read-tree', tree], index)
      await this.git(folder, ['checkout-index', '-a', '-f', `--prefix=${to}/`], index)
    } finally { rmSync(index, { force: true }) }
  }

  diff(folder: string, from: string, to: string): Promise<string> {
    return this.git(folder, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', from, to])
  }

  async compare(folder: string, from: string, to: string): Promise<RewindFile[]> {
    const states = (await this.git(folder, ['diff', '--no-renames', '--name-status', '-z', from, to])).split('\0')
    const counts = new Map((await this.git(folder, ['diff', '--no-renames', '--numstat', '-z', from, to])).split('\0').filter(Boolean).map((l) => {
      const [added, removed, ...path] = l.split('\t')
      return [path.join('\t'), { added: Number(added) || 0, removed: Number(removed) || 0 }]
    }))
    const out: RewindFile[] = []
    for (let i = 0; i + 1 < states.length; i += 2) {
      const path = states[i + 1]!
      out.push({ path, change: states[i] === 'A' ? 'back' : states[i] === 'D' ? 'removed' : 'changed', ...(counts.get(path) ?? { added: 0, removed: 0 }) })
    }
    return out
  }

  // Makes the chosen files match a tree. Gives back how the folder then looks, and what would not change.
  async restore(folder: string, expected: string, to: string, paths: string[], undoRef: string): Promise<{ after: string; failed: string[] }> {
    return this.inTurn(folder, async () => {
      if ((await this.take(folder)).tree !== expected) throw new Error('Files changed while you were looking. Check the list again.')
      await this.hold(folder, expected, undoRef)
      const chosen = new Set(paths)
      const files = (await this.compare(folder, expected, to)).filter((f) => chosen.has(f.path))
      const root = realpathSync(folder)
      for (const f of files) if (f.change === 'removed') {
        const full = join(root, f.path)
        try {
          const parent = realpathSync(dirname(full))
          if (parent !== root && !parent.startsWith(root + sep)) continue
          unlinkSync(full)
          for (let d = dirname(full); d !== root && !readdirSync(d).length; d = dirname(d)) rmdirSync(d)
        } catch { /* Found again below, and reported. */ }
      }
      const back = files.filter((f) => f.change !== 'removed').map((f) => f.path)
      if (back.length) {
        const list = join(this.at(folder), `paths-${randomUUID()}`)
        writeFileSync(list, back.join('\0'))
        try { await this.git(folder, ['--literal-pathspecs', 'restore', `--source=${to}`, '--worktree', `--pathspec-from-file=${list}`, '--pathspec-file-nul']) }
        catch { /* Found again below, and reported. */ }
        finally { rmSync(list, { force: true }) }
      }
      const after = (await this.take(folder)).tree
      const left = (await this.compare(folder, after, to)).map((f) => f.path).filter((p) => chosen.has(p))
      return { after, failed: left }
    })
  }

  async forget(folder: string, chat: string): Promise<void> {
    if (!existsSync(folder) || !existsSync(join(this.at(folder), 'HEAD'))) return
    await this.inTurn(folder, async () => {
      for (const ref of (await this.git(folder, ['for-each-ref', '--format=%(refname)', `refs/marks/${chat}`])).split('\n').filter(Boolean)) await this.git(folder, ['update-ref', '-d', ref])
    })
  }

  async ignored(folder: string, paths: string[]): Promise<string[]> {
    if (!paths.length) return []
    return this.git(folder, ['check-ignore', '--no-index', '-z', '--', ...paths.slice(0, 500)]).then((o) => o.split('\0').filter(Boolean), () => [])
  }
}
