import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import type { FileRow, TidyMove, TidyPlan } from '../shared/types'
import { pathInside } from './policy'

const SKIP = new Set(['node_modules', 'Library', '__pycache__'])
const visible = (n: string) => !n.startsWith('.') && n !== 'Icon\r'

// The home folder’s own folders belong to macOS.
const HOME = new Set(['Library', 'Applications', 'Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public'])
export const belongsToMac = (path: string, home = homedir()) => dirname(path) === home && HOME.has(basename(path)) || pathInside(path, join(home, 'Library')) && !pathInside(path, join(home, 'Library', 'Mobile Documents')) && !pathInside(path, join(home, 'Library', 'CloudStorage'))

export function listFolder(dir: string): FileRow[] {
  return readdirSync(dir).filter((n) => visible(n) && !(n === 'Library' && dir === homedir())).slice(0, 2000).flatMap((name) => {
    const path = join(dir, name)
    try {
      const st = statSync(path)
      return [{ name, path, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, at: st.mtimeMs }]
    } catch { return [] }
  }).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }))
}

export function findFiles(root: string, words: string, limit = 100): FileRow[] {
  const want = words.toLowerCase().split(/\s+/).filter(Boolean)
  const out: FileRow[] = []
  let seen = 0
  const queue = [root]
  while (queue.length && out.length < limit && seen < 30_000) {
    const dir = queue.shift()!
    let rows
    try { rows = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const r of rows) {
      seen++
      if (!visible(r.name) || SKIP.has(r.name)) continue
      const path = join(dir, r.name)
      if (want.every((w) => r.name.toLowerCase().includes(w))) {
        try { const st = statSync(path); out.push({ name: r.name, path, dir: st.isDirectory(), size: st.size, at: st.mtimeMs }) } catch { /* Gone, or a broken link. */ }
      }
      if (r.isDirectory() && !/\.(app|photoslibrary|bundle)$/.test(r.name)) queue.push(path)
    }
  }
  return out.slice(0, limit)
}

// Turns what a model suggests into moves that can be done and undone. Nothing is touched here.
export function planMoves(root: string, moves: TidyMove[]): TidyPlan {
  if (!moves.length) throw new Error('No moves were given.')
  if (moves.length > 500) throw new Error('Plan up to 500 files at a time.')
  const from = new Set<string>()
  const to = new Set<string>()
  const out: TidyMove[] = []
  for (const m of moves) {
    const a = resolve(root, m.from)
    const b = resolve(root, m.to)
    const name = relative(root, a)
    if (!pathInside(a, root) || !pathInside(b, root) || a === resolve(root)) throw new Error(`${m.from}: only files inside this chat’s folder can be moved.`)
    if (name.split(sep).some((p) => p.startsWith('.')) || relative(root, b).split(sep).some((p) => p.startsWith('.'))) throw new Error(`${name}: hidden files stay where they are.`)
    if (belongsToMac(a) || belongsToMac(b)) throw new Error(`${name}: macOS uses that folder, so it stays where it is.`)
    if (!existsSync(a)) throw new Error(`${name} does not exist.`)
    if (lstatSync(a).isDirectory() && b.startsWith(a + sep)) throw new Error(`${name} cannot go inside itself.`)
    if (extname(a).toLowerCase() !== extname(b).toLowerCase() && !lstatSync(a).isDirectory()) throw new Error(`${name}: keep the file’s ending.`)
    if (from.has(a)) throw new Error(`${name} is in the plan twice.`)
    if (a === b) continue
    if (to.has(b.toLowerCase())) throw new Error(`Two files would both become ${relative(root, b)}.`)
    from.add(a)
    to.add(b.toLowerCase())
    out.push({ from: name, to: relative(root, b) })
  }
  for (const m of out) if (existsSync(join(root, m.to)) && !from.has(join(root, m.to)) && join(root, m.to).toLowerCase() !== join(root, m.from).toLowerCase()) throw new Error(`${m.to} already exists.`)
  if (!out.length) throw new Error('Everything is already in place.')
  return { root, moves: out, state: 'planned', made: [], error: null }
}

// The only step that moves anything. It never writes over a file.
export function applyMoves(plan: TidyPlan): TidyPlan {
  const checked = planMoves(plan.root, plan.moves)
  const done: TidyMove[] = []
  const made: string[] = []
  let error: string | null = null
  const makeDir = (dir: string) => {
    const need: string[] = []
    for (let d = dir; !existsSync(d) && pathInside(d, plan.root); d = dirname(d)) need.unshift(d)
    for (const d of need) { mkdirSync(d); made.push(relative(plan.root, d)) }
  }
  // Files that take another's place wait until that one has moved.
  let left = checked.moves
  while (left.length && !error) {
    const ready = left.filter((m) => !existsSync(join(plan.root, m.to)) || join(plan.root, m.to).toLowerCase() === join(plan.root, m.from).toLowerCase())
    if (!ready.length) { error = `${left[0]!.to} is taken, so the rest stayed where they were.`; break }
    for (const m of ready) {
      try {
        makeDir(dirname(join(plan.root, m.to)))
        renameSync(join(plan.root, m.from), join(plan.root, m.to))
        done.push(m)
      } catch (e) { error = `${basename(m.from)} could not be moved: ${(e as Error).message}`; break }
    }
    left = left.filter((m) => !done.includes(m))
  }
  return { ...plan, moves: done, made, state: 'moved', error }
}

export function undoMoves(plan: TidyPlan): { back: number; stuck: string[] } {
  const stuck: string[] = []
  let back = 0
  for (const m of [...plan.moves].reverse()) {
    const a = join(plan.root, m.from)
    const b = join(plan.root, m.to)
    if (!existsSync(b) || existsSync(a) && a.toLowerCase() !== b.toLowerCase()) { stuck.push(m.to); continue }
    mkdirSync(dirname(a), { recursive: true })
    renameSync(b, a)
    back++
  }
  // Takes away only folders it made, and only if nothing is in them.
  for (const d of [...plan.made].reverse()) try { rmdirSync(join(plan.root, d)) } catch { /* Something is in it now. */ }
  return { back, stuck }
}
