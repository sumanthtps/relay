import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { findBetter, groupOf, type Outcome } from '../src/shared/learn'
import { CLAUDE_CATALOG, FALLBACK_CODEX_CATALOG } from '../src/core/catalog'
import { routeSubtask, type RouteContext } from '../src/core/router'
import { RelayDb } from '../src/core/db'
import { Relay } from '../src/core/relay'
import type { PlanSubtask } from '../src/shared/types'

const runs = (model: string, tries: number, fails: number, usd: number, group = 'edits'): Outcome[] => Array.from({ length: tries }, (_, i) => ({ group, model, ok: i >= fails, usd }))
const never = () => false
const step = (over: Partial<PlanSubtask> = {}): PlanSubtask => ({ id: 's1', title: '', kind: 'edit_small', goal: '', inputs: [], dependsOn: [], toolsNeeded: [], difficulty: 2, acceptance: '', suggestedTier: 'mid', ...over })

describe('comparing models', () => {
  const find = (list: Outcome[], refused = never as (m: string, n: number) => boolean) => findBetter(list, 'edits', 'sonnet', ['sonnet', 'haiku', 'gpt-6.2-sol'], refused)
  it('suggests a model that finishes as much for clearly less', () => {
    expect(find([...runs('sonnet', 12, 1, 0.1), ...runs('gpt-6.2-sol', 10, 0, 0.05)])).toMatchObject({ model: 'gpt-6.2-sol', over: 'sonnet', tries: 10, finished: 10, overFinished: 11, less: 55 })
  })
  it('says nothing with too few results, a small saving or more failures', () => {
    expect(find([...runs('sonnet', 12, 0, 0.1), ...runs('gpt-6.2-sol', 9, 0, 0.01)])).toBeNull()
    expect(find([...runs('sonnet', 9, 0, 0.1), ...runs('gpt-6.2-sol', 12, 0, 0.01)])).toBeNull()
    expect(find([...runs('sonnet', 12, 0, 0.1), ...runs('gpt-6.2-sol', 12, 0, 0.09)])).toBeNull()
    expect(find([...runs('sonnet', 12, 0, 0.1), ...runs('haiku', 12, 3, 0.01)])).toBeNull()
  })
  it('counts what the failed tries cost, and drops what you refused', () => {
    // Both finish half. Sol's tries cost less, so its finished ones do too.
    expect(find([...runs('sonnet', 10, 5, 0.1), ...runs('gpt-6.2-sol', 10, 5, 0.05)])).toMatchObject({ less: 50 })
    expect(find([...runs('sonnet', 10, 0, 0.1), ...runs('haiku', 10, 0, 0.01)], (m, n) => m === 'haiku' && n < 30)).toBeNull()
  })
  it('keeps hard steps apart and leaves connector work out', () => {
    expect([groupOf('edit_small', 2), groupOf('edit_multi', 4), groupOf('connector_read', 1)]).toEqual(['edits', 'edits-hard', null])
  })
})

describe('using what you agreed to', () => {
  const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({ catalog: [...CLAUDE_CATALOG, ...FALLBACK_CODEX_CATALOG], engines: [{ engine: 'claude', state: 'available', usedPercent: 10 }, { engine: 'codex', state: 'available', usedPercent: 10 }], rules: [], preferEngine: 'claude', learned: () => 'gpt-6-luna', ...over })
  it('goes to that model', () => expect(routeSubtask(step(), ctx())).toMatchObject({ model: 'gpt-6-luna', engine: 'codex', reason: 'learned on this Mac' }))
  it('gives way to your rule, a plan that runs low, and a second tool for reviews', () => {
    expect(routeSubtask(step(), ctx({ rules: [{ id: 'r', match: { kind: 'edit_small' }, engine: 'claude', modelId: 'opus', tier: 'heavy', priority: 1 }] })).model).toBe('opus')
    expect(routeSubtask(step(), ctx({ engines: [{ engine: 'claude', state: 'available', usedPercent: 10 }, { engine: 'codex', state: 'near_limit', usedPercent: 90 }] })).model).toBe('sonnet')
    expect(routeSubtask(step({ kind: 'review' }), ctx({ writerEngine: 'codex' })).engine).toBe('claude')
  })
  it('never picks a model on this Mac', () => expect(routeSubtask(step(), ctx({ learned: () => 'ollama:qwen3.5:9b' })).model).toBe('sonnet'))
})

describe('in Thunder', () => {
  let dir: string, relay: Relay
  vi.setConfig({ testTimeout: 30_000 })
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'relay-learn-'))
    const db = new RelayDb(join(dir, 'relay.db'))
    db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), autoApproveDelaySec: 0, onboarded: true })
    db.close()
    relay = new Relay(dir)
    await relay.init()
  })
  afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  const seed = () => {
    for (const [model, usd] of [['sonnet', 0.1], ['gpt-6.2-sol', 0.04]] as const) for (let i = 0; i < 12; i++) relay.db.addOutcome(`p${i}/s1`, { group: 'edits', model, ok: true, usd })
  }
  const edits = () => relay.jobModels().find((j) => j.id === 'edits')!.model

  it('counts how real steps ended', async () => {
    relay.db.saveRule({ id: 'failstep', match: { kind: 'edit_small' }, engine: 'claude', modelId: 'sonnet', tier: 'mid', priority: 1 })
    const s = relay.createSession({ projectId: null, mode: 'on', model: 'opus' })
    await relay.send(s.id, 'FAILSTEP fix REL-1 and post')
    await vi.waitFor(() => expect(['done', 'failed']).toContain(relay.db.listPlans(s.id)[0]?.status), { timeout: 15000 })
    const list = relay.db.outcomes(0).filter((o) => o.group.startsWith('edits'))
    expect(list.map((o) => [o.model, o.ok])).toEqual([['opus', true], ['sonnet', false]])
    const plan = relay.db.listPlans(s.id)[0], row = plan.rows.find((r) => r.kind === 'edit_small')!
    relay.db.sentBack(`${plan.id}/${row.id}`)
    expect(relay.db.outcomes(0).filter((o) => o.group.startsWith('edits')).every((o) => !o.ok)).toBe(true)
  })
  it('changes nothing until you agree, and can be undone', () => {
    expect(relay.learned()).toMatchObject({ on: true, count: 0, ask: null })
    seed()
    expect(relay.learned().ask).toMatchObject({ group: 'edits', model: 'gpt-6.2-sol', over: 'sonnet' })
    expect(edits()).toBe('sonnet')
    expect(relay.answerLearned('edits', 'gpt-6.2-sol', true)).toMatchObject({ ask: null, choices: [{ group: 'edits', model: 'gpt-6.2-sol' }] })
    expect(edits()).toBe('gpt-6.2-sol')
    expect(relay.answerLearned('edits', 'gpt-6.2-sol', false)).toMatchObject({ ask: null, choices: [] })
    expect(edits()).toBe('sonnet')
  })
  it('stays quiet after a no, when it is off, and about a job you set yourself', () => {
    seed()
    expect(relay.answerLearned('edits', 'gpt-6.2-sol', false).ask).toBeNull()
    relay.forgetLearned()
    seed()
    relay.setJobModel('edits', 'sonnet')
    expect(relay.learned().ask).toBeNull()
    relay.setJobModel('edits', null)
    relay.saveSettings({ learnModels: false })
    expect(relay.learned().ask).toBeNull()
    relay.saveSettings({ learnModels: true })
    expect(relay.learned().ask).not.toBeNull()
    expect(relay.forgetLearned()).toMatchObject({ count: 0, choices: [], ask: null })
  })
  it('refuses an answer to a suggestion it never made', () => expect(() => relay.answerLearned('edits', 'ollama:qwen3.5:9b', true)).toThrow(/has changed/))
})
