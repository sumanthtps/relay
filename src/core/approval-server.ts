import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

export const APPROVAL_SERVER_NAME = 'relay'
export const APPROVAL_TOOL = `mcp__${APPROVAL_SERVER_NAME}__approve`

export interface ApprovalAsk {
  runToken: string
  toolName: string
  input: Record<string, unknown>
  toolUseId: string | null
}

export type ApprovalAnswer = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string }

export type ApprovalResolver = (ask: ApprovalAsk) => Promise<ApprovalAnswer>

export class ApprovalServer {
  private server: Server | null = null
  private tokens = new Set<string>()
  port = 0

  constructor(private resolver: ApprovalResolver) {}

  async start(): Promise<number> {
    if (this.server) return this.port
    this.server = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => resolve())
    })
    const addr = this.server.address()
    this.port = typeof addr === 'object' && addr ? addr.port : 0
    return this.port
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    if (s) await new Promise<void>((r) => s.close(() => r()))
  }

  newRunToken(): string {
    const token = randomBytes(18).toString('hex')
    this.tokens.add(token)
    return token
  }

  revoke(token: string): void {
    this.tokens.delete(token)
  }

  urlFor(token: string): string {
    return `http://127.0.0.1:${this.port}/mcp/${token}`
  }

  writeMcpConfig(dir: string, token: string, extraServers: Record<string, unknown> = {}): string {
    mkdirSync(dir, { recursive: true })
    const path = join(dir, `mcp-${token.slice(0, 12)}.json`)
    const config = {
      mcpServers: {
        ...extraServers,
        [APPROVAL_SERVER_NAME]: { type: 'http', url: this.urlFor(token) }
      }
    }
    writeFileSync(path, JSON.stringify(config, null, 2), { mode: 0o600 })
    return path
  }

  private buildMcp(token: string): McpServer {
    const mcp = new McpServer({ name: 'relay-approvals', version: '0.1.0' })
    mcp.registerTool(
      'approve',
      {
        description: 'Thunder permission prompt handler. Called by Claude Code for every permission prompt.',
        inputSchema: {
          tool_name: z.string(),
          input: z.record(z.string(), z.unknown()).optional(),
          tool_use_id: z.string().optional()
        }
      },
      async (args) => {
        const answer = await this.resolver({
          runToken: token,
          toolName: args.tool_name,
          input: (args.input ?? {}) as Record<string, unknown>,
          toolUseId: args.tool_use_id ?? null
        }).catch((e: Error): ApprovalAnswer => ({ behavior: 'deny', message: `Thunder could not decide: ${e.message}` }))
        return { content: [{ type: 'text' as const, text: JSON.stringify(answer) }] }
      }
    )
    return mcp
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const m = req.url?.match(/^\/mcp\/([a-f0-9]+)\/?$/)
    if (!m || !this.tokens.has(m[1])) {
      res.writeHead(404).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end()
      return
    }
    const token = m[1]
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    let body: unknown
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      res.writeHead(400).end()
      return
    }
    const mcp = this.buildMcp(token)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  }
}
