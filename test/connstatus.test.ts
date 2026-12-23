import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { buildRows, connectorIdForTool, connectorRoute, connectorRowsForTools, connectorRowsMentioned, parseClaudeList, parseCodexList, readCodexList } from '../src/core/connstatus'
import { addCustomServer, connectorSetup } from '../src/core/connectors'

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
  it('offers the right next step for each connector without adding rows that routing would see', () => {
    const rows = buildRows(parseClaudeList(CLAUDE), parseCodexList(CODEX))
    const { found, available } = connectorSetup(rows)
    const action = (id: string) => found.find((x) => x.id === id)
    expect(action('google-drive')).toMatchObject({ action: null, removable: false })
    expect(action('linear')).toMatchObject({ action: 'claude_login', removable: true })
    expect(action('gmail')).toMatchObject({ action: 'codex_login', removable: true })
    expect(action('canva')).toMatchObject({ action: 'account', removable: false })
    expect(available.find((x) => x.id === 'github')?.action).toBe('add')
    expect(available.find((x) => x.id === 'notion')?.action).toBe('account')
    expect(available.some((x) => x.id === 'linear')).toBe(false)
    expect(rows.some((x) => x.id === 'github')).toBe(false)
  })
  it('refuses custom servers without HTTPS or with credentials in the address', () => {
    const add = (name: string, url: string, on = true) => () => addCustomServer({ claude: null, codex: null }, name, url, { claude: on, codex: on })
    expect(add('ok', 'http://example.org')).toThrow('HTTPS')
    expect(add('ok', 'https://me:pw@example.org')).toThrow('credentials')
    expect(add('two words', 'https://example.org')).toThrow('without spaces')
    expect(add('ok', 'not a url')).toThrow('HTTPS')
    expect(add('ok', 'https://example.org', false)).toThrow('Choose a provider')
  })
})
