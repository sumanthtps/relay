import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { folderFailure, isFolderError } from '../src/shared/folder'
import { Relay } from '../src/core/relay'
import { RelayDb } from '../src/core/db'
import type { ApprovalRequest, Plan, RelayEvent } from '../src/shared/types'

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
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.OPENAI_API_KEY
  await relay.shutdown()
  rmSync(dir, { recursive: true, force: true })
})

describe('Relay backend with fake CLIs', () => {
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
      ['s2', 'edit_small', 'sonnet', 'medium', 'done']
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
    const edited = relay.editPlanRow(plan.id, 's1', { model: 'gpt-6-luna', effort: 'medium' })!
    expect(edited.rows[0].assignment).toMatchObject({ engine: 'codex', model: 'gpt-6-luna', effort: 'medium', reason: 'your choice' })
    expect(edited.rows[0].estimate.codex.high).toBeGreaterThan(0)
    await relay.approvePlan(plan.id)
    const done = relay.db.getPlan(plan.id)!
    expect(done.status).toBe('done')
    expect(done.rows[0].resultSummary).toContain('codex[gpt-6-luna/medium]')
    expect(relay.rememberPlanChoices(plan.id)).toHaveLength(1)
  })

  it('escalates a failed step one tier', async () => {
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
    expect(workspace.startsWith(dir)).toBe(true)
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
