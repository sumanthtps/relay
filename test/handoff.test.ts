import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Relay } from '../src/core/relay'
import { guessKind } from '../src/core/planner'
import { checkOutcome } from '../src/core/build'
import type { EngineId, PlanRow } from '../src/shared/types'

// What one tool is told about the work of the other, read from the prompts that would be sent.
let dir: string, relay: Relay, sent: { engine: EngineId; prompt: string; resumeId?: string | null; schema: boolean }[]
let answer: (req: any) => Record<string, unknown> | null
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'handoff-'))
  relay = new Relay(join(dir, 'data'))
  relay.saveSettings({ autoApprove: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  await relay.init()
  sent = []
  answer = () => null
  const real = (relay as any).runTurnInner.bind(relay)
  ;(relay as any).runTurnInner = async (req: any) => {
    sent.push({ engine: req.engine, prompt: req.prompt, resumeId: req.resumeId, schema: !!req.jsonSchema })
    const over = answer(req)
    if (over?.said) req.emit('text', { delta: over.said })
    const res = over?.skip ? { ok: false, text: '', error: null, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, nativeId: null, cancelled: false, limitReached: null } : await real(req)
    return over ? { ...res, ...(over.res as object) } : res
  }
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

const LEADS = [['claude', 'sonnet', 'codex', 'gpt-6.2-sol'], ['codex', 'gpt-6.2-sol', 'claude', 'sonnet']] as [EngineId, string, EngineId, string][]
const project = (model: string) => relay.createSession({ projectId: relay.db.addProject(dir).id, mode: 'auto', model }).id
const limit = { said: 'I changed the header already.', skip: true, res: { error: 'usage limit reached', text: 'usage limit reached', limitReached: { resetsAt: Date.now() + 3_600_000 } } }
const only = (id: string) => relay.db.listPlans(id)[0]!
const last = () => sent.at(-1)!

describe.each(LEADS)('with %s in the lead', (lead, model, other, otherModel) => {
  it('tells the lead what a thread found, once', async () => {
    const id = project(model)
    await relay.send(id, 'What is a closure?')
    await relay.send(id, `Ask ${other} to find the slow query`)
    answer = (req) => req.engine === other ? { res: { text: 'The slow query is in orders.sql.' } } : null
    await relay.approvePlan(only(id).id)
    await relay.send(id, 'What did it find?')
    expect(last()).toMatchObject({ engine: lead })
    expect(last().resumeId).toBeTruthy()
    expect(last().prompt).toContain('The slow query is in orders.sql.')
    await relay.send(id, 'What is a promise?')
    expect(last().prompt).not.toContain('orders.sql')
  })

  it('gives the planner and a new thread what the chat was about', async () => {
    const id = project(model)
    answer = () => ({ res: { text: 'Two problems: a slow query, and a missing index on orders.' } })
    await relay.send(id, 'What is wrong with checkout?')
    answer = () => null
    await relay.send(id, 'Fix the second one', { newThread: true })
    await relay.approvePlan(only(id).id)
    expect(last().prompt).toContain('missing index on orders')
    await relay.send(id, 'Fix the first one', { forceMode: 'on' })
    expect(sent.findLast((s) => s.schema)!.prompt).toContain('missing index on orders')
  })

  it('hands a half-done step to the other tool with what was done', async () => {
    const id = project(model)
    await relay.send(id, 'Fix the header', { newThread: true })
    answer = (req) => req.engine === lead ? limit : null
    await relay.approvePlan(only(id).id)
    expect(only(id).rows[0]).toMatchObject({ status: 'done', assignment: { engine: other } })
    expect(last().prompt).toContain('I changed the header already.')
    expect(last().prompt).not.toContain('Previous failure')
  })

  it('keeps the conversation when the chat itself moves over', async () => {
    const id = relay.createSession({ projectId: null, mode: 'off', model }).id
    await relay.send(id, 'My dog is called Rex')
    answer = (req) => req.engine === lead ? { ...limit, said: 'Rex would like a' } : null
    await relay.send(id, 'Suggest a toy')
    expect(last()).toMatchObject({ engine: other })
    for (const part of ['My dog is called Rex', 'Suggest a toy', 'Rex would like a']) expect(last().prompt).toContain(part)
    expect(last().prompt).not.toContain('usage limit reached')
  })

  it('moves a follow-up that hits the limit, and does not resume an old session after the other tool worked', async () => {
    const id = project(model)
    await relay.send(id, 'Fix the header', { newThread: true })
    const plan = only(id).id
    await relay.approvePlan(plan)
    answer = (req) => req.engine === lead ? limit : { res: { text: 'The header is blue now.' } }
    await relay.steerThread(plan, 'Make it blue')
    expect(relay.db.getPlan(plan)).toMatchObject({ status: 'done', rows: [{ assignment: { engine: other } }] })
    expect(last().prompt).toContain('Make it blue')
    expect(last().prompt).toContain('I changed the header already.')
    answer = () => null
    const st = relay.engines as any
    st.claudeLimits.exhaustedUntil = st.codexExhaustedUntil = null
    st.recompute('claude'); st.recompute('codex')
    relay.setThreadModel(plan, { model })
    await relay.steerThread(plan, 'Now make it bigger')
    expect(last()).toMatchObject({ engine: lead, resumeId: null })
    for (const part of ['Make it blue', 'The header is blue now.', 'Now make it bigger']) expect(last().prompt).toContain(part)
  })

  it('keeps the conversation when the last thing said was a stopped build', async () => {
    const id = relay.createSession({ projectId: null, mode: 'off', model }).id
    await relay.send(id, 'My dog is called Rex')
    relay.db.addMessage({ sessionId: id, role: 'assistant', content: 'Build stopped.', meta: { kind: 'final', planId: 'x' } })
    relay.updateSession(id, { model: otherModel })
    await relay.send(id, 'What is my dog called?')
    expect(last().prompt).toContain('My dog is called Rex')
  })
})

describe('questions', () => {
  it.each([['Explain how the project is built', 'answer'], ['List what is out of date', 'answer'], ['Why is checkout slow?', 'answer'], ['Run the tests and fix what fails', 'edit_small'], ['Show a banner on the home page', 'edit_small'], ['Find the slow query and fix it', 'edit_small']])('%s', (text, kind) => expect(guessKind(text)).toBe(kind))

  it('is answered even when the project already had a failing test, but an edit is not', () => {
    const row = (kind: string, files: string[] = []) => ({ kind, goal: 'g', acceptance: '', evidence: { files, checks: [], latest: { 'npm test': { passed: false, output: '' } } } }) as unknown as PlanRow
    const res = { ok: true, text: 'It is built with tsc.' } as any
    expect(checkOutcome(row('answer'), [], res).ok).toBe(true)
    expect(checkOutcome(row('answer', ['a.ts']), [], res).ok).toBe(false)
    expect(checkOutcome(row('edit_small'), [], res).ok).toBe(false)
  })
})
