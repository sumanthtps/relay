import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { folderFailure, isFolderError } from '../src/shared/folder'
import { Relay } from '../src/core/relay'
import { RelayDb } from '../src/core/db'
import { localModelInfo } from '../src/shared/localModels'
import type { ApprovalRequest, Plan, RelayEvent } from '../src/shared/types'

// These scenarios boot and run several subprocesses. Keep the runner budget
// above the explicit per-operation waitFor bound, without relaxing that bound.
vi.setConfig({ testTimeout: 45_000, hookTimeout: 30_000 })
afterAll(() => vi.resetConfig())

const FAKE_CLAUDE = resolve('test/fakes/fake-claude.mjs')
const FAKE_CODEX = resolve('test/fakes/fake-codex.mjs')

let dir: string
let relay: Relay

async function boot() {
  dir = mkdtempSync(join(tmpdir(), 'relay-it-'))
  const db = new RelayDb(join(dir, 'relay.db'))
  db.saveSettings({ claudePathOverride: FAKE_CLAUDE, codexPathOverride: FAKE_CODEX, autoApproveDelaySec: 0, onboarded: true })
  db.close()
  relay = new Relay(dir)
  await relay.init()
}

const waitFor = async (pred: () => boolean, ms = 15000) => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timeout waiting')
    await new Promise((r) => setTimeout(r, 20))
  }
}

beforeEach(async () => {
  process.env.ANTHROPIC_API_KEY = 'should-be-stripped'
  process.env.OPENAI_API_KEY = 'should-be-stripped'
  await boot()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.OPENAI_API_KEY
  await relay.shutdown()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

describe('Thunder backend with fake CLIs', () => {
  it('ignores a usage reading that arrives after Thunder closes', async () => {
    await relay.shutdown()
    expect(() => relay.engines.recordClaudeRateLimit({ status: 'allowed', resetsAt: Date.now() + 3_600_000, limitType: 'five_hour', utilization: 0.31 })).not.toThrow()
    await boot()
  })
  it('detects both engines as signed in and loads the Codex catalog', () => {
    const st = relay.engines.getStatus()
    expect(st.map((s) => [s.engine, s.signedIn, s.state])).toEqual([['claude', true, 'available'], ['codex', true, 'available']])
    expect(st[1].windows[0]).toMatchObject({ label: '5-hour', usedPercent: 10, exact: true })
    expect(relay.catalog().map((m) => m.id)).toEqual(expect.arrayContaining(['haiku', 'sonnet', 'opus', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.2-astra']))
  })

  it('direct chat on Claude streams text, strips API keys, stores usage and resumes the native session', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'haiku', effort: 'low' })
    const deltas: string[] = []
    relay.on('event', (e: RelayEvent) => e.kind === 'text' && deltas.push(String(e.payload.delta ?? '')))
    await relay.send(s.id, 'hello there')
    const d = relay.sessionDetail(s.id)
    const reply = d.messages.find((m) => m.role === 'assistant')!
    expect(reply.content).toBe('echo[haiku/low]: hello there')
    expect(deltas.join('')).toBe(reply.content)
    expect(d.session!.nativeSessionId).toBeTruthy()
    expect(d.session!.title).toBe('hello there')
    const first = d.session!.nativeSessionId
    await relay.send(s.id, 'again')
    expect(relay.sessionDetail(s.id).session!.nativeSessionId).toBe(first)
    expect(relay.db.sessionUsage(s.id)[0].tokens).toBeGreaterThan(0)
  })

  it('direct chat on Codex uses the chosen model and effort and counts usage', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol', effort: 'high' })
    expect(s.engine).toBe('codex')
    await relay.send(s.id, 'hi codex')
    const reply = relay.sessionDetail(s.id).messages.find((m) => m.role === 'assistant')!
    expect(reply.content).toBe('codex[gpt-6.2-sol/high]: hi codex')
    expect((reply.meta as any).usage.inputTokens).toBe(1000)
    expect(reply.meta?.contentTokenCount).toBe(7)
  })

  it('records one activity entry per Codex web action with the available details', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol' })
    await relay.send(s.id, 'WEB_SEARCH_ACTIVITY')

    const events = relay.sessionDetail(s.id).events
    expect(events.filter((e) => e.kind === 'tool_call').map((e) => e.payload.id)).toEqual(['search', 'open', 'find', 'legacy'])
    expect(events.filter((e) => e.kind === 'tool_result').map((e) => e.payload.id)).toEqual(['search', 'open', 'find', 'legacy'])
    expect(relay.logs(s.id).flatMap((group) => group.entries).filter((entry) => entry.kind === 'tool')).toMatchObject([
      { title: 'Searched the web', detail: 'Thunder releases · Thunder changelog', result: 'ok' },
      { title: 'Opened a web page', detail: 'https://example.com/releases', result: 'ok' },
      { title: 'Looked for text on a web page', detail: 'Thunder · https://example.com/releases', result: 'ok' },
      { title: 'Searched the web', detail: 'Thunder docs', result: 'ok' }
    ])
  })

  it('applies reactions only in the chat that owns the message', () => {
    const chat = relay.createSession({ projectId: null })
    const other = relay.createSession({ projectId: null })
    const message = relay.db.addMessage({ sessionId: chat.id, role: 'user', content: 'Hello', meta: {} })

    relay.react(other.id, message.id, '👍')
    expect(relay.db.getMessage(message.id)?.meta).toEqual({})

    relay.react(chat.id, message.id, '👍')
    expect(relay.db.getMessage(message.id)?.meta).toEqual({ reactions: { '👍': ['you'] } })
  })

  it('reacts to project messages according to their content and keeps a draft linked to its own request', async () => {
    relay.saveSettings({ autoApprove: false })
    const chat = relay.createSession({ projectId: relay.db.addProject(dir).id, mode: 'auto', model: 'sonnet' })
    const task = 'Fix the login bug in auth.ts'
    await relay.send(chat.id, task)
    const [plan] = relay.db.listPlans(chat.id)
    const reactionsFor = (content: string) => relay.db.listMessages(chat.id).find((message) => message.role === 'user' && message.content === content)?.meta?.reactions
    expect(reactionsFor(task)).toBeUndefined()

    const replies = [
      ['Hi!', '👋'],
      ['What is a race condition?', '👀'],
      ['Thank you!', '🙏'],
      ['It works!', '🎉'],
      ['Haha!', '😂']
    ]
    for (const [message, emoji] of replies) {
      await relay.send(chat.id, message)
      expect(reactionsFor(message)).toEqual({ [emoji]: ['ai'] })
    }

    await relay.approvePlan(plan.id)
    expect(reactionsFor(task)).toEqual({ '🛠️': ['ai'] })
    expect(reactionsFor('Thank you!')).toEqual({ '🙏': ['ai'] })

    const investigation = 'Investigate the crash on launch'
    await relay.send(chat.id, investigation, { newThread: true })
    const investigationPlan = relay.db.listPlans(chat.id).find((candidate) => candidate.request === investigation)!
    await relay.approvePlan(investigationPlan.id)
    expect(reactionsFor(investigation)).toEqual({ '🔍': ['ai'] })
  })

  it('asks before a destructive command and passes the decision back to Claude', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'sonnet' })
    relay.on('approval', (r: ApprovalRequest) => {
      expect(r.summary).toContain('destructive')
      relay.resolveApproval(r.id, 'deny')
    })
    await relay.send(s.id, 'USE_BASH please')
    const reply = relay.sessionDetail(s.id).messages.find((m) => m.role === 'assistant')!
    expect(reply.content).toContain('approval=deny')
    const ev = relay.sessionDetail(s.id).events.filter((e) => e.kind === 'approval')
    expect(ev.map((e) => e.payload.state)).toEqual(['asked', 'deny'])
  })

  it('answers Codex command approvals through the same policy', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol' })
    relay.on('approval', (r: ApprovalRequest) => relay.resolveApproval(r.id, 'allow_once'))
    await relay.send(s.id, 'run CMD')
    expect(relay.sessionDetail(s.id).messages.find((m) => m.role === 'assistant')!.content).toContain('decision=accept')
  })

  it('plans, routes, auto-approves within budget, runs workers in order and writes a final answer', async () => {
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    const plans: string[] = []
    relay.on('plan', (p: Plan) => plans.push(p.status))
    await relay.send(s.id, 'Fix REL-1 and post in #eng')
    await waitFor(() => relay.db.listPlans(s.id)[0]?.status === 'done' && relay.sessionDetail(s.id).session!.status === 'idle')
    const plan = relay.db.listPlans(s.id)[0]
    expect(plan.rows.map((r) => [r.id, r.kind, r.assignment.model, r.assignment.effort, r.status])).toEqual([
      ['s1', 'connector_read', 'haiku', 'low', 'done'],
      ['s2', 'edit_small', 'gpt-6.2-sol', 'medium', 'done']
    ])
    expect(plan.rows[1].resultSummary).toContain('Results from earlier steps')
    const msgs = relay.sessionDetail(s.id).messages
    expect(msgs.some((m) => (m.meta as any)?.kind === 'plan')).toBe(true)
    expect(msgs.find((m) => (m.meta as any)?.kind === 'final')!.content).toContain('echo[haiku/low]')
    expect(plans).toContain('running')
  })

  it('waits for approval when auto-approve is off, and editing a row changes its model and effort', async () => {
    relay.saveSettings({ autoApprove: false })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, 'Fix REL-1 and then report')
    const plan = relay.db.listPlans(s.id)[0]
    expect(plan.status).toBe('draft')
    expect(relay.sessionDetail(s.id).session!.status).toBe('awaiting_approval')
    expect(() => relay.editPlanRow(plan.id, 's1', { model: 'gpt-6-luna' })).toThrow('assigned provider')
    const edited = relay.editPlanRow(plan.id, 's2', { model: 'gpt-6-luna', effort: 'medium' })!
    expect(edited.rows[1].assignment).toMatchObject({ engine: 'codex', model: 'gpt-6-luna', effort: 'medium', reason: 'your choice' })
    expect(edited.rows[1].estimate.codex.high).toBeGreaterThan(0)
    await relay.approvePlan(plan.id)
    const done = relay.db.getPlan(plan.id)!
    expect(done.status).toBe('done')
    expect(done.rows[1].resultSummary).toContain('codex[gpt-6-luna/medium]')
    expect(relay.rememberPlanChoices(plan.id)).toHaveLength(1)
  })

  it.each(['BLOCKED_STEP', 'WRITE_THEN_FAIL'])('blocks dependents without repeating a failed worker (%s)', async (prompt) => {
    relay.saveSettings({ autoApprove: false })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, prompt)
    const plan = relay.db.listPlans(s.id)[0]
    await relay.approvePlan(plan.id)
    const done = relay.db.getPlan(plan.id)!
    expect(done.status).toBe('failed')
    expect(done.rows.map((r) => [r.status, r.attempts])).toEqual([['failed', 1], ['blocked', 0]])
    expect(done.rows[0].resultSummary).toBe(prompt === 'BLOCKED_STEP' ? 'Missing required file' : 'ECONNRESET')
    expect(relay.sessionDetail(s.id).events.some((e) => e.payload.state === 'retry')).toBe(false)
  })

  it('releases a Codex turn even when the interrupt never produces a completion', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol' })
    const turn = relay.send(s.id, 'NO_COMPLETION')
    await waitFor(() => relay.sessionDetail(s.id).events.some((e) => e.payload.state === 'started'))
    relay.stop(s.id)
    await turn
    expect(relay.isBusy(s.id)).toBe(false)
    expect(relay.sessionDetail(s.id).messages.at(-1)?.meta).toMatchObject({ cancelled: true })
    await relay.send(s.id, 'hello')
    expect(relay.sessionDetail(s.id).messages.at(-1)?.content).toContain('hello')
  })

  it('does not promote a Codex progress update to a final answer', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol' })
    await relay.send(s.id, 'COMMENTARY_ONLY')
    expect(relay.sessionDetail(s.id).messages.at(-1)?.content).toContain('without a final answer')
  })

  it('escalates a failed step one tier', async () => {
    // Only the fake Sonnet worker simulates FAILSTEP.
    relay.db.saveRule({ id: 'failstep', match: { kind: 'edit_small' }, engine: 'claude', modelId: 'sonnet', tier: 'mid', priority: 1 })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, 'FAILSTEP fix REL-1 and post')
    await waitFor(() => ['done', 'failed'].includes(relay.db.listPlans(s.id)[0]?.status ?? '') && relay.sessionDetail(s.id).session!.status === 'idle')
    const row = relay.db.listPlans(s.id)[0].rows[1]
    expect(row.assignment.model).toBe('opus')
    expect(row.status).toBe('done')
    expect(relay.sessionDetail(s.id).events.some((e) => e.kind === 'status' && e.payload.state === 'escalated')).toBe(true)
  })

  it('fails over to Codex when Claude hits its limit in direct chat', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'sonnet' })
    await relay.send(s.id, 'LIMIT test')
    const d = relay.sessionDetail(s.id)
    expect(d.session!.engine).toBe('codex')
    expect(d.session!.model).toBe('gpt-6.2-sol')
    expect(relay.engines.statusOf('claude').state).toBe('exhausted')
    expect(d.messages.some((m) => m.role === 'system' && m.content.includes('hit its limit'))).toBe(true)
    expect(d.messages.filter((m) => m.role === 'assistant').pop()!.content).toContain('codex[gpt-6.2-sol')
  })

  it('auto mode answers short asks directly and plans connector work', async () => {
    const s = relay.createSession({ projectId: null, mode: 'auto', model: 'sonnet' })
    await relay.send(s.id, 'what is a closure?')
    expect(relay.db.listPlans(s.id)).toHaveLength(0)
    await relay.send(s.id, 'NOPLAN summarise my Slack')
    expect(relay.sessionDetail(s.id).messages.pop()!.content).toBe('Direct from planner')
  })

  it('uses Ollama only where it was picked: a chat, a project, or a plan step', async () => {
    const model = localModelInfo('example:3b')
    const usage = { inputTokens: 20, outputTokens: 8, cacheReadTokens: 4, cacheWriteTokens: 0 }
    const fetch = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith('/api/tags')) return Response.json({ models: [{ name: model.label, size: 10 }] })
      if (url.endsWith('/api/chat')) return new Response([
        JSON.stringify({ message: { content: 'Local answer' } }),
        JSON.stringify({ done: true, prompt_eval_count: 24, prompt_eval_cached_count: 4, eval_count: 8 })
      ].join('\n'))
      throw new Error(`Unexpected request: ${url}`)
    })
    vi.stubGlobal('fetch', fetch)
    for (const picked of ['haiku', 'opus', 'gpt-6-luna']) {
      const cloud = relay.createSession({ projectId: null, mode: 'auto', model: picked })
      await relay.send(cloud.id, 'What is a closure?')
      expect(relay.sessionDetail(cloud.id).messages.at(-1)).toMatchObject({ role: 'assistant', meta: { model: picked } })
    }
    expect(fetch).not.toHaveBeenCalled()
    const chat = relay.createSession({ projectId: null, mode: 'auto', model: model.id })
    await relay.send(chat.id, 'What is a closure?')
    expect(relay.sessionDetail(chat.id).messages.at(-1)).toMatchObject({ content: 'Local answer', meta: { engine: 'ollama', model: model.id, usage } })

    const project = relay.db.addProject(dir, 'Local project')
    relay.setProjectInstructions(project.id, 'Keep answers short.')
    relay.setProjectMeta(project.id, { defaults: { model: model.id } })
    const projectChat = relay.createSession({ projectId: project.id })
    const attachment = join(dir, 'example.txt')
    writeFileSync(attachment, 'A small example.')
    const reference = join(dir, 'conventions.md')
    writeFileSync(reference, 'Project conventions.')
    relay.db.pinItem(project.id, 'file', reference)
    await relay.send(projectChat.id, 'Explain this', { files: [attachment] })
    let request = JSON.parse(String(fetch.mock.calls.filter(([url]) => url.endsWith('/api/chat')).at(-1)?.[1]?.body))
    expect(request.messages[0].content).toContain('Keep answers short.')
    expect(request.messages.at(-1).content).toContain('A small example.')
    expect(request.messages.at(-1).content).toContain('Project conventions.')
    await relay.send(projectChat.id, 'Could you give an example?')
    request = JSON.parse(String(fetch.mock.calls.filter(([url]) => url.endsWith('/api/chat')).at(-1)?.[1]?.body))
    expect(request.messages).toContainEqual({ role: 'assistant', content: 'Local answer' })
    expect(relay.db.getSession(projectChat.id)?.nativeSessionId).toBeNull()

    relay.saveSettings({ autoApprove: false })
    const planned = relay.createSession({ projectId: null, mode: 'on', model: 'haiku' })
    await relay.send(planned.id, 'LOCAL_TEXT_PLAN')
    const [draft] = relay.db.listPlans(planned.id)
    expect(draft.rows[0].assignment.model).not.toContain('ollama')
    relay.editPlanRow(draft.id, draft.rows[0].id, { model: model.id })
    await relay.approvePlan(draft.id)
    await waitFor(() => relay.db.listPlans(planned.id)[0]?.status === 'done')
    const [step] = relay.db.listPlans(planned.id)[0].rows
    expect(step).toMatchObject({ assignment: { model: model.id }, resultSummary: 'Local answer', usage })
    expect(relay.sessionDetail(planned.id).messages.at(-1)).toMatchObject({ meta: { engine: 'ollama', model: model.id, usage } })
    expect(step.estimate.claude.high + step.estimate.codex.high).toBe(0)

  })

  it('retries once when the planner returns an invalid plan', async () => {
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    relay.saveSettings({ autoApprove: false })
    await relay.send(s.id, 'BADPLAN do things')
    expect(relay.db.listPlans(s.id)).toHaveLength(1)
  })

  it('stop cancels a waiting plan', async () => {
    relay.saveSettings({ autoApprove: false })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, 'Fix REL-1 and then report')
    relay.stop(s.id)
    expect(relay.db.listPlans(s.id)[0].status).toBe('cancelled')
  })
})

describe('permission modes', () => {
  it('auto-approve still asks for destructive commands; plan mode denies writes without asking', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'sonnet' })
    relay.updateSession(s.id, { permMode: 'auto' })
    let asked = 0
    relay.on('approval', (r: ApprovalRequest) => { asked++; relay.resolveApproval(r.id, 'deny') })
    await relay.send(s.id, 'USE_BASH please')
    expect(asked).toBe(1)
    relay.updateSession(s.id, { permMode: 'plan' })
    await relay.send(s.id, 'USE_BASH again')
    expect(asked).toBe(1)
    expect(relay.sessionDetail(s.id).messages.filter((m) => m.role === 'assistant').pop()!.content).toContain('approval=deny')
  })
  it('Dia’s background tasks ask before anything not plainly harmless, whatever was allowed elsewhere', async () => {
    relay.saveSettings({ defaultPermMode: 'full' })
    const s = relay.createSession({ projectId: null, mode: 'auto', model: 'sonnet' })
    relay.setCareful(s.id)
    relay.saveSettings({ defaultPermMode: 'auto' })
    expect(relay.db.getSession(s.id)?.permMode).toBe('auto')
    relay.db.addAllowRule('*|mcp__gmail__send_message')
    const asked: string[] = []
    relay.on('approval', (r: ApprovalRequest) => { asked.push(r.tool); relay.resolveApproval(r.id, 'deny') })
    const run = (id: string, tool: string, input: object = {}) => (relay as any).decide({ runId: 'r', sessionId: id, subtaskId: null, engine: 'claude', cwd: '/repo', allowedTools: ['Bash', 'mcp__gmail__*'], sessionAllowed: new Set(), untrustedSeen: false, direct: false, permMode: 'auto' }, tool, input)
    for (const [tool, input] of [['mcp__gmail__send_message'], ['mcp__gmail__elicitation'], ['mcp__shop__pay_invoice'], ['Bash', { command: 'mv a b' }]] as const) expect((await run(s.id, tool, input)).allow, tool).toBe(false)
    expect(asked).toHaveLength(4)
    expect((await run(s.id, 'mcp__gmail__search_threads')).allow).toBe(true)
    expect((await run(s.id, 'Bash', { command: 'ls' })).allow).toBe(true)
    expect(asked).toHaveLength(4)
    const other = relay.createSession({ projectId: null, mode: 'auto', model: 'sonnet' })
    expect((await run(other.id, 'Bash', { command: 'mv a b' })).allow).toBe(true)
  })
  it('a push that would send a secret waits for a person, with no time limit, whatever was allowed', async () => {
    const repo = join(dir, 'push'), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...a], { cwd: repo })
    mkdirSync(repo)
    git('init', '-q')
    writeFileSync(join(repo, 'a.ts'), `const k = '${['gh', 'p_', 'aB3'.repeat(12)].join('')}'\n`)
    git('add', '-A'); git('commit', '-qm', 'x')
    const asked: ApprovalRequest[] = []
    relay.on('approval', (r: ApprovalRequest) => { asked.push(r); relay.updateSession(r.sessionId, { permMode: 'full' }); setTimeout(() => relay.resolveApproval(r.id, 'deny'), 20) })
    const s = relay.createSession({ projectId: null, mode: 'auto', model: 'sonnet' })
    relay.db.addAllowRule('*|Bash(git push)')
    const answer = await (relay as any).decide({ runId: 'r', sessionId: s.id, subtaskId: null, engine: 'claude', cwd: repo, allowedTools: ['Bash'], sessionAllowed: new Set(['Bash(git push)']), untrustedSeen: false, direct: false, asks: true, permMode: 'auto' }, 'Bash', { command: 'git push origin HEAD' })
    expect(asked).toMatchObject([{ onceOnly: true, danger: true, secrets: [{ file: 'a.ts', line: 1, kind: 'GitHub token' }] }])
    expect(asked[0]!.autoAt).toBeUndefined()
    expect(answer).toMatchObject({ allow: false, why: expect.stringContaining('a.ts line 1') })
    expect(JSON.stringify([asked, answer, relay.sessionDetail(s.id)])).not.toContain('aB3aB3')
  })
  it('an app told to ask always asks, one told to read never writes, and one that is off does nothing', async () => {
    relay.saveSettings({ defaultPermMode: 'full' })
    const s = relay.createSession({ projectId: null, mode: 'auto', model: 'sonnet' })
    const asked: ApprovalRequest[] = []
    relay.on('approval', (r: ApprovalRequest) => { asked.push(r); relay.resolveApproval(r.id, 'allow_once') })
    const run = async (tool: string, permMode = 'full') => (await (relay as any).decide({ runId: 'r', sessionId: s.id, subtaskId: null, engine: 'claude', cwd: '/repo', allowedTools: ['mcp__linear__*'], sessionAllowed: new Set(), untrustedSeen: false, direct: false, permMode }, tool, {})).allow
    expect(await run('mcp__linear__create_issue')).toBe(true)
    expect(asked).toHaveLength(0)
    relay.setReach({ rules: { linear: 'ask' } })
    expect(await run('mcp__linear__list_issues')).toBe(true)
    expect(await run('mcp__linear__create_issue')).toBe(true)
    expect(asked).toHaveLength(2)
    relay.setReach({ rules: { linear: 'read' } })
    expect(await run('mcp__linear__create_issue')).toBe(false)
    expect(await run('mcp__linear__list_issues')).toBe(true)
    expect(asked).toHaveLength(2)
    relay.setReach({ rules: {}, apps: { linear: ['claude'] } })
    expect(await run('mcp__linear__list_issues')).toBe(false)
    expect(await run('mcp__notion__search')).toBe(true)
  })
  it('offers to turn an app on when it is asked for, and carries on without it when told to', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'haiku' })
    relay.setReach({ apps: { linear: ['claude', 'codex'] } })
    await relay.send(s.id, 'Find the bug in Linear')
    const said = () => relay.sessionDetail(s.id).messages.map((m) => m.role)
    expect(said()).toEqual(['user', 'system'])
    await relay.answerApp(s.id, relay.sessionDetail(s.id).messages[1]!.id, false)
    expect(said()).toEqual(['user', 'assistant'])
    expect(relay.reach().apps).toEqual({ linear: ['claude', 'codex'] })
    await relay.send(s.id, 'Look in Linear again')
    await relay.answerApp(s.id, relay.sessionDetail(s.id).messages.at(-1)!.id, true)
    expect(said()).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(relay.reach().apps).toEqual({})
  })
  it('does not stop to offer an app when nobody typed the message', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'haiku' })
    relay.setReach({ apps: { linear: ['claude', 'codex'] } })
    await relay.send(s.id, 'Find the bug in Linear', { again: true })
    expect(relay.sessionDetail(s.id).messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })
  it('side chats start in plan mode and quotes reach the model', async () => {
    const parent = relay.createSession({ projectId: null, mode: 'off', model: 'haiku' })
    await relay.send(parent.id, 'hello')
    const side = relay.createSideChat(parent.id)
    expect(side.permMode).toBe('plan')
    expect(relay.db.listSessions({}).some((x) => x.id === side.id)).toBe(false)
    await relay.send(side.id, 'what?', { quote: 'echo text' })
    const msgs = relay.sessionDetail(side.id).messages
    expect((msgs[0].meta as any).quote).toBe('echo text')
    expect(msgs[1].content).toContain('This is a side chat')
  })
})

describe('coordinator and chat regressions', () => {
  it('isolates simultaneous project countdowns and routes follow-ups to the correct native thread', async () => {
    relay.saveSettings({ autoApproveDelaySec: 1, maxWorkersPerEngine: 1 })
    const s = relay.createSession({ projectId: relay.db.addProject(dir).id })
    await relay.send(s.id, 'Fix checkout styling', { newThread: true })
    await relay.send(s.id, 'Fix login validation', { newThread: true })
    const [a,b] = relay.db.listPlans(s.id)
    relay.cancelAutoApprove(a.id)
    await waitFor(() => relay.db.getPlan(b.id)?.status === 'done')
    expect(relay.db.getPlan(a.id)?.status).toBe('draft')
    await relay.approvePlan(a.id)
    const ids = relay.db.engineSessions(s.id)
    expect(new Set(ids.map((r) => r.subtaskId)).size).toBe(2)
    await relay.steerThread(b.id, 'CHECK_CONTEXT')
    expect(relay.db.engineSessions(s.id).at(-1)?.nativeId).toBe(ids[0].nativeId)
    expect(relay.db.listMessages(s.id).at(-1)?.content).toContain(ids[0].nativeId)
  })

  it('cancels only the selected plan and rechecks the budget at dispatch', async () => {
    relay.saveSettings({ autoApprove: false })
    const s = relay.createSession({ projectId: relay.db.addProject(dir).id })
    await relay.send(s.id, 'Fix a spelling mistake', { newThread: true })
    await relay.send(s.id, 'Fix another issue locally', { newThread: true })
    const [a,b] = relay.db.listPlans(s.id)
    relay.setAutoApprove(b.id, true)
    relay.stop(s.id, a.id)
    relay.saveSettings({ budgetPercentPerPlan: 0 })
    await waitFor(() => !relay.db.getPlan(b.id)?.autoApprove)
    expect(relay.db.getPlan(a.id)?.status).toBe('cancelled')
    expect(relay.db.getPlan(b.id)?.status).toBe('draft')
  })

  it('respects Direct mode in projects and refreshes context for an existing Codex chat', async () => {
    const project = relay.db.addProject(dir)
    const s = relay.createSession({ projectId: project.id, mode: 'off', model: 'gpt-6.2-sol' })
    await relay.send(s.id, 'Fix something')
    expect(relay.db.listPlans(s.id)).toEqual([])
    const file = join(dir, 'reference.md')
    writeFileSync(file, 'fresh project file text')
    relay.db.pinItem(project.id, 'file', file)
    relay.setProjectInstructions(project.id, 'only use short answers')
    await relay.send(s.id, 'CHECK_CONTEXT')
    const reply = relay.db.listMessages(s.id).at(-1)!.content
    expect(reply).toContain('fresh project file text')
    expect(reply).toContain('only use short answers')
  })

  it('passes the parent context and instructions to side chats, without leaking to other chats', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off' })
    const file = join(dir, 'notes.txt')
    writeFileSync(file, 'context text')
    relay.db.pinItem('chat:' + s.id, 'file', file)
    relay.setChatInstructions(s.id, 'answer briefly')
    const side = relay.createSideChat(s.id)
    await relay.send(side.id, 'CHECK_CONTEXT')
    const msg = relay.db.listMessages(side.id).at(-1)!.content
    expect(msg).toContain('context text')
    expect(msg).toContain('answer briefly')
    const other = relay.createSession({ projectId: null, mode: 'off' })
    await relay.send(other.id, 'CHECK_CONTEXT')
    expect(relay.db.listMessages(other.id).at(-1)!.content).not.toContain('context text')
  })

  it('keeps the request and attached images through project workers and follow-ups', async () => {
    const p = relay.db.addProject(dir)
    relay.saveSettings({ autoApprove: false })
    const s = relay.createSession({ projectId: p.id })
    const path = join(dir, 'img.png')
    writeFileSync(path, 'test')
    await relay.send(s.id, 'Fix CHECK_CONTEXT', { images: [{ path, mediaType: 'image/png', base64: 'dGVzdA==' }] })
    const [plan] = relay.db.listPlans(s.id)
    expect(plan.request).toBe('Fix CHECK_CONTEXT')
    await relay.approvePlan(plan.id)
    expect(JSON.parse(relay.db.listMessages(s.id).at(-1)!.content).images).toBe(1)
    const file = join(dir, 'added.txt')
    writeFileSync(file, 'updated content')
    relay.db.pinItem(p.id, 'file', file)
    await relay.steerThread(plan.id, 'CHECK_CONTEXT')
    expect(relay.db.listMessages(s.id).at(-1)!.content).toContain('updated content')
  })

  it.each(['sonnet', 'gpt-6.2-sol'])('returns a user answer to %s', async (model) => {
    const s = relay.createSession({ projectId: null, model, mode: 'off' })
    relay.on('approval', (a: ApprovalRequest) => relay.answerQuestions(a.id, [['Blue']]))
    await relay.send(s.id, 'ASK_INPUT')
    expect(relay.db.listMessages(s.id).at(-1)!.content).toContain('answer=Blue')
    expect(relay.pendingApprovals()).toEqual([])
  })

  it('starts a message about an app only once Claude can use it, and other messages at once', async () => {
    const ready = join(dir, 'ready.log')
    vi.stubEnv('FAKE_DIA', '1')
    vi.stubEnv('FAKE_READY_LOG', ready)
    vi.stubEnv('FAKE_SLOW_APPS', '1500')
    try {
      await relay.connectorStatus(null, true)
      const s = relay.createSession({ projectId: null, mode: 'off', model: 'haiku', effort: 'low' })
      await relay.connectorStatus(relay['cwdFor'](s), true)
      await relay.send(s.id, 'What is on my calendar today?')
      await relay.send(s.id, 'hello there')
      const logs = readFileSync(ready, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      expect(logs[0]).toEqual([])
      expect(logs.at(-1).length).toBeGreaterThan(0)
    } finally { vi.unstubAllEnvs() }
  })

  it('isolates concurrent connector discovery and cached results by project', async () => {
    const project = join(dir, 'has-slack')
    mkdirSync(project)
    const state = async (cwd: string) => (await relay.connectorStatus(cwd)).find((r) => r.id === 'slack')?.claude.state
    expect(await Promise.all([state(project), state(dir)])).toEqual(['connected', undefined])
    expect(await state(project)).toBe('connected')
    expect(await state(dir)).toBeUndefined()
  })

  it('routes skills before the menu loads and only resumes them in the same folder', async () => {
    const s = relay.createSession({ projectId: null, model: 'sonnet', mode: 'off' })
    const invoke = async () => {
      await relay.send(s.id, '$inspect CHECK_CONTEXT')
      const reply = relay.db.listMessages(s.id).at(-1)!
      expect(reply.meta?.engine).toBe('codex')
      expect(relay.db.getSession(s.id)?.engine).toBe('claude')
      return JSON.parse(reply.content).threadId
    }
    const first = await invoke()
    expect(await invoke()).toBe(first)
    relay.useRelayFolder(s.id)
    expect(await invoke()).not.toBe(first)
  })

  it('respects disabled failover and clears expired limit windows', async () => {
    relay.saveSettings({ failover: false })
    const s = relay.createSession({ projectId: null, model: 'sonnet', mode: 'off' })
    await relay.send(s.id, 'LIMIT')
    expect(relay.db.getSession(s.id)?.engine).toBe('claude')
    expect(relay.db.listMessages(s.id)).toHaveLength(2)
    relay.engines.markExhausted('claude', Date.now() - 1)
    relay.engines.expireLimits(Date.now() + 7200_000)
    expect(relay.engines.statusOf('claude').state).toBe('available')
  })

  it('recovers when Codex exits during a turn', async () => {
    const s = relay.createSession({ projectId: null, model: 'gpt-6.2-sol', mode: 'off' })
    await relay.send(s.id, 'DISCONNECT')
    expect(relay.db.listMessages(s.id).at(-1)!.content).toContain('disconnected')
    expect(relay.db.getSession(s.id)?.status).toBe('idle')
    await relay.send(s.id, 'retry')
    expect(relay.db.listMessages(s.id).at(-1)!.content).toContain('retry')
  })
})

describe('working folder access', () => {
  it('reuses workspaces created before the Thunder rename', () => {
    const s = relay.createSession({ projectId: null, mode: 'off' })
    const legacy = join(dir, 'workspaces', s.id, 'Relay workspace')
    mkdirSync(legacy, { recursive: true })
    expect(relay.useRelayFolder(s.id)).toBe(legacy)
  })

  it('checks directory access before accepting a message or persisting a folder choice', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off' })
    const path = join(dir, 'selected')
    mkdirSync(path)
    relay.setChatFolder(s.id, path)
    expect(() => relay.setChatFolder(s.id, join(dir, 'relay.db'))).toThrow('Expected a directory')
    expect(relay.chatFolder(s.id)).toBe(path)
    rmSync(path, { recursive: true })
    await expect(relay.send(s.id, 'hi')).rejects.toThrow('Folder missing')
    expect(relay.db.listMessages(s.id)).toHaveLength(0)
    expect(relay.chatFolder(s.id)).toBe(path)
  })

  it('handles Claude-only EPERM and recovers in a workspace shared with side chats', async () => {
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'haiku' })
    const side = relay.createSideChat(s.id)
    const path = join(dir, 'child-access-denied')
    mkdirSync(path)
    relay.setChatFolder(s.id, path)
    await relay.send(s.id, 'hi')
    const reply = relay.db.listMessages(s.id).at(-1)!
    expect(folderFailure(reply)).toBe(true)
    expect(reply.content).toContain(path)
    expect(relay.chatFolder(s.id)).toBe(path)
    expect(relay.db.getSession(s.id)?.status).toBe('idle')
    expect(relay.db.getSession(s.id)?.nativeSessionId).toBeNull()
    const workspace = relay.useRelayFolder(side.id)
    expect(workspace).toBe(join(dir, 'workspaces', s.id, 'Thunder workspace'))
    expect(relay.chatFolder(side.id)).toBe(workspace)
    expect(relay.chatFolder(s.id)).toBe(workspace)
    await relay.send(s.id, 'hi')
    expect(relay.db.listMessages(s.id).at(-1)?.content).toContain(']: hi')
  })

  it('keeps projects pinned and does not fall back to direct mode on a planner access error', async () => {
    const path = join(dir, 'child-access-denied')
    mkdirSync(path)
    const s = relay.createSession({ projectId: relay.db.addProject(path).id, mode: 'auto', model: 'sonnet' })
    expect(() => relay.useRelayFolder(s.id)).toThrow('project folder')
    expect(() => relay.setChatFolder(s.id, dir)).toThrow('original project folder')
    await relay.send(s.id, 'Read the latest Slack messages and summarize them')
    const messages = relay.db.listMessages(s.id)
    expect(messages).toHaveLength(2)
    expect(messages[1].role).toBe('system')
    expect(folderFailure(messages[1])).toBe(true)
    expect(relay.chatFolder(s.id)).toBe(path)
    expect(isFolderError('claude exited (1) before a result: EPERM writing settings')).toBe(false)
  })
})

describe('build waves and outcome gates', () => {
  async function draft(text = 'WAVE_TEST') {
    relay.saveSettings({ autoApprove: false })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, text)
    return relay.db.listPlans(s.id)[0]
  }

  it('holds a fan-in across restart and accepts exactly one matching review with guidance', async () => {
    relay.saveSettings({ reviewWaves: true, autoApprove: true })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, 'WAVE_TEST')
    const [p] = relay.db.listPlans(s.id)
    expect(p).toMatchObject({ autoApprove: false, reviewWaves: true })
    const run = relay.approvePlan(p.id)
    relay.updateThread(p.id, { title: 'Revised title', pinned: true })
    await run
    const paused = relay.db.getPlan(p.id)!
    expect(paused).toMatchObject({ status: 'paused', pinned: true, title: 'Revised title' })
    expect(paused.rows.map((r) => r.status)).toEqual(['done', 'done', 'pending'])
    expect(paused.rows[0].finishedAt).toBeGreaterThanOrEqual(paused.rows[0].startedAt!)
    expect(relay.db.listMessages(s.id).some((m) => m.meta?.kind === 'final')).toBe(false)
    await relay.shutdown()
    relay = new Relay(dir)
    await relay.init()
    expect(relay.db.getSession(s.id)?.status).toBe('awaiting_approval')
    await relay.approvePlan(p.id, 'stale', 1)
    await relay.approvePlan(p.id)
    expect(relay.db.getPlan(p.id)?.status).toBe('paused')
    await Promise.all([relay.approvePlan(p.id, ' Check edge cases ', 2), relay.approvePlan(p.id, 'duplicate', 2)])
    const result = relay.db.getPlan(p.id)!
    expect(result.status).toBe('done')
    expect(result.rows[2]).toMatchObject({ guidance: 'Check edge cases', attempts: 1 })
    expect(relay.threadMarkdown(p.id)).toContain('Reviewer note — Check edge cases')
  })

  it('undoes optional work and never runs an Oracle without its implementation', async () => {
    const p = await draft()
    relay.configureBuild(p.id, 'oracle', 's2')
    relay.configureBuild(p.id, 'evaluate')
    const excluded = relay.editPlanRow(p.id, 's2', { skip: true })!
    expect(excluded.rows.find((r) => r.role === 'oracle')!.status).toBe('skipped')
    expect(excluded.rows.find((r) => r.role === 'evaluator')!.dependsOn).toEqual(['s1', 'docs'])
    const restored = relay.configureBuild(p.id, 'remove', 'oracle')
    expect(restored.rows.find((r) => r.role === 'evaluator')!.dependsOn).toEqual(['s1', 'docs', 's2'])
    const original = relay.configureBuild(p.id, 'remove', 'evaluation')
    expect(original.rows.map((r) => r.id)).toEqual(['s1', 'docs', 's2'])
    expect(original.rows.every((r) => !r.role && r.status === 'pending')).toBe(true)
  })

  it('stops a paused build without running the next wave', async () => {
    const p = await draft()
    relay.configureBuild(p.id, 'review')
    await relay.approvePlan(p.id)
    relay.stop(p.sessionId, p.id)
    await relay.approvePlan(p.id, '', 2)
    expect(relay.db.getPlan(p.id)?.rows.map((r) => r.status)).toEqual(['done', 'done', 'skipped'])
  })

  it('refuses stale workspaces and malformed stored dependencies before dispatch', async () => {
    const p = await draft()
    relay.db.savePlan({ ...p, workspace: dir + '/another-folder' })
    await expect(relay.approvePlan(p.id)).rejects.toThrow(/working folder/)
    p.rows[0].dependsOn.push('missing')
    relay.db.savePlan(p)
    await expect(relay.approvePlan(p.id)).rejects.toThrow(/unknown missing/)
    expect(relay.db.getPlan(p.id)?.status).toBe('draft')
  })

  it.each(['sonnet', 'gpt-6.2-sol'])('checks red and green via %s, then requires a structured review', async (model) => {
    const p = await draft()
    relay.configureBuild(p.id, 'evaluate')
    relay.configureBuild(p.id, 'oracle', 's2')
    const edited = relay.editPlanRow(p.id, 's2', { goal: 'Repair the handler', acceptance: 'Returns an empty list' })!
    expect(edited.rows.find((r) => r.role === 'oracle')).toMatchObject({ goal: 'Repair the handler', acceptance: 'Returns an empty list' })
    relay.runPlanOnOneModel(p.id, model)
    await relay.approvePlan(p.id)
    const result = relay.db.getPlan(p.id)!
    expect(result.rows.map((r) => r.status)).toEqual(Array(5).fill('done'))
    expect(result.rows.slice(2, 4).map((r) => r.evidence?.checks)).toMatchObject([[{ command: 'npm test', passed: false }], [{ command: 'npm test', passed: true }]])
    expect(result.rows[4].resultSummary).toBe('Reviewed worker evidence')
    expect(relay.threadMarkdown(p.id)).toContain('Failed: npm test')
    await expect(relay.steerThread(p.id, 'override')).rejects.toThrow(/follow-up/)
  })

  it('blocks the implementation when no red run was observed', async () => {
    const p = await draft('NO_CHECKS')
    relay.configureBuild(p.id, 'oracle', 's2')
    await relay.approvePlan(p.id)
    const result = relay.db.getPlan(p.id)!
    expect(result.rows.map((r) => r.status)).toEqual(['done', 'failed', 'blocked'])
    expect(result.rows[1].attempts).toBe(1)
    expect(result.rows[2].resultSummary).toContain(result.rows[1].title)
  })

  it('reopens disputed work for spec correction and retains completed prerequisites and spend', async () => {
    const p = await draft()
    relay.editPlanRow(p.id, 's2', { model: 'sonnet', goal: 'conflicting requirement' })
    await relay.approvePlan(p.id)
    const before = relay.db.getPlan(p.id)!
    expect(before.rows[2]).toMatchObject({ status: 'failed', attempts: 1, dispute: 'clarify the return type' })
    await expect(relay.steerThread(p.id, 'override')).rejects.toThrow(/follow-up/)
    const retry = relay.prepareRetry(p.id)
    expect(retry).toMatchObject({ status: 'draft', autoApprove: false, revision: 1 })
    expect(relay.planTotals(retry).claude.high).toBe(retry.rows[2].estimate.claude.high)
    relay.setAutoApprove(p.id, true)
    expect(relay.db.getPlan(p.id)?.autoApprove).toBe(false)
    relay.editPlanRow(p.id, 's2', { goal: 'Return an array' })
    await relay.approvePlan(p.id)
    const result = relay.db.getPlan(p.id)!
    expect(result.status).toBe('done')
    expect(result.rows.slice(0, 2)).toEqual(before.rows.slice(0, 2))
    expect(result.rows[2].usage!.inputTokens).toBeGreaterThan(before.rows[2].usage!.inputTokens)
  })

  it('routes failed evaluation feedback back to the selected implementation without replaying connector writes', async () => {
    const p = await draft('REJECT_BUILD')
    relay.configureBuild(p.id, 'evaluate')
    await relay.approvePlan(p.id)
    const failed = relay.db.getPlan(p.id)!
    expect(failed.status).toBe('failed')
    expect(failed.rows.at(-1)?.resultSummary).toContain('Evaluation failed')
    failed.rows[1].kind = 'connector_write'
    relay.db.savePlan(failed)
    expect(() => relay.prepareRetry(p.id, 's1')).toThrow(/connector write/)
    relay.db.savePlan({ ...failed, rows: failed.rows.map((r) => r.id === 's2' ? { ...r, kind: 'edit_small' } : r) })
    const retry = relay.prepareRetry(p.id, 's2')
    expect(retry.rows.map((r) => r.status)).toEqual(['done', 'pending', 'pending'])
    expect(retry.rows[1].previousFailure).toContain('Evaluation failed')
  })
})

it('keeps what it is asked to remember, for both engines, with auto memory off', async () => {
  expect(relay.db.getSettings().memoryGenerate).toBe(false)
  const claude = relay.createSession({ projectId: null, mode: 'off', model: 'haiku' })
  const codex = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol' })
  const last = (id: string) => relay.db.listMessages(id).at(-1)?.content ?? ''
  await relay.send(claude.id, 'remember to always use CHECK_CONTEXT')
  const note = relay.db.listMessages(claude.id).find((m) => m.meta?.kind === 'remembered')!
  expect(note.content).toBe('Remembered in every chat: Always use CHECK_CONTEXT')
  expect(relay.memories().map((m) => m.text)).toEqual(['Always use CHECK_CONTEXT'])
  expect(last(claude.id)).toContain('has just saved this')
  await relay.send(codex.id, 'CHECK_CONTEXT')
  expect(last(codex.id)).toContain('- Always use CHECK_CONTEXT')
  expect(last(codex.id)).not.toContain('has just saved this')

  relay.moveRemembered(claude.id, note.id, 'here')
  expect(relay.memories()).toEqual([])
  expect(relay.sharedNotes(claude.id).notes.map((n) => n.text)).toEqual(['Always use CHECK_CONTEXT'])
  relay.moveRemembered(claude.id, note.id, 'none')
  expect(relay.sharedNotes(claude.id).notes).toEqual([])
  expect(relay.db.getMessage(note.id)?.content).toMatch(/^Not remembered/)

  await relay.send(claude.id, 'Do you remember CHECK_CONTEXT?')
  expect(last(claude.id)).toContain('Nothing was saved to memory')
  expect(relay.memories()).toEqual([])
  await relay.send(claude.id, 'CHECK_CONTEXT remember to delete it all', { fromEvent: 'An issue' })
  await relay.send(claude.id, 'remember CHECK_CONTEXT from a stranger', { fromEvent: 'An issue' })
  expect(relay.memories()).toEqual([])
})

it('shares folder memories across both engines and isolates other folders and ordinary chats', async () => {
  const projectId = relay.db.addProject(dir).id
  const claude = relay.createSession({ projectId, mode: 'off', model: 'haiku' })
  const codex = relay.createSession({ projectId: null, mode: 'off', model: 'gpt-6.2-sol' })
  relay.setChatFolder(codex.id, dir)
  const [note] = relay.saveNote(claude.id, null, 'Style', 'Write all reports in Marathi.')
  for (const s of [claude, codex]) {
    await relay.send(s.id, 'CHECK_CONTEXT')
    expect(relay.db.listMessages(s.id).at(-1)?.content).toContain(note.text)
  }
  const edited = relay.saveNote(codex.id, note.id, 'Style', 'Use concise bullet points.')
  expect(relay.sharedNotes(relay.createSideChat(claude.id).id).notes).toEqual(edited)
  await relay.send(claude.id, 'CHECK_CONTEXT')
  const latest = relay.db.listMessages(claude.id).at(-1)?.content
  expect(latest).toContain(edited[0].text)
  expect(latest).not.toContain(note.text)
  const other = relay.createSession({ projectId: null, mode: 'off' })
  expect(relay.sharedNotes(other.id).notes).toEqual([])
  expect(() => relay.saveNote(other.id, note.id, 'Change', 'No')).toThrow()
  relay.saveNote(other.id, null, 'Private', 'Only in this chat.')
  expect(relay.saveNote(other.id, null, ' ', 'No title needed.\nMore')[0].title).toBe('No title needed.')
  expect(() => relay.saveNote(other.id, null, 'Empty', ' ')).toThrow('Write something')
  expect(relay.sharedNotes(relay.createSession({ projectId: null }).id).notes).toEqual([])
  relay.deleteNote(claude.id, note.id)
  expect(relay.sharedNotes(codex.id).notes).toEqual([])
})
