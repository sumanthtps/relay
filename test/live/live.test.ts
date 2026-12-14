import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Relay } from '../../src/core/relay'
import type { ApprovalRequest } from '../../src/shared/types'

let dir: string
let proj: string
let relay: Relay

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'relay-live-'))
  proj = mkdtempSync(join(tmpdir(), 'relay-live-proj-'))
  writeFileSync(join(proj, 'notes.txt'), 'The secret word is marmalade.\n')
  relay = new Relay(dir)
  await relay.init()
  relay.saveSettings({ autoApproveDelaySec: 0, autoApprove: true, budgetPercentPerPlan: 50 })
})
afterAll(async () => {
  await relay.shutdown()
  rmSync(dir, { recursive: true, force: true })
  rmSync(proj, { recursive: true, force: true })
})

const ready = (e: 'claude' | 'codex') => relay.engines.statusOf(e).signedIn

describe('live engines', () => {
  it('reports real engine status', () => {
    const st = relay.engines.getStatus()
    console.log(JSON.stringify(st.map((s) => ({ engine: s.engine, version: s.cliVersion, source: s.cliSource, signedIn: s.signedIn, plan: s.plan, state: s.state, windows: s.windows, error: s.error }))))
    expect(st[1].cliPath).toBeTruthy()
  })

  it('codex: direct chat on the light model with low effort', async () => {
    if (!ready('codex')) return
    const p = relay.db.addProject(proj)
    const s = relay.createSession({ projectId: p.id, mode: 'off', model: 'gpt-6-luna', effort: 'low' })
    await relay.send(s.id, 'Read notes.txt in the current folder and reply with only the secret word.')
    const reply = relay.sessionDetail(s.id).messages.find((m) => m.role === 'assistant')!
    console.log('codex reply:', reply.content, JSON.stringify(reply.meta))
    expect(reply.content.toLowerCase()).toContain('marmalade')
    expect(relay.sessionDetail(s.id).session!.nativeSessionId).toBeTruthy()
  })

  it('codex: orchestrated plan end to end', async () => {
    if (!ready('codex')) return
    const p = relay.db.addProject(proj)
    const s = relay.createSession({ projectId: p.id, mode: 'on', model: 'gpt-6.2-sol', effort: 'low' })
    relay.on('approval', (r: ApprovalRequest) => relay.resolveApproval(r.id, 'allow_once'))
    await relay.send(s.id, 'Step 1: read notes.txt and report the secret word. Step 2: write a one-line haiku that mentions that word. Keep both short.')
    const start = Date.now()
    while (Date.now() - start < 240000) {
      const plan = relay.db.listPlans(s.id)[0]
      if (plan && ['done', 'failed', 'cancelled'].includes(plan.status) && relay.sessionDetail(s.id).session!.status === 'idle') break
      if (plan?.status === 'draft' && !plan.withinBudget) await relay.approvePlan(plan.id)
      await new Promise((r) => setTimeout(r, 500))
    }
    const plan = relay.db.listPlans(s.id)[0]
    console.log('plan:', JSON.stringify(plan.rows.map((r) => ({ t: r.title, kind: r.kind, model: r.assignment.model, effort: r.assignment.effort, status: r.status, est: r.estimate.codex, sum: r.resultSummary?.slice(0, 160) }))))
    const final = relay.sessionDetail(s.id).messages.filter((m) => m.role === 'assistant').pop()!
    console.log('final:', final.content)
    console.log('usage:', JSON.stringify(relay.db.sessionUsage(s.id)), 'codex windows', JSON.stringify(relay.engines.statusOf('codex').windows))
    expect(plan.status).toBe('done')
    expect(final.content.length).toBeGreaterThan(0)
  })

  it('claude: direct chat when signed in', async () => {
    if (!ready('claude')) {
      console.log('claude not signed in; skipped')
      return
    }
    const s = relay.createSession({ projectId: null, mode: 'off', model: 'haiku', effort: 'low' })
    await relay.send(s.id, 'Reply with exactly: pong')
    const reply = relay.sessionDetail(s.id).messages.find((m) => m.role === 'assistant')!
    console.log('claude reply:', reply.content, JSON.stringify(reply.meta))
    expect(reply.content.toLowerCase()).toContain('pong')
  })
})
