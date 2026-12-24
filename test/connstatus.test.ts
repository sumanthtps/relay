import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { buildRows, connectorIdForTool, connectorRoute, connectorRowsForTools, connectorRowsMentioned, parseClaudeList, parseCodexList, readClaudeList, readCodexList } from '../src/core/connstatus'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectApp, parseServer, probeServer, removeApp, splitCommand } from '../src/core/connectors'
import { CATALOG } from '../src/core/connectorCatalog'

const CLAUDE = `Checking MCP server health…

claude.ai Claude Docs: https://api.anthropic.com/v1/pages/mcp - ✔ Connected
claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✓ Connected
claude.ai Google Calendar: https://calendarmcp.googleapis.com/mcp/v1 - - Not checked
claude.ai Canva: https://mcp.canva.com/mcp - ! Needs authentication
linear: https://mcp.linear.app/mcp (HTTP) - ! Needs authentication
gmail: https://gmailmcp.googleapis.com/mcp/v1 (HTTP) - ✔ Connected
`
const CODEX = JSON.stringify([
  { name: 'gmail', enabled: true, transport: { url: 'https://gmailmcp.googleapis.com/mcp/v1' }, auth_status: 'not_logged_in' },
  { name: 'linear', enabled: true, transport: { url: 'https://mcp.linear.app/mcp' }, authStatus: 'notLoggedIn' },
  { name: 'custom-db', enabled: true, auth_status: 'unsupported' },
  { name: 'codex_app', enabled: false, auth_status: 'unsupported' }
])

describe('connector status', () => {
  it('parses native CLI health, disabled state and unverified servers', () => {
    const rows = parseClaudeList(CLAUDE)
    expect(rows).toHaveLength(6)
    expect(rows[1]).toEqual({ name: 'claude.ai Google Drive', target: 'https://drivemcp.googleapis.com/mcp/v1', state: 'connected', account: true })
    expect(rows[2]?.state).toBe('unverified')
    expect(rows[4]).toMatchObject({ name: 'linear', target: 'https://mcp.linear.app/mcp', state: 'needs_auth', account: false })
    expect(parseClaudeList('api: https://example.test - ✓ Disabled')[0]?.state).toBe('disabled')
  })
  it('believes a started Claude over the list, which calls an app connected before it is signed in to', async () => {
    const bin = resolve('test/fakes/fake-claude.mjs')
    process.env.FAKE_DIA = '1'
    process.env.FAKE_SIGNED_OUT = 'claude.ai Gmail'
    process.env.FAKE_SLOW_APPS = '800'
    try {
      const { servers, failed } = await readClaudeList(bin, tmpdir())
      expect(failed).toBe(false)
      expect(Object.fromEntries(servers.map((s) => [s.name, s.state]))).toMatchObject({ 'claude.ai Gmail': 'needs_auth', 'claude.ai Google Calendar': 'connected' })
      expect(servers[0]).toMatchObject({ name: 'claude.ai Linear', target: 'https://mcp.linear.app/mcp', account: true })
    } finally { for (const k of ['FAKE_DIA', 'FAKE_SIGNED_OUT', 'FAKE_SLOW_APPS']) delete process.env[k] }
  }, 30_000)
  it('names the app that needs a sign-in, and understands "my calendar"', () => {
    const rows = buildRows([{ name: 'claude.ai Google Docs', state: 'needs_auth', account: true }, { name: 'claude.ai Google Calendar', state: 'connected', account: true }], [])
    expect(() => connectorRoute(connectorRowsMentioned(rows, 'Read the notes in Google Docs'))).toThrow('Google Docs needs you to sign in. Open Connectors in Settings and press Sign in.')
    expect(connectorRowsMentioned(rows, 'What is on my calendar today?').map((r) => r.id)).toEqual(['google-calendar'])
  })
  it('deduplicates the sources for each imported service and omits catalog and internal tools', () => {
    const codex = [...parseCodexList(CODEX), { name: 'Drive', appId: 'drive-app', label: 'Google Drive', state: 'connected' as const, account: true }]
    const rows = buildRows(parseClaudeList(CLAUDE), codex)
    const by = (id: string) => rows.find((r) => r.id === id)
    expect(by('google-drive')).toMatchObject({ claude: { state: 'connected', account: true }, codex: { state: 'connected', appId: 'drive-app' } })
    expect(by('gmail')).toMatchObject({ claude: { state: 'connected', account: false }, codex: { state: 'needs_auth' } })
    expect(by('linear')).toMatchObject({ claude: { state: 'needs_auth' }, codex: { state: 'needs_auth' } })
    expect(by('custom-db')?.codex.state).toBe('unverified')
    expect(by('notion')).toBeUndefined()
    expect(by('codex-app')).toBeUndefined()
    expect(rows.find((r) => r.label === 'Canva')?.claude.state).toBe('needs_auth')
  })
  it('uses native and canonical aliases without matching unrelated tool action names', () => {
    const rows = buildRows(parseClaudeList(CLAUDE), parseCodexList(CODEX))
    expect(connectorRowsForTools(rows, ['mcp__claude_ai_Google_Drive__list']).map((r) => r.id)).toEqual(['google-drive'])
    expect(connectorIdForTool('mcp__codex_apps__google_drive_list_files')).toBe('google-drive')
    expect(connectorIdForTool('mcp__project__read_calendar')).toBe('project')
    expect(connectorRowsMentioned(rows, 'Find the document in Google Drive').map((r) => r.id)).toEqual(['google-drive'])
    expect(connectorRowsMentioned(rows, 'What is Google Drive?')).toEqual([])
  })
  it('honors saved provider and model preferences and surfaces conflicts without falling back', () => {
    const connected = buildRows(parseClaudeList(CLAUDE), [{ name: 'google-drive', state: 'connected', account: true }])
    const google = connected.find((r) => r.id === 'google-drive')!
    const gmail = connected.find((r) => r.id === 'gmail')!
    expect(connectorRoute([gmail])).toEqual({ engine: 'claude', model: undefined, label: 'Gmail' })
    expect(connectorRoute([google])).toBeNull()
    const preferred = { ...google, preference: { engine: 'codex' as const, model: 'gpt-6.2-sol' } }
    expect(connectorRoute([preferred])).toEqual({ engine: 'codex', model: 'gpt-6.2-sol', label: 'Google Drive' })
    expect(() => connectorRoute([preferred, gmail])).toThrow('No single connected provider')
    expect(() => connectorRoute([{ ...preferred, codex: { ...preferred.codex, state: 'needs_auth' } }])).toThrow('No single connected provider')
  })
  it('uses the installed Codex snapshot first and falls back to accessible apps on older providers', async () => {
    const calls: string[] = []
    const request = (legacy: boolean) => async <T,>(method: string) => {
      calls.push(method)
      if (method === 'app/installed') {
        if (legacy) throw new Error('Unknown method')
        return { apps: [{ id: 'slack-app', runtimeName: 'Slack', enabled: true, callable: true }] } as T
      }
      if (method === 'app/list') return { data: [
        { id: 'slack-app', name: 'Slack', isAccessible: true, isEnabled: true },
        { id: 'directory-only', name: 'Directory only', isAccessible: false, isEnabled: true }
      ], nextCursor: null } as T
      return { data: [], nextCursor: null } as T
    }
    const bin = resolve('test/fakes/fake-codex.mjs')
    const actual = await readCodexList(bin, process.cwd(), request(false), false)
    expect(actual.failed).toBe(false)
    expect(actual.servers).toContainEqual({ name: 'Slack', appId: 'slack-app', account: true, state: 'connected' })
    expect(calls).not.toContain('app/list')
    const fallback = await readCodexList(bin, process.cwd(), request(true), false)
    expect(fallback.servers.filter((server) => server.account).map((server) => server.name)).toEqual(['Slack'])
    expect(calls).toContain('app/list')
  })
  it('connects one tool at a time, and sends account apps to the web', async () => {
    const log = join(mkdtempSync(join(tmpdir(), 'mcp-')), 'log')
    process.env.FAKE_MCP_LOG = log
    const bins = { claude: resolve('test/fakes/fake-claude.mjs'), codex: resolve('test/fakes/fake-codex.mjs') }
    const calls = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[])
    const rows = buildRows(parseClaudeList(CLAUDE), parseCodexList(CODEX))
    const row = (id: string) => rows.find((r) => r.id === id)
    try {
      expect(await connectApp(bins, undefined, 'supabase', 'claude')).toBe('done')
      expect(calls().map((c) => c.slice(0, 3).join(' '))).toEqual(['claude mcp add-json', 'claude mcp login'])
      expect(await connectApp(bins, undefined, 'supabase', 'codex')).toBe('done')
      expect(calls().at(-1)).toEqual(['codex', 'mcp', 'add', 'supabase', '--url', 'https://mcp.supabase.com/mcp'])
      expect(await connectApp(bins, row('linear'), 'linear', 'codex')).toBe('done')
      expect(calls().at(-1)).toEqual(['codex', 'mcp', 'login', 'linear'])
      const before = calls().length
      expect(await connectApp(bins, undefined, 'slack', 'claude')).toBe('account')
      expect(await connectApp(bins, undefined, 'github', 'codex')).toBe('account')
      expect(await connectApp(bins, row('canva'), 'canva', 'claude')).toBe('account')
      await expect(connectApp(bins, undefined, 'google-docs', 'codex')).rejects.toThrow('Google Drive covers it')
      await expect(connectApp(bins, row('custom-db'), 'custom-db', 'claude')).rejects.toThrow('doesn’t know how')
      expect(calls().length).toBe(before)
      await removeApp(bins, row('linear')!, 'codex')
      expect(calls().at(-1)).toEqual(['codex', 'mcp', 'remove', 'linear'])
      expect(calls().length).toBe(before + 1)
    } finally { delete process.env.FAKE_MCP_LOG }
  })
  it('lists each catalogue app once, with a server wherever it says server', () => {
    expect(new Set(CATALOG.map((c) => c.id)).size).toBe(CATALOG.length)
    for (const c of CATALOG) if (c.claude === 'server' || c.codex === 'server') expect(c.server, c.id).toBeTruthy()
  })
  it('refuses servers without HTTPS or with credentials, and keeps quoted parts of a command together', () => {
    for (const bad of ['http://example.org', 'https://me:pw@example.org', 'not a url', 'rm -rf /']) expect(() => parseServer(bad)).toThrow('https://')
    expect(splitCommand(`npx -y tool --dir "My Files" 'a b'`)).toEqual(['npx', '-y', 'tool', '--dir', 'My Files', 'a b'])
  })
  it('asks a server who it is before it is added', async () => {
    let mode = 'open'
    const server = createServer((q, r) => { let b = ''; q.on('data', (d) => b += d).on('end', () => {
      if (mode === 'locked') return r.writeHead(401).end()
      if (mode === 'page') return r.writeHead(200, { 'content-type': 'text/html' }).end('<p>hi')
      const m = JSON.parse(b)
      if (m.id === undefined) return r.writeHead(202).end()
      r.writeHead(200, { 'content-type': 'text/event-stream' })
      // Left open on purpose, as some servers do.
      r.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'initialize' ? { protocolVersion: '2025-06-18' } : { tools: [{ name: 'a' }, { name: 'b' }] } })}\n\n`)
    }) })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    expect(await probeServer({ url })).toEqual({ signIn: false, tools: ['a', 'b'] })
    mode = 'locked'
    expect(await probeServer({ url })).toEqual({ signIn: true, tools: [] })
    mode = 'page'
    await expect(probeServer({ url })).rejects.toThrow('not as an MCP server')
    server.closeAllConnections()
    server.close()
    await expect(probeServer({ command: [process.execPath, '-e', 'process.exit(1)'] })).rejects.toThrow('stopped before')
  })
})
