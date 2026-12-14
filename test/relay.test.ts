import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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
    expect(msgs.find((m) => (m.meta as any)?.kind === 'final')!.content).toContain('echo[opus/low]')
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
