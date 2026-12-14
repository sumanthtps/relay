import { describe, it, expect, afterAll } from 'vitest'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ApprovalServer } from '../src/core/approval-server'

const asks: any[] = []
const server = new ApprovalServer(async (ask) => {
  asks.push(ask)
  return ask.toolName === 'Bash' ? { behavior: 'deny', message: 'no shell' } : { behavior: 'allow', updatedInput: ask.input }
})
afterAll(() => server.stop())

async function call(url: string, args: any) {
  const client = new Client({ name: 't', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url)))
  const tools = await client.listTools()
  const res: any = await client.callTool({ name: 'approve', arguments: args })
  await client.close()
  return { tools: tools.tools.map((t) => t.name), answer: JSON.parse(res.content[0].text) }
}

describe('ApprovalServer', () => {
  it('serves the approve tool per run token and relays decisions', async () => {
    await server.start()
    const token = server.newRunToken()
    const r1 = await call(server.urlFor(token), { tool_name: 'Read', input: { file_path: '/a' }, tool_use_id: 'u1' })
    expect(r1.tools).toEqual(['approve'])
    expect(r1.answer).toEqual({ behavior: 'allow', updatedInput: { file_path: '/a' } })
    const r2 = await call(server.urlFor(token), { tool_name: 'Bash', input: { command: 'ls' } })
    expect(r2.answer).toEqual({ behavior: 'deny', message: 'no shell' })
    expect(asks[0]).toMatchObject({ runToken: token, toolName: 'Read', toolUseId: 'u1' })
  })
  it('rejects unknown and revoked tokens', async () => {
    await server.start()
    const bad = await fetch(`http://127.0.0.1:${server.port}/mcp/deadbeef`, { method: 'POST', body: '{}' })
    expect(bad.status).toBe(404)
    const token = server.newRunToken()
    server.revoke(token)
    const revoked = await fetch(server.urlFor(token), { method: 'POST', body: '{}' })
    expect(revoked.status).toBe(404)
  })
  it('writes an mcp config with the relay server and extra servers', async () => {
    await server.start()
    const dir = mkdtempSync(join(tmpdir(), 'relay-'))
    const token = server.newRunToken()
    const path = server.writeMcpConfig(dir, token, { linear: { type: 'http', url: 'https://mcp.linear.app/mcp' } })
    const cfg = JSON.parse(readFileSync(path, 'utf8'))
    expect(Object.keys(cfg.mcpServers).sort()).toEqual(['linear', 'relay'])
    expect(cfg.mcpServers.relay.url).toBe(server.urlFor(token))
  })
})
