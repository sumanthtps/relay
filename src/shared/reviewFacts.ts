import { parseDiff, type DLine } from './reviewDiff'
import type { FileRisk } from './reviewRisk'

// Everything here is worked out from the changed lines alone, so it uses no plan and is there at once.
export interface Fact { kind: string; text: string; tone: 'no' | ''; file: string; line: number | null }

const word = (s: string) => s.replace(/_/g, '')
const KEYS = [
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/, /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{36}/, /\bgithub_pat_[A-Za-z0-9_]{50}/, /\bxox[abprs]-[A-Za-z0-9-]{20}/,
  /\bsk-[A-Za-z0-9_-]{32}/, /\b[sr]k_live_[A-Za-z0-9]{20}/, /\bAIza[0-9A-Za-z_-]{35}/, /\b[a-z][a-z0-9+]*:\/\/[^\s:/@"'`$<{]+:[^\s@/"'`$<{]{6,}@[\w.-]+/i
]
const STOP = /^\s*(?:debugger;?|breakpoint\(\)|(?:import pdb; ?)?pdb\.set_trace\(\)|binding\.(?:pry|irb))\s*$/
const ONLY = /^\s*(?:(?:it|test|describe|context)\.only|fit|fdescribe)\s*\(/
const PRINT = /^\s*console\.(?:log|debug)\(/
const PACKAGE = /^\s*"((?:@[\w.-]+\/)?[\w.-]+)"\s*:\s*"(?:[~^]|>=)?\d+(?:\.\d+)+[^"]*",?\s*$/
const CODE = /\.(?:[cm]?[jt]sx?|py|go|rb|rs|java|kt|swift|php|cs|c|cc|cpp|h|scala|vue|svelte)$/i

export function instantFacts(diff: string, files: Pick<FileRisk, 'path' | 'kind'>[]): Fact[] {
  const kind = new Map(files.map((f) => [f.path, f.kind])), out: Fact[] = []
  const found = new Map<string, { fact: Fact; count: number }>()
  const put = (key: string, tone: Fact['tone'], one: string, many: (n: number) => string, file: string, line: number | null) => {
    const was = found.get(key)
    if (was) { was.count++; was.fact.text = many(was.count) } else found.set(key, { count: 1, fact: { kind: key, text: one, tone, file, line } })
  }
  for (const [path, hunks] of parseDiff(diff)) {
    const rows = hunks.flat(), test = kind.get(path) === 'test'
    const before = new Set(rows.flatMap((r) => { const name = r.t === '-' && PACKAGE.exec(r.text)?.[1]; return name ? [name] : [] }))
    for (const { t, text, n } of rows) {
      if (t !== '+') continue
      if (KEYS.some((re) => re.test(text))) put('key', 'no', 'Something that looks like a key or password was added', (c) => `${c} lines look like they hold a key or password`, path, n)
      if (/^(?:<{7}|>{7}) /.test(text)) put('conflict', 'no', 'A merge conflict was left in the code', () => 'Merge conflicts were left in the code', path, n)
      if (STOP.test(text)) put('stop', 'no', 'A debugging stop was left in the code', (c) => `${c} debugging stops were left in the code`, path, n)
      if (ONLY.test(text) && test) put('only', 'no', 'One test is set to run alone, so the others are skipped', (c) => `${c} tests are set to run alone, so the others are skipped`, path, n)
      if (PRINT.test(text) && !test && CODE.test(path)) put('print', '', 'One console.log was added', (c) => `${c} console.log lines were added`, path, n)
      const name = /(^|\/)package\.json$/.test(path) && PACKAGE.exec(text)?.[1]
      if (name && !before.has(name) && !['version', 'node', 'npm'].includes(name)) out.push({ kind: 'package', text: `New package: ${name}`, tone: '', file: path, line: n })
    }
  }
  return [...[...found.values()].map((x) => x.fact).sort((a, b) => Number(b.tone === 'no') - Number(a.tone === 'no')), ...out.slice(0, 8)]
}

const stem = (path: string) => word(path.split('/').pop()!.replace(/\.[^.]+$/, '').replace(/[._-]?(?:test|spec)$/i, '').replace(/^test_/, '')).toLowerCase()

// Code that grew while no test with the same name changed. It cannot see tests that go by another name.
export function untested(files: FileRisk[]): string[] {
  const tests = new Set(files.filter((f) => f.kind === 'test').map((f) => stem(f.path)))
  return files.filter((f) => (f.kind === 'risky' || f.kind === 'normal') && CODE.test(f.path) && (f.added ?? 0) >= 5 && !tests.has(stem(f.path))).sort((a, b) => a.order - b.order).map((f) => f.path)
}

const plain = (text: string) => text.replace(/\s+/g, ' ').trim()

// Blocks of three lines or more that left one place and turned up in another, word for word.
export function movedLines(diff: string): Map<string, Set<string>> {
  const gone: { path: string; row: DLine }[][] = [], came: typeof gone = []
  for (const [path, hunks] of parseDiff(diff)) for (const hunk of hunks) {
    let last = ''
    for (const row of hunk) {
      if (row.t !== ' ') { const list = row.t === '-' ? gone : came; if (last !== row.t) list.push([]); list.at(-1)!.push({ path, row }) }
      last = row.t
    }
  }
  const at = new Map<string, [number, number][]>()
  gone.forEach((run, i) => run.forEach(({ row }, k) => { const key = plain(row.text); if (key.length > 3) at.set(key, [...(at.get(key) ?? []), [i, k]]) }))
  const out = new Map<string, Set<string>>()
  const mark = ({ path, row }: { path: string; row: DLine }) => out.set(path, (out.get(path) ?? new Set()).add(row.t === '-' ? `o${row.o}` : `n${row.n}`))
  for (const run of came) for (let k = 0; k < run.length;) {
    let best = 0, from: [number, number] = [0, 0]
    for (const [i, j] of (at.get(plain(run[k]!.row.text)) ?? []).slice(0, 20)) {
      let n = 0
      while (run[k + n] && gone[i]![j + n] && plain(run[k + n]!.row.text) === plain(gone[i]![j + n]!.row.text)) n++
      if (n > best) { best = n; from = [i, j] }
    }
    const block = run.slice(k, k + best)
    if (block.filter((x) => /\w{2}/.test(x.row.text)).length >= 3) { block.forEach(mark); gone[from[0]]!.slice(from[1], from[1] + best).forEach(mark); k += best } else k++
  }
  return out
}

export interface NameChange { name: string; how: 'gone' | 'changed'; file: string; line: number | null }
const DECLARED = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|interface|type|enum)\s+([\w$]+)(.*)/, /^(?:async\s+)?(?:def|class)\s+(\w+)(.*)/,
  /^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)(.*)/, /^\s*public\s+(?:static\s+)?[\w<>[\], ]+\s(\w+)(\s*\(.*)/
]
const declared = (text: string) => { for (const re of DECLARED) { const m = re.exec(text); if (m) return { name: m[1]!, shape: plain(m[2]!.replace(/(?:=>|\{\s*$|:\s*$).*$/, '')) } } return null }

// Names other files may use that were taken away, or now take something else.
export function nameChanges(diff: string): NameChange[] {
  const now = new Map<string, Set<string>>(), was: (NameChange & { shape: string })[] = []
  for (const [path, hunks] of parseDiff(diff)) for (const row of hunks.flat()) {
    const d = declared(row.text)
    if (!d || d.name.length < 4) continue
    if (row.t === '-') was.push({ name: d.name, how: 'gone', file: path, line: row.o, shape: d.shape })
    else now.set(d.name, (now.get(d.name) ?? new Set()).add(d.shape))
  }
  return [...new Map(was.flatMap(({ shape, ...x }): [string, NameChange][] => {
    const shapes = now.get(x.name)
    if (!shapes) return [[x.name, x]]
    return shapes.has(shape) || !shape.includes('(') ? [] : [[x.name, { ...x, how: 'changed', line: null }]]
  })).values()].slice(0, 12)
}
