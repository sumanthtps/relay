import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { cleanEnv } from './env'
import { unwrapShell } from '../shared/shell'

const run = promisify(execFile)

// Says where a secret is and what kind it looks like. The value itself never leaves this file.
export interface SecretFinding { id: string; file: string; line: number; kind: string; commit: string }

const SALT = randomBytes(16)
const RULES: [kind: string, rule: RegExp][] = [
  ['Private key', /-----BEGIN (?:[A-Z]{2,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----/],
  ['AWS access key', /\b((?:AKIA|ASIA)[A-Z0-9]{16})\b/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})/],
  ['GitLab token', /\b(glpat-[\w-]{20,100})/],
  ['Slack token', /\b(xox[abeoprs]-[\w-]{16,250})/],
  ['Slack webhook', /hooks\.slack\.com\/services\/(T\w{6,20}\/B\w{6,20}\/\w{16,40})/],
  ['Stripe key', /\b([sr]k_live_[A-Za-z0-9]{16,200})/],
  ['Google key', /\b(AIza[\w-]{35})/],
  ['Anthropic key', /\b(sk-ant-[\w-]{20,250})/],
  ['OpenAI key', /\b(sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,250})/],
  ['npm token', /\b(npm_[A-Za-z0-9]{36})\b/],
  ['Hugging Face token', /\b(hf_[A-Za-z0-9]{30,60})\b/],
  ['SendGrid key', /\b(SG\.[\w-]{16,32}\.[\w-]{32,64})/],
  ['Signed token', /\b(eyJ[\w-]{10,2000}\.eyJ[\w-]{10,4000}\.[\w-]{20,1000})/],
  ['Address with a password in it', /:\/\/[^\s/:@"'`<>]{0,200}:([^\s@/"'`<>]{3,200})@[\w[]/]
]
const NAMED = /(?:pass(?:word|wd|phrase)|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[\w-]{0,30}["']?\s{0,4}(?::|=>?|:=)\s{0,4}(["'`])([^"'`\s]{12,400})\1/i
const ENV_LINE = /^\s*(?:export\s+)?[A-Za-z0-9_]{0,60}(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[A-Za-z0-9_]{0,40}\s*=\s*([^\s"'#]{10,400})/i
const PLACEHOLDER = /example|placeholder|change[-_]?me|your[-_]|dummy|redacted|^(?:pass(?:word)?|secret|token|user|pwd)$|^(.)\1+$|\$[{(A-Za-z]|\{\{|%[({s]|process\.env|environ|^<|^\[|\.\.\./i
const KEY_FILE = /(?:\.(?:p12|pfx|jks|keystore|kdbx)|(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519))$/i

function mixed(value: string): boolean {
  const counts = new Map<string, number>()
  for (const c of value) counts.set(c, (counts.get(c) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) bits -= n / value.length * Math.log2(n / value.length)
  return bits > 3.1 && /\d/.test(value) && /[A-Za-z]/.test(value)
}

const mark = (file: string, kind: string, value: string) => createHash('sha256').update(SALT).update(`${file}\0${kind}\0${value}`).digest('hex').slice(0, 20)

function secretIn(file: string, text: string): { kind: string; value: string } | null {
  if (text.length < 12) return null
  for (const [kind, rule] of RULES) {
    const m = rule.exec(text)
    if (m && !PLACEHOLDER.test(m[1] ?? '')) return { kind, value: m[1] ?? m[0] }
  }
  const named = NAMED.exec(text)
  if (named && !PLACEHOLDER.test(named[2]!) && mixed(named[2]!)) return { kind: 'Password or key', value: named[2]! }
  const env = /(?:^|\/)(?:\.env[\w.-]*|[\w.-]*\.(?:env|ini|properties|cfg|conf|toml|ya?ml))$/i.test(file) ? ENV_LINE.exec(text) : null
  return env && !PLACEHOLDER.test(env[1]!) && mixed(env[1]!) ? { kind: 'Password or key', value: env[1]! } : null
}

export function secretScanner() {
  const found = new Map<string, SecretFinding>()
  let commit = '', file = '', line = 0, oldLeft = 0, newLeft = 0, message = 0
  const look = (text: string) => {
    for (let at = 0; at < Math.max(1, text.length); at += 19_000) {
      const hit = secretIn(file, text.slice(at, at + 20_000))
      if (!hit) continue
      const id = mark(file, hit.kind, hit.value)
      // Newest commit first, so the first place seen is the one the person can still open.
      if (!found.has(id)) found.set(id, { id, file, line, kind: hit.kind, commit: commit.slice(0, 7) })
    }
  }
  const name = (raw: string) => raw.replace(/\t$/, '').replace(/^"(.*)"$/, (_, s: string) => s.replace(/\\(["\\])/g, '$1')).replace(/^b\//, '')
  return {
    found: () => [...found.values()],
    line(text: string) {
      if (oldLeft > 0 || newLeft > 0) {
        if (text[0] === '+') { look(text.slice(1)); line++; newLeft-- }
        else if (text[0] === '-') oldLeft--
        else if (text[0] !== '\\') { line++; oldLeft--; newLeft-- }
        return
      }
      if (text[0] === '\0') { commit = text.slice(1); file = 'Commit message'; line = 1; message = 1; return }
      if (text.startsWith('diff --git ')) { message = 0; return }
      if (message) { look(text); line = ++message; return }
      if (text.startsWith('+++ ')) {
        file = name(text.slice(4))
        if (KEY_FILE.test(file)) { const id = mark(file, 'Key file', ''); if (!found.has(id)) found.set(id, { id, file, line: 1, kind: 'Key file', commit: commit.slice(0, 7) }) }
        return
      }
      const binary = /^Binary files .* and (.*) differ$/.exec(text)
      if (binary && KEY_FILE.test(name(binary[1]!))) {
        file = name(binary[1]!)
        const id = mark(file, 'Key file', '')
        if (!found.has(id)) found.set(id, { id, file, line: 1, kind: 'Key file', commit: commit.slice(0, 7) })
        return
      }
      const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text)
      if (hunk) { oldLeft = Number(hunk[1] ?? 1); newLeft = Number(hunk[3] ?? 1); line = Number(hunk[2]) }
    }
  }
}

const SHOW = ['--no-color', '--no-ext-diff', '--no-textconv', '--unified=0', '--src-prefix=a/', '--dst-prefix=b/']

function feed(cwd: string, args: string[], scan: ReturnType<typeof secretScanner>, okCodes = [0]): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn('git', ['-c', 'core.quotePath=false', '-c', 'log.showSignature=false', ...args], { cwd, env: cleanEnv(), stdio: ['ignore', 'pipe', 'ignore'] })
    const timer = setTimeout(() => child.kill('SIGKILL'), 180_000)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const read = new Promise<void>((end) => lines.on('close', end))
    lines.on('line', (l) => scan.line(l))
    child.on('error', (e) => { clearTimeout(timer); fail(e) })
    child.on('close', (code) => { clearTimeout(timer); void read.then(() => okCodes.includes(code ?? -1) ? done() : fail(new Error('Could not check this push for secrets, so nothing was pushed.'))) })
  })
}

// Every line the push would add to the remote, commit by commit: a secret removed in a later commit still goes out.
export async function secretsToPush(cwd: string, refs: string[] = ['HEAD'], remote = 'origin'): Promise<SecretFinding[]> {
  const scan = secretScanner()
  await feed(cwd, ['log', '-p', '-M', '--diff-merges=remerge', '--format=%x00%H%n%B', ...SHOW, ...refs, '--not', `--remotes=${remote}`, '--'], scan)
  return scan.found()
}

async function secretsNotCommitted(cwd: string): Promise<SecretFinding[]> {
  const scan = secretScanner()
  scan.line('\0')
  await feed(cwd, ['diff', 'HEAD', ...SHOW], scan)
  const files = (await run('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd, env: cleanEnv(), maxBuffer: 16e6 })).stdout.split('\0').filter(Boolean)
  for (const f of files.slice(0, 500)) await feed(cwd, ['diff', '--no-index', ...SHOW, '--', '/dev/null', f], scan, [0, 1])
  return scan.found()
}

const PUSH = /\bgit((?:\s+-[cC]\s+(?:"[^"]*"|'[^']*'|\S+)|\s+--?[\w-]+(?:=\S+)?)*)\s+push\b([^\n;&|)]*)/g
const MOVE = /(?:^|[\n;&|{]|\b(?:do|then|else)\s)\s*(?:(cd|pushd)\s+("[^"]*"|'[^']*'|[^\s;&|)]+)|(popd)\b)|([()])/g
const bare = (word: string) => word.replace(/^(["'])(.*)\1$/, '$2')

// Where a command stands after `text`. What happens inside ( ) does not move what follows it.
function folderAfter(text: string, cwd: string): string {
  let folder = cwd
  const outer: { folder: string; back: string[] }[] = []
  let back: string[] = []
  const go = (word: string) => { const to = bare(word).replace(/^~(?=\/|$)/, homedir()); return isAbsolute(to) ? to : resolve(folder, to) }
  // The bracket is taken on its own first, so a cd right after it is still seen.
  for (const m of text.replace(/\(/g, '(\n').matchAll(MOVE)) {
    if (m[4] === '(') outer.push({ folder, back: [...back] })
    else if (m[4] === ')') { const was = outer.pop(); if (was) ({ folder, back } = was) }
    else if (m[3]) folder = back.pop() ?? folder
    else { if (m[1] === 'pushd') back.push(folder); folder = go(m[2]!) }
  }
  return folder
}

// For a push an agent asks to run. One command can push several repositories, and each is read. Null means it does not push.
export async function secretsInCommand(command: string, cwd: string): Promise<SecretFinding[] | null> {
  const text = unwrapShell(command)
  const pushes = [...text.matchAll(PUSH)].filter((p) => !/\s--dry-run\b/.test(p[2]!))
  if (!pushes.length) return null
  const found: SecretFinding[] = []
  let failed: unknown
  for (const push of pushes) {
    const before = text.slice(0, push.index)
    let folder = folderAfter(before, cwd)
    for (const c of push[1]!.matchAll(/\s-C\s+("[^"]*"|'[^']*'|\S+)/g)) { const to = bare(c[1]!).replace(/^~(?=\/|$)/, homedir()); folder = isAbsolute(to) ? to : resolve(folder, to) }
    try { for (const f of await secretsInPush(push[2]!, before, folder)) if (!found.some((x) => x.id === f.id)) found.push(f) } catch (e) { failed = e }
  }
  // What was found matters more than a push that could not be read.
  if (failed && !found.length) throw failed
  return found
}

async function secretsInPush(args: string, before: string, folder: string): Promise<SecretFinding[]> {
  if (!existsSync(folder)) throw new Error('The folder of this push could not be found.')
  const git = (args: string[]) => run('git', args, { cwd: folder, env: cleanEnv(), timeout: 10_000 }).then((r) => r.stdout.trim(), () => '')
  if (!await git(['rev-parse', '--verify', '--quiet', 'HEAD'])) return []
  const words = (args.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(bare)
  const names = words.filter((w) => !w.startsWith('-') && !/^\d?>/.test(w))
  const remotes = (await git(['remote'])).split('\n')
  const remote = remotes.includes(names[0] ?? '') ? names.shift()! : 'origin'
  const refs = ['HEAD']
  if (words.some((w) => w === '--all' || w === '--branches' || w === '--mirror')) refs.push('--branches')
  if (words.some((w) => w === '--tags' || w === '--mirror' || w === '--follow-tags')) refs.push('--tags')
  for (const n of names) {
    const from = n.replace(/^\+/, '').split(':')[0]!
    if (from && await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${from}^{commit}`])) refs.push(from)
  }
  const found = await secretsToPush(folder, refs, remote)
  if (/\bgit\b[^\n;&|]*\s(?:commit|add)\b/.test(before)) for (const f of await secretsNotCommitted(folder)) if (!found.some((x) => x.id === f.id)) found.push(f)
  return found
}
