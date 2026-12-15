import { describe, expect, it } from 'vitest'
import { buildRows, parseClaudeList, parseCodexList } from '../src/core/connstatus'

const CLAUDE = `Checking MCP server health…

claude.ai Claude Docs: https://api.anthropic.com/v1/pages/mcp - ✔ Connected
claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Google Calendar: https://calendarmcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Canva: https://mcp.canva.com/mcp - ! Needs authentication
linear: https://mcp.linear.app/mcp (HTTP) - ! Needs authentication
gmail: https://gmailmcp.googleapis.com/mcp/v1 (HTTP) - ✔ Connected
`
const CODEX = JSON.stringify([
  { name: 'gmail', enabled: true, transport: { type: 'streamable_http', url: 'https://gmailmcp.googleapis.com/mcp/v1' }, auth_status: 'not_logged_in' },
  { name: 'linear', enabled: true, transport: { type: 'streamable_http', url: 'https://mcp.linear.app/mcp' }, auth_status: 'not_logged_in' },
  { name: 'codex_app', enabled: false, transport: { type: 'stdio', command: 'x' }, auth_status: 'unsupported' }
])

describe('connector status', () => {
  it('parses claude mcp list, including account connectors', () => {
    const rows = parseClaudeList(CLAUDE)
    expect(rows).toHaveLength(6)
    expect(rows[1]).toEqual({ name: 'claude.ai Google Drive', target: 'https://drivemcp.googleapis.com/mcp/v1', state: 'connected', account: true })
    expect(rows[4]).toMatchObject({ name: 'linear', target: 'https://mcp.linear.app/mcp', state: 'needs_auth', account: false })
  })
  it('builds one row per service with honest actions', () => {
    const rows = buildRows(parseClaudeList(CLAUDE), parseCodexList(CODEX))
    const by = (id: string) => rows.find((r) => r.id === id)!
    expect(by('google-drive')).toMatchObject({ action: 'none', claude: { state: 'connected', account: true }, codex: { state: 'missing' } })
    expect(by('gmail')).toMatchObject({ action: 'none', claude: { state: 'connected', account: false }, codex: { state: 'needs_auth' } })
    expect(by('linear')).toMatchObject({ action: 'account', claude: { state: 'needs_auth' } })
    expect(by('notion')).toMatchObject({ action: 'account', claude: { state: 'missing' } })
    expect(by('chrome')).toMatchObject({ action: 'add' })
    expect(rows.find((r) => r.label === 'Canva')).toMatchObject({ action: 'account', claude: { state: 'needs_auth', account: true } })
    expect(rows.find((r) => r.label === 'Claude Docs')).toMatchObject({ action: 'none' })
    expect(rows.some((r) => r.id === 'codex_app')).toBe(false)
  })
})
