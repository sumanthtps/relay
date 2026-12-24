import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import readline from 'node:readline'
import { cleanEnv } from './env'
import { CATALOG, type Server } from './connectorCatalog'
import type { ConnectorProvider, ConnectorRow } from './connstatus'
import type { EngineId } from '../shared/types'

const run = promisify(execFile)
// Signing in happens in the browser, so it waits for the person.
const LOGIN_TIMEOUT = 300_000

type Bins = Record<EngineId, string | null>
export const ACCOUNT_PAGE: Record<EngineId, string> = { claude: 'https://claude.ai/settings/connectors', codex: 'https://chatgpt.com/plugins' }

const failure = (error: unknown) => {
  const e = error as { stderr?: string; message: string; killed?: boolean; name?: string }
  if (e.name === 'AbortError') return 'Stopped.'
  if (e.killed) return 'It took too long.'
  return String(e.stderr || e.message).trim().slice(0, 300)
}
const NAMES: Record<EngineId, string> = { claude: 'Claude', codex: 'Codex' }

/** Splits a typed command the way a shell would, without running one. */
export function splitCommand(text: string): string[] {
  return [...text.trim().matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
}

export function parseServer(text: string): Server {
  const value = text.trim()
  if (/^(npx|uvx|bunx|node|python3?|docker|deno)\s+\S/.test(value)) return { command: splitCommand(value) }
  let endpoint: URL | null = null
  try { endpoint = new URL(value) } catch { /* Reported below. */ }
  if (endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('Use an address that starts with https:// and has no password in it, or a command such as npx.')
  }
  return { url: value }
}

export async function addServer(bin: string | null, engine: EngineId, name: string, server: Server, signal?: AbortSignal): Promise<void> {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) throw new Error('Give it a name without spaces.')
  if (!bin) throw new Error(`Install ${NAMES[engine]} first.`)
  const json = 'url' in server ? { type: 'http', url: server.url } : { type: 'stdio', command: server.command[0], args: server.command.slice(1) }
  const args = engine === 'claude' ? ['mcp', 'add-json', '--scope', 'user', name, JSON.stringify(json)]
    : ['mcp', 'add', name, ...('url' in server ? ['--url', server.url] : ['--', ...server.command])]
  // Codex signs in as part of adding an address.
  const timeout = engine === 'codex' && 'url' in server ? LOGIN_TIMEOUT : 30_000
  await run(bin, args, { env: cleanEnv(), timeout, signal }).catch((e) => { throw new Error(`${NAMES[engine]}: ${failure(e)}`) })
}

const login = (bin: string, engine: EngineId, server: string, signal?: AbortSignal) =>
  run(bin, ['mcp', 'login', server], { env: cleanEnv(), timeout: LOGIN_TIMEOUT, signal }).catch((e) => { throw new Error(`Sign-in for ${NAMES[engine]} didn’t finish. ${failure(e)}`) })

/** Adds or signs in one app for one tool. Returns 'account' when the person finishes on the web. */
export async function connectApp(bins: Bins, row: ConnectorRow | undefined, id: string, engine: EngineId, signal?: AbortSignal): Promise<'account' | 'done'> {
  const known = CATALOG.find((c) => c.id === id)
  const mine: ConnectorProvider | undefined = row?.[engine]
  const bin = bins[engine]
  if (!bin) throw new Error(`Install ${NAMES[engine]} first.`)
  if (mine && mine.state !== 'missing') {
    if (mine.server) {
      if (mine.target && !/^https?:/.test(mine.target)) return 'done'
      await login(bin, engine, mine.server, signal)
      return 'done'
    }
    return 'account'
  }
  if (known && known[engine] !== 'server') {
    if (!known[engine]) throw new Error(known.note ?? `${known.label} isn’t available in ${NAMES[engine]}.`)
    return 'account'
  }
  const other = row?.[engine === 'claude' ? 'codex' : 'claude'].target
  const server = known?.server ?? (other && /^https:/.test(other) ? { url: other } : null)
  if (!server) throw new Error(`Thunder doesn’t know how ${NAMES[engine]} reaches this one. Add it with its address or command.`)
  await addServer(bin, engine, id, server, signal)
  if (engine === 'claude' && 'url' in server) await login(bin, engine, id, signal)
  return 'done'
}

export async function removeApp(bins: Bins, row: ConnectorRow, engine: EngineId): Promise<void> {
  const server = row[engine].server
  const bin = bins[engine]
  if (!server || !bin) return
  await run(bin, engine === 'claude' ? ['mcp', 'remove', '--scope', 'user', server] : ['mcp', 'remove', server], { env: cleanEnv(), timeout: 30_000 })
    .catch((e) => { throw new Error(`${NAMES[engine]}: ${failure(e)}`) })
}

export interface Probe { signIn: boolean; tools: string[] }

const HELLO = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'thunder', version: '1' } } }
const toolNames = (message: any): string[] => Array.isArray(message?.result?.tools) ? message.result.tools.map((t: any) => String(t?.name ?? '')).filter(Boolean).slice(0, 500) : []

/** Asks a server who it is before anything is saved. */
export async function probeServer(server: Server): Promise<Probe> {
  return 'url' in server ? probeUrl(server.url) : probeCommand(server.command)
}

async function probeUrl(address: string): Promise<Probe> {
  let session: string | null = null
  const post = async (body: object) => {
    const res = await fetch(address, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12_000),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify(body) })
      .catch(() => { throw new Error('Nothing answers at that address.') })
    session = res.headers.get('mcp-session-id') ?? session
    if (res.status === 401 || res.status === 403) { void res.body?.cancel(); return 'sign-in' as const }
    if (!res.ok) { void res.body?.cancel(); throw new Error(`It answered, but not as an MCP server (${res.status}).`) }
    return 'id' in body ? readMessage(res) : null
  }
  const hello = await post(HELLO)
  if (hello === 'sign-in') return { signIn: true, tools: [] }
  if (!hello?.result?.protocolVersion) throw new Error('It answered, but not as an MCP server.')
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => null)
  const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }).catch(() => null)
  return { signIn: list === 'sign-in', tools: list === 'sign-in' ? [] : toolNames(list) }
}

// A server may keep the stream open after its answer, so stop at the first message with a result.
async function readMessage(res: Response): Promise<any> {
  const stream = /event-stream/.test(res.headers.get('content-type') ?? '')
  const reader = res.body?.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (reader && text.length < 4e6) {
    const { value, done } = await reader.read()
    text += decoder.decode(value, { stream: !done })
    if (stream) for (const line of text.split(/\r?\n/).slice(0, done ? undefined : -1)) {
      if (!line.startsWith('data:')) continue
      try {
        const message = JSON.parse(line.slice(5))
        if (message.result || message.error) { void reader.cancel(); return message }
      } catch { /* Half a line. */ }
    }
    if (done) break
  }
  try { return JSON.parse(text) } catch { return null }
}

function probeCommand([command, ...args]: string[]): Promise<Probe> {
  return new Promise((done, fail) => {
    const p = spawn(command!, args, { env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
    const end = (error: string | null, tools: string[] = []) => { clearTimeout(timer); p.kill(); error ? fail(new Error(error)) : done({ signIn: false, tools }) }
    const timer = setTimeout(() => end('It started, but did not answer in 40 seconds.'), 40_000)
    p.on('error', () => end(`${command} isn’t installed.`))
    p.on('exit', () => end('It stopped before it answered.'))
    p.stdin.on('error', () => undefined)
    const send = (m: object) => p.stdin.write(JSON.stringify(m) + '\n')
    readline.createInterface({ input: p.stdout }).on('line', (line) => {
      let m: any
      try { m = JSON.parse(line) } catch { return }
      if (m.id === 1) { send({ jsonrpc: '2.0', method: 'notifications/initialized' }); send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) }
      if (m.id === 2) end(null, toolNames(m))
    })
    send(HELLO)
  })
}
