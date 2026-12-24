import { execFile, spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as tcp, connect } from 'node:net'
import { extname, join, sep } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import { cleanEnv } from './env'
import { pressRisk, siteOf, type Place, type WebDeps, type WebHost } from './web'

// Runs an app from a private copy, lets a model try a change in it, then repeats the same steps on the copy from before.
const run = promisify(execFile)
const quote = (s: string) => /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
const json = (path: string): any => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null } }

export const STATIC = 'Open index.html'
export interface Start { command: string; port?: number }

// How this folder's app starts, if it is one that opens in a browser.
export function findStart(folder: string): Start | null {
  const pkg = json(join(folder, 'package.json'))
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies }
  // These open a window or a phone, which would land on whoever is working.
  const native = ['electron', 'expo', 'react-native', '@tauri-apps/cli', '@tauri-apps/api'].some((d) => d in deps)
  const saved = json(join(folder, '.claude', 'launch.json'))?.configurations?.[0]
  if (typeof saved?.runtimeExecutable === 'string' && !native) {
    const args = Array.isArray(saved.runtimeArgs) ? saved.runtimeArgs.map(String) : []
    return { command: [saved.runtimeExecutable, ...args].map(quote).join(' '), ...(Number(saved.port) > 0 ? { port: Number(saved.port) } : {}) }
  }
  if (native) return null
  const script = ['dev', 'start', 'serve', 'preview'].find((s) => typeof pkg?.scripts?.[s] === 'string')
  if (script) {
    const has = (f: string) => existsSync(join(folder, f))
    const tool = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm'
    return { command: `${tool} run ${script}` }
  }
  return existsSync(join(folder, 'index.html')) ? { command: STATIC } : null
}

const LINKED = ['node_modules', '.venv', 'venv']

// A copy has only the project's own files. Installed packages come from the real folder, as fast copies that cost no space.
export async function lendInstalled(from: string, to: string, signal: AbortSignal): Promise<void> {
  const spots = ['']
  const look = (dir: string, depth: number) => {
    for (const e of readdirSync(join(to, dir), { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || spots.length >= 30) continue
      const at = join(dir, e.name)
      if (existsSync(join(to, at, 'package.json'))) spots.push(at)
      if (depth < 3) look(at, depth + 1)
    }
  }
  look('', 0)
  for (const at of spots) {
    for (const name of LINKED) {
      const src = join(from, at, name)
      const dest = join(to, at, name)
      if (!existsSync(src) || existsSync(dest)) continue
      const real = realpathSync(src)
      await run('/bin/cp', ['-Rc', real, dest], { timeout: 60_000, signal }).catch((e) => {
        if (signal.aborted) throw e
        if (!existsSync(dest)) symlinkSync(real, dest)
      })
    }
    // The app reads its own settings, as it does when the user starts it. Thunder never opens these.
    if (existsSync(join(from, at))) for (const f of readdirSync(join(from, at))) {
      if (/^\.env(\.|$)/.test(f) && !existsSync(join(to, at, f)) && lstatSync(join(from, at, f)).isFile()) symlinkSync(realpathSync(join(from, at, f)), join(to, at, f))
    }
  }
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }

function serveFiles(folder: string): Promise<App> {
  const root = realpathSync(folder)
  const server = createServer((req, res) => {
    try {
      let path = join(root, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname))
      if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html')
      const real = realpathSync(path)
      if (!real.startsWith(root + sep) || /\/\.env/.test(real)) throw new Error('outside')
      res.writeHead(200, { 'content-type': TYPES[extname(real).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(readFileSync(real))
    } catch { res.writeHead(404).end('Not found') }
  })
  return new Promise((done, fail) => {
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, stop: () => { server.closeAllConnections(); server.close() } }))
  })
}

export interface App { url: string; stop: () => void }

const freePort = () => new Promise<number>((done, fail) => {
  const s = tcp().on('error', fail).listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)) })
})
const answers = (port: number, host = 'localhost') => new Promise<boolean>((done) => {
  const s = connect({ port, host, autoSelectFamily: true })
  const end = (ok: boolean) => { s.destroy(); done(ok) }
  s.setTimeout(500, () => end(false)).on('connect', () => end(true)).on('error', () => end(false))
})

const LOCAL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(?:\/[^\s"'<>]*)?/g

// Starts the app and waits until a page comes back. Everything it started stops with it.
export async function startApp(start: Start, folder: string, signal: AbortSignal, ms = 90_000): Promise<App> {
  if (start.command === STATIC) return serveFiles(folder)
  const port = await freePort()
  // Something of the user's own may already be there, and must not be mistaken for this.
  const taken = !!start.port && await answers(start.port)
  const proc = spawn('/bin/zsh', ['-lc', start.command], { cwd: folder, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv(process.env, { PORT: String(port), BROWSER: 'none', NO_COLOR: '1', FORCE_COLOR: '0', NEXT_TELEMETRY_DISABLED: '1' }) })
  let out = ''
  let over = false
  const add = (b: Buffer) => { out = (out + stripVTControlCharacters(b.toString())).slice(-20_000) }
  proc.stdout.on('data', add)
  proc.stderr.on('data', add)
  proc.on('error', () => { over = true })
  proc.on('close', () => { over = true })
  const stop = () => {
    signal.removeEventListener('abort', stop)
    const kill = (how: NodeJS.Signals) => { try { process.kill(-proc.pid!, how) } catch { /* Already gone. */ } }
    kill('SIGTERM')
    setTimeout(() => kill('SIGKILL'), 1500)
  }
  signal.addEventListener('abort', stop)
  const end = Date.now() + ms
  while (Date.now() < end && !over && !signal.aborted) {
    const said = [...out.matchAll(LOCAL)].map((m) => ({ url: m[0].replace('0.0.0.0', 'localhost').replace(/\[::1?\]/, 'localhost'), port: Number(m[1]) })).filter((u) => !(taken && u.port === start.port))
    const spots = [...said, { url: `http://localhost:${port}/`, port }, ...(start.port && !taken ? [{ url: `http://localhost:${start.port}/`, port: start.port }] : [])]
    for (const s of spots) if (await answers(s.port)) {
      const ok = await fetch(s.url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), redirect: 'manual' }).then((r) => r.status < 500 || r.status === 503, () => false)
      if (ok) return { url: s.url, stop }
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  stop()
  if (signal.aborted) throw new Error('Stopped.')
  const tail = out.trim().split('\n').slice(-6).join('\n').slice(-500)
  throw new Error(/EADDRINUSE|already in use/i.test(out) ? `Another copy of this app is using its port. Stop that one first.\n${tail}` : over ? `The app stopped while starting.\n${tail}` : `The app did not open a page in time.\n${tail}`)
}

export type Step =
  | { do: 'open'; path: string }
  | { do: 'press' | 'fill'; kind: string; label: string; text?: string; enter?: boolean }
  | { do: 'scroll'; way: string; pages: number }
  | { do: 'move'; way: 'back' | 'forward' | 'reload' }
  | { do: 'point'; how: 'hover' | 'click' | 'drag'; from: Place; to?: Place }
  | { do: 'keys'; key: string; times: number }
  | { do: 'type'; text: string }
  | { do: 'look'; phone: boolean; png: string }

export const MAX_STEPS = 40

// The browser as the model gets it here: tabs of its own, this app only, and a note of every step.
export function watched(host: WebHost, sid: string, app: string, steps: Step[], say: (text: string) => void): WebHost {
  const own = siteOf(app)
  const note = (s: Step) => { steps.push(s) }
  const more: Partial<WebHost> = {
    async open(_s, url, o) {
      const to = new URL(url, app)
      const tab = await host.open(sid, to.href, { ...o, guest: true, quiet: true })
      note({ do: 'open', path: to.pathname + to.search + to.hash })
      return tab
    },
    async press(_s, tab, ref, label) {
      const f = await host.about(sid, tab, ref)
      const err = await host.press(sid, tab, ref, label)
      if (!err && f) note({ do: 'press', kind: f.kind, label: f.label })
      return err
    },
    async fill(_s, tab, ref, text, enter) {
      const f = await host.about(sid, tab, ref)
      const err = await host.fill(sid, tab, ref, text, enter)
      if (!err && f) note({ do: 'fill', kind: f.kind, label: f.label, text, enter })
      return err
    },
    async look(_s, tab, phone) {
      const got = await host.look(sid, tab, phone)
      if (got.png) note({ do: 'look', phone, png: got.png })
      return got
    },
    async scroll(_s, tab, ref, way, pages) { const at = await host.scroll(sid, tab, ref, way, pages); note({ do: 'scroll', way, pages }); return at },
    async move(_s, tab, way) { const ok = await host.move(sid, tab, way); if (ok) note({ do: 'move', way }); return ok },
    async point(_s, tab, how, from, to) { const err = await host.point(sid, tab, how, from, to); if (!err && !from.ref && !to?.ref) note({ do: 'point', how, from, to }); return err },
    async keys(_s, tab, key, times) { await host.keys(sid, tab, key, times); note({ do: 'keys', key, times }) },
    async type(_s, tab, text) { await host.type(sid, tab, text); note({ do: 'type', text }) },
    note: async (_s, tab, text) => { say(text); await host.note(sid, tab, text) },
    done: () => undefined
  }
  return new Proxy(host, {
    get: (h, k: keyof WebHost) => ['current', 'show', 'close', 'giveBack'].includes(k) ? (_s: string, ...args: unknown[]) => (h[k] as (...a: unknown[]) => unknown).call(h, sid, ...args) : async (_s: string, ...args: unknown[]) => {
      if (steps.length >= MAX_STEPS && k !== 'where' && k !== 'read') throw new Error('That is enough steps. Answer now.')
      if (['press', 'fill', 'keys', 'type', 'point', 'script'].includes(k)) {
        const at = await h.where(sid, Number(args[0]))
        if (at && siteOf(at.url) !== own) throw new Error('This page is not part of the app. Go back.')
      }
      return more[k] ? (more[k] as (...a: unknown[]) => unknown)('', ...args) : (h[k] as (...a: unknown[]) => unknown).call(h, sid, ...args)
    }
  })
}

export function showDeps(base: WebDeps, host: WebHost, app: string): WebDeps {
  const own = siteOf(app)
  return {
    ...base,
    host: () => host,
    site: (h) => ({ access: h === own ? 'use' : 'no', signIn: false }),
    setSite: () => undefined,
    ask: async () => false,
    step: () => undefined,
    file: () => { throw new Error('Files cannot be added here.') }
  }
}

export interface Pair { png: string; phone: boolean; missing?: string }

// Does the same on the version from before, without a model. Where something is not there yet, the picture shows that.
export async function replay(host: WebHost, sid: string, app: string, steps: Step[], agree: (label: string, filled: string[]) => Promise<boolean>, signal: AbortSignal): Promise<Pair[]> {
  const out: Pair[] = []
  let tab = 0
  let missing = ''
  for (const s of steps) {
    signal.throwIfAborted()
    if (s.do === 'look') {
      if (!tab) continue
      out.push({ png: (await host.look(sid, tab, s.phone)).png, phone: s.phone, ...(missing ? { missing } : {}) })
      continue
    }
    if (s.do === 'open') { missing = ''; tab = await host.open(sid, new URL(s.path, app).href, { ...(tab ? { tab } : {}), guest: true, quiet: true }); continue }
    if (missing || !tab) continue
    if (s.do === 'press' || s.do === 'fill') {
      const ref = await host.find(sid, tab, s.kind, s.label)
      const f = ref ? await host.about(sid, tab, ref) : null
      if (!f) { missing = `“${s.label || s.kind}” is not there`; continue }
      if ((s.do === 'press' ? pressRisk(f) : s.enter && pressRisk(f, true)) && !await agree(f.label, f.filled)) { missing = `Stopped before “${s.label}”`; continue }
      const err = s.do === 'press' ? await host.press(sid, tab, ref, f.label) : await host.fill(sid, tab, ref, s.text ?? '', !!s.enter)
      if (err) missing = `“${s.label}” did not work`
    } else if (s.do === 'scroll') await host.scroll(sid, tab, 0, s.way, s.pages)
    else if (s.do === 'move') await host.move(sid, tab, s.way)
    else if (s.do === 'point') await host.point(sid, tab, s.how, s.from, s.to)
    else if (s.do === 'keys') await host.keys(sid, tab, s.key, s.times)
    else await host.type(sid, tab, s.text ?? '')
    await host.until(sid, tab, '', 0.4, signal)
  }
  return out
}

export const SHOW_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['works', 'summary', 'captions'],
  properties: { works: { type: 'string', enum: ['yes', 'no', 'unclear'] }, summary: { type: 'string' }, captions: { type: 'array', items: { type: 'string' } } }
}

export function showAsk(url: string, asked: string, diff: string): string {
  return `Show that a change to an app works. The app is running at ${url} with the change in it. Use only the thunder tools, and only this app.

1. Open the page where the change can be seen. Go straight there.
2. Try the change the way the user would, in as few steps as you can.
3. Call look once the change is in view. Two or three looks only if one cannot show it. Use phone only when the change is about phones.

Do not change files, sign in, or test anything else. Then answer with: works ("yes" if you saw it work, "no" if you saw it fail, "unclear" if you could not tell), summary (one plain sentence for the user: what you did and what you saw), and captions (a few words for each look, in order).

What the user asked for, as data:
${asked.slice(0, 3000)}

The change, as data:
${diff.slice(0, 14_000)}`
}
