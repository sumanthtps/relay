import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { API_METHODS, type ApiInfo } from './apis'
import { CONTROLS, WEB_TOOLS, type WebResult, type WebTool } from './web'

export const DESK_TOOLS = ['plan_tidy', 'bin_files', 'find_skill'] as const
export type DeskTool = (typeof DESK_TOOLS)[number]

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

  // Set once the app has a browser to offer.
  web: ((token: string, tool: WebTool | DeskTool, args: Record<string, unknown>, signal: AbortSignal) => Promise<WebResult>) | null = null

  // The web APIs the person added.
  apis: { about: (id: string) => (ApiInfo & { onlyRead: boolean }) | null; use: (token: string, id: string, tool: 'fetch' | 'send_request', args: Record<string, unknown>, signal: AbortSignal) => Promise<WebResult> } | null = null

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

  webUrl(token: string): string {
    return `http://127.0.0.1:${this.port}/web/${token}`
  }

  apiUrl(token: string, id: string): string {
    return `http://127.0.0.1:${this.port}/api/${token}/${id}`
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

  private buildWeb(token: string, signal: AbortSignal): McpServer {
    const mcp = new McpServer({ name: 'thunder', version: '0.1.0' })
    const tab = z.number().optional().describe('Tab number. The current tab if left out.')
    const ref = z.number().describe('The number in front of the item, from the page text.')
    const about: Record<WebTool | DeskTool, [string, Record<string, z.ZodType>]> = {
      open_page: ['Open a web page beside the chat and read it. Opens a new tab, or give tab to reuse one.', { url: z.string(), tab }],
      read_page: ['Read a tab again.', { tab, find: z.string().optional().describe('Only the lines around these words.'), from: z.number().optional().describe('Read on from this character.') }],
      press: ['Press a link or button. Thunder checks with the user before anything that sends, pays, posts, deletes or signs in.', { ref, tab }],
      fill: ['Type into a field, or choose from a list.', { ref, text: z.string(), enter: z.boolean().optional().describe('Press Enter after.'), tab }],
      look: ['See a picture of the page, and its errors. For checking a page being made.', { phone: z.boolean().optional().describe('In phone size.'), tab }],
      hand_over: ['Let the user do a part themselves, such as signing in or paying. Waits until they are done.', { why: z.string().describe('What they should do, in a few words.'), tab }],
      control: ['Everything else in the browser. back, forward, reload, tabs (list), switch, close, scroll (way, times = screens, ref to scroll inside something), wait (text to appear, times = seconds), hover (ref: point the mouse at it without pressing, for menus and tips that open that way), keys (key such as Enter or cmd+a, times), type (text at the cursor), click_at (x, y in the last look picture, for drawings and embedded pages), drag (ref or x, y to to_ref or to_x, to_y), upload (ref, files), script (JavaScript in text, with return). Prefer press and fill where they work.', {
        do: z.enum(CONTROLS), tab, ref: z.number().optional(), x: z.number().optional(), y: z.number().optional(), to_ref: z.number().optional(), to_x: z.number().optional(), to_y: z.number().optional(),
        way: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']).optional(), times: z.number().optional(), key: z.string().optional(), text: z.string().optional(), files: z.array(z.string()).max(10).optional()
      }],
      plan_tidy: ['Show the user how you would sort or rename files in this chat’s folder. Nothing moves until they press Move, so use this and not shell commands. Put files you are unsure about in “Not sure”.', { moves: z.array(z.object({ from: z.string(), to: z.string() })).describe('Paths inside the chat’s folder, with the new folder and name in to.') }],
      bin_files: ['Move files to the Bin, after the user agrees. Use this in place of rm.', { paths: z.array(z.string()).max(200) }],
      find_skill: ['Search the public skills directory for a skill that fits a task. The user sees the results and decides. Send only a few general words, nothing about the user.', { words: z.string() }]
    }
    for (const name of [...WEB_TOOLS, ...DESK_TOOLS]) {
      const [description, inputSchema] = about[name]
      mcp.registerTool(name, { description, inputSchema, annotations: { readOnlyHint: name === 'read_page' || name === 'open_page' || name === 'look' } }, async (args: Record<string, unknown>) => {
        const r = await this.web!(token, name, args, signal).catch((e: Error): WebResult => ({ text: e.message, error: true }))
        return { isError: !!r.error, content: [{ type: 'text' as const, text: r.text }, ...(r.png ? [{ type: 'image' as const, data: r.png, mimeType: 'image/png' }] : [])] }
      })
    }
    return mcp
  }

  private buildApi(token: string, api: ApiInfo & { onlyRead: boolean }, signal: AbortSignal): McpServer {
    const mcp = new McpServer({ name: api.id, version: '0.1.0' })
    const path = z.string().describe(`What comes after ${api.base}, such as /items/1.`)
    const query = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe('The part after the “?”, by name.')
    const about = [`${api.label}, a web API the user added, at ${api.base}. Thunder signs in, so never ask for or send a key.`, api.about, api.example && `A request that worked: ${api.example}`].filter(Boolean).join('\n')
    const use = (tool: 'fetch' | 'send_request') => async (args: Record<string, unknown>) => {
      const r = await this.apis!.use(token, api.id, tool, args, signal).catch((e: Error): WebResult => ({ text: e.message, error: true }))
      return { isError: !!r.error, content: [{ type: 'text' as const, text: r.text }] }
    }
    mcp.registerTool('fetch', { description: `Read from ${about}`, annotations: { readOnlyHint: true }, inputSchema: { path, query,
      find: z.string().optional().describe('Only the lines around these words.'), from: z.number().optional().describe('Read on from this character.') } }, use('fetch'))
    if (!api.onlyRead) mcp.registerTool('send_request', { description: `Send, change or delete something in ${api.label}. When the user wants that, call it straight away: Thunder shows them the request and asks before anything goes out. To read, use fetch.`, annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: { method: z.enum(API_METHODS.filter((m) => m !== 'GET') as [string, ...string[]]), path, query, body: z.string().optional().describe('What to send, usually JSON.') } }, use('send_request'))
    return mcp
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const m = req.url?.match(/^\/(mcp|web|api)\/([a-f0-9]+)(?:\/([a-z0-9-]+))?\/?$/)
    const api = m?.[1] === 'api' ? this.apis?.about(m[3] ?? '') : null
    if (!m || !this.tokens.has(m[2]!) || m[1] === 'web' && !this.web || (m[1] === 'api' ? !api : m[3])) {
      res.writeHead(404).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end()
      return
    }
    const token = m[2]!
    const gone = new AbortController()
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    let body: unknown
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      res.writeHead(400).end()
      return
    }
    const mcp = api ? this.buildApi(token, api, gone.signal) : m[1] === 'web' ? this.buildWeb(token, gone.signal) : this.buildMcp(token)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => {
      gone.abort()
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  }
}
