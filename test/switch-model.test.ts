import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Relay } from '../src/core/relay'
import type { EngineId } from '../src/shared/types'

vi.setConfig({ testTimeout: 20_000 })
// A turn hangs until it is stopped when "hang" says so. Everything else is the fake programs.
let dir: string, relay: Relay, hang: (req: any) => boolean, resumeFails: boolean
let sent: { engine: EngineId; model: string; effort: string; prompt: string; resumeId?: string | null }[]
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'switch-'))
  relay = new Relay(join(dir, 'data'))
  relay.saveSettings({ autoApprove: false, balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  await relay.init()
  sent = []; hang = () => false; resumeFails = false
  const real = (relay as any).runTurnInner.bind(relay)
  ;(relay as any).runTurnInner = async (req: any) => {
    sent.push({ engine: req.engine, model: req.model, effort: req.effort, prompt: req.prompt, resumeId: req.resumeId })
    const usage = { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }
    const none = { ok: false, text: '', structured: null, usage, limitReached: null, nativeId: null }
    if (hang(req)) {
      req.emit('text', { delta: `Half done by ${req.model}.` })
      await new Promise<void>((r) => req.signal.aborted ? r() : req.signal.addEventListener('abort', () => r(), { once: true }))
      return { ...none, cancelled: true, error: 'Stopped.', nativeId: `native-${req.model}` }
    }
    if (resumeFails && req.resumeId) return { ...none, cancelled: false, error: 'No conversation found' }
    if (req.resumeId?.startsWith('native-')) return { ...none, ok: true, text: 'Carried on.', error: null, cancelled: false, nativeId: req.resumeId }
    return real(req)
  }
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

const until = async (f: () => boolean) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)) } throw new Error('timed out') }
const get = (id: string) => relay.db.getPlan(id)!
const notes = (id: string) => relay.db.listMessages(get(id).sessionId).filter((m) => m.meta?.moved).map((m) => m.content)
const begin = async (model: string, text = 'Fix the header') => {
  const chat = relay.createSession({ projectId: relay.db.addProject(dir).id, mode: 'auto', model }).id
  await relay.send(chat, text, { newThread: true })
  return relay.db.listPlans(chat)[0]!.id
}
const PAIRS = [['sonnet', 'claude', 'gpt-6.2-sol', 'codex', 'opus'], ['gpt-6.2-sol', 'codex', 'sonnet', 'claude', 'gpt-6.2-astra']] as [string, EngineId, string, EngineId, string][]

describe.each(PAIRS)('a thread working with %s', (model, engine, other, otherEngine, bigger) => {
  it('goes on with the other tool, which is told what was done', async () => {
    const id = await begin(model)
    hang = (r) => r.model === model
    const work = relay.approvePlan(id)
    await until(() => sent.some((s) => s.model === model))
    relay.setThreadModel(id, { model: other })
    await work
    expect(get(id)).toMatchObject({ status: 'done', rows: [{ status: 'done', attempts: 1, assignment: { engine: otherEngine, model: other } }] })
    expect(sent.at(-1)).toMatchObject({ engine: otherEngine, model: other })
    for (const part of ['Fix the header', `Half done by ${model}.`, 'the user chose another model']) expect(sent.at(-1)!.prompt).toContain(part)
    expect(notes(id)).toHaveLength(1)
    // What the first one used still counts.
    expect(get(id).rows[0]!.usage!.inputTokens).toBeGreaterThanOrEqual(10)
  })

  it('keeps its own conversation when only the model changes', async () => {
    const id = await begin(model)
    hang = (r) => r.model === model
    const work = relay.approvePlan(id)
    await until(() => sent.some((s) => s.model === model))
    relay.setThreadModel(id, { model: bigger })
    await work
    expect(sent.at(-1)).toMatchObject({ engine, model: bigger, resumeId: `native-${model}` })
    expect(get(id)).toMatchObject({ status: 'done', rows: [{ resultSummary: 'Carried on.', assignment: { model: bigger } }] })
  })

  it('starts from what is known when that conversation cannot be opened', async () => {
    const id = await begin(model)
    hang = (r) => r.model === model
    resumeFails = true
    const work = relay.approvePlan(id)
    await until(() => sent.some((s) => s.model === model))
    relay.setThreadModel(id, { model: bigger })
    await work
    expect(sent.at(-1)).toMatchObject({ model: bigger })
    expect(sent.at(-1)!.resumeId ?? null).toBeNull()
    expect(sent.at(-1)!.prompt).toContain(`Half done by ${model}.`)
    expect(get(id).status).toBe('done')
  })

  it('can change during a follow-up, there and back again', async () => {
    const id = await begin(model)
    await relay.approvePlan(id)
    sent = []
    hang = () => sent.length < 3
    const work = relay.steerThread(id, 'Make it blue')
    await until(() => sent.length === 1)
    relay.setThreadModel(id, { model: other })
    await until(() => sent.length === 2)
    relay.setThreadModel(id, { model })
    await work
    expect(sent.map((s) => s.model)).toEqual([model, other, model])
    for (const part of ['Make it blue', `Half done by ${model}.`, `Half done by ${other}.`]) expect(sent.at(-1)!.prompt).toContain(part)
    expect(get(id)).toMatchObject({ status: 'done', rows: [{ assignment: { model } }] })
    expect(notes(id)).toHaveLength(2)
  })
})

it('changes effort in the middle too, and does nothing for the same choice', async () => {
  const id = await begin('sonnet')
  hang = (r) => r.effort !== 'high'
  const work = relay.approvePlan(id)
  await until(() => sent.length > 0)
  const n = sent.length
  relay.setThreadModel(id, { model: 'sonnet' })
  await new Promise((r) => setTimeout(r, 100))
  expect(sent).toHaveLength(n)
  relay.setThreadModel(id, { effort: 'high' })
  await work
  expect(sent.at(-1)).toMatchObject({ model: 'sonnet', effort: 'high' })
  expect(get(id).status).toBe('done')
})

it('still stops for good when the user stops it', async () => {
  const id = await begin('sonnet')
  hang = () => true
  const work = relay.approvePlan(id)
  await until(() => sent.length > 0)
  const n = sent.length
  relay.setThreadModel(id, { model: 'gpt-6.2-sol' })
  relay.stop(get(id).sessionId, id)
  await work
  expect(sent).toHaveLength(n)
  expect(get(id).status).toBe('cancelled')
})

it('refuses a plan that is used up, and leaves the work running', async () => {
  const id = await begin('sonnet')
  hang = (r) => r.model === 'sonnet'
  const work = relay.approvePlan(id)
  await until(() => sent.length > 0)
  const codex = relay.engines.statusOf('codex'), was = codex.state
  codex.state = 'exhausted'
  expect(() => relay.setThreadModel(id, { model: 'gpt-6.2-sol' })).toThrow('Codex is not available right now.')
  expect(get(id).status).toBe('running')
  codex.state = was
  relay.setThreadModel(id, { model: 'gpt-6.2-sol' })
  await work
  expect(get(id).status).toBe('done')
})

it('keeps a model chosen between turns, while the project’s checks run', async () => {
  const id = await begin('sonnet')
  const cross = (relay as any).runCross.bind(relay)
  ;(relay as any).runCross = async (...a: unknown[]) => { relay.setThreadModel(id, { model: 'gpt-6.2-sol' }); return cross(...a) }
  await relay.approvePlan(id)
  expect(get(id)).toMatchObject({ status: 'done', rows: [{ assignment: { model: 'gpt-6.2-sol' } }] })
  expect((relay as any).picks.size).toBe(0)
})

it('changes a step of a longer plan, whether it is running or still to come', async () => {
  const id = await begin('sonnet')
  const p = get(id), row = p.rows[0]!
  relay.db.savePlan({ ...p, rows: [row, { ...row, id: 's2', title: 'Second', goal: 'Fix the footer', dependsOn: [row.id] }] })
  hang = (r) => r.model === 'sonnet'
  const work = relay.approvePlan(id)
  await until(() => sent.length > 0)
  relay.setThreadModel(id, { model: 'opus' }, 's2')
  relay.setThreadModel(id, { model: 'gpt-6.2-sol' }, row.id)
  await work
  expect(get(id).rows.map((r) => [r.status, r.assignment.model])).toEqual([['done', 'gpt-6.2-sol'], ['done', 'opus']])
  expect(sent.find((s) => s.prompt.includes('Fix the footer'))!.model).toBe('opus')
})

it('does not start a second one when Codex may still be writing', async () => {
  const id = await begin('gpt-6.2-sol')
  const inner = (relay as any).runTurnInner
  ;(relay as any).runTurnInner = async (req: any) => req.engine === 'codex' ? { ...await (hang = () => true, inner(req)), nativeId: null, retryBlocked: true } : inner(req)
  const work = relay.approvePlan(id)
  await until(() => sent.length > 0)
  const n = sent.length
  relay.setThreadModel(id, { model: 'sonnet' })
  await work
  expect(sent).toHaveLength(n)
  expect(get(id)).toMatchObject({ status: 'failed', rows: [{ assignment: { model: 'sonnet' } }] })
  expect(get(id).rows[0]!.resultSummary).toContain('did not confirm that it stopped')
})
