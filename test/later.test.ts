import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RelayDb } from '../src/core/db'
import { Relay } from '../src/core/relay'
import { closeTree, openTree } from '../src/core/trees'
import { planResult, spareOf } from '../src/shared/later'
import type { EngineStatus, LimitWindow, Plan } from '../src/shared/types'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
const MIN = 60_000, HOUR = 60 * MIN, now = Date.UTC(2026, 11, 29, 12)
const w = (label: string, usedPercent: number, inMs: number, over: Partial<LimitWindow> = {}): LimitWindow => ({ label, usedPercent, resetsAt: now + inMs, windowMins: label.startsWith('Weekly') ? 10080 : 300, exact: true, ...over })
const st = (windows: LimitWindow[], over: Partial<EngineStatus> = {}) => ({ engine: 'claude' as const, signedIn: true, state: 'available' as const, credits: null, windows, ...over })
const week = w('Weekly', 40, 72 * HOUR)

describe('what a plan has over', () => {
  it('is free to use only in the last hour, and not in the last five minutes', () => {
    expect(spareOf(st([w('5-hour', 40, 50 * MIN), week]), 25, now)).toMatchObject({ ready: true, left: 60 })
    expect(spareOf(st([w('5-hour', 40, 2 * HOUR), week]), 25, now)).toMatchObject({ ready: false, why: 'soon', from: now + HOUR })
    expect(spareOf(st([w('5-hour', 40, 3 * MIN), week]), 25, now).ready).toBe(false)
  })
  it('leaves what you asked to leave', () => {
    expect(spareOf(st([w('5-hour', 60, 50 * MIN), week]), 25, now).ready).toBe(true)
    expect(spareOf(st([w('5-hour', 60, 50 * MIN), week]), 50, now)).toMatchObject({ ready: false, why: 'low' })
  })
  it('never uses up the week for a five-hour limit', () => {
    expect(spareOf(st([w('5-hour', 10, 50 * MIN), w('Weekly', 80, 72 * HOUR)]), 25, now)).toMatchObject({ ready: false, why: 'weekly' })
    expect(spareOf(st([w('5-hour', 10, 50 * MIN), week]), 25, now, true)).toMatchObject({ ready: false, why: 'weekly' })
    expect(spareOf(st([w('5-hour', 10, 50 * MIN), week, w('Weekly Opus', 99, 72 * HOUR)]), 25, now).ready).toBe(true)
  })
  it('uses the end of the week too', () => {
    expect(spareOf(st([w('Weekly', 50, 6 * HOUR)]), 25, now)).toMatchObject({ ready: true, left: 50 })
    expect(spareOf(st([w('5-hour', 90, 3 * HOUR), w('Weekly', 50, 6 * HOUR)]), 25, now).ready).toBe(false)
    expect(spareOf(st([w('Weekly', 95, 6 * HOUR)]), 25, now).ready).toBe(false)
  })
  it('does nothing on a guess, a used-up plan, credits or a signed-out account', () => {
    expect(spareOf(st([w('5-hour', 40, 50 * MIN, { resetGuessed: true }), week]), 25, now)).toMatchObject({ ready: false, why: 'unknown' })
    expect(spareOf(st([week]), 25, now).ready).toBe(false)
    const good = [w('5-hour', 40, 50 * MIN), week]
    for (const over of [{ state: 'exhausted' as const }, { signedIn: false }, { credits: { label: '', detail: '', exact: true, using: true } }]) expect(spareOf(st(good, over), 25, now)).toMatchObject({ ready: false, why: 'out' })
  })
})

describe('jobs for later', () => {
  let dir = '', relay: Relay, projectId = '', shop = ''
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@localhost', ...args], { cwd: shop })
  const open = async () => { relay = new Relay(dir); await relay.init() }
  // What Codex has left comes from its stand-in, which says it resets in an hour.
  const windows = (engine: 'claude' | 'codex', used: number, mins: number) => {
    const at = Date.now() + mins * MIN, list = [w('5-hour', used, 0, { resetsAt: at }), w('Weekly', 5, 0, { resetsAt: Date.now() + 72 * HOUR })]
    if (engine === 'claude') for (const x of list) relay.engines.recordClaudeRateLimit({ status: 'allowed', resetsAt: x.resetsAt, limitType: x.label === 'Weekly' ? 'seven_day' : 'five_hour', utilization: x.usedPercent })
    else relay.engines.statusOf('codex').windows = list
  }
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); expect(ok()).toBe(true) }
  const job = (id: string) => relay.later.state().jobs.find((j) => j.id === id)!
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'thunder-later-')); shop = join(dir, 'shop')
    mkdirSync(shop)
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: shop })
    writeFileSync(join(shop, 'a.txt'), 'a\n'); writeFileSync(join(shop, '.gitignore'), 'node_modules/\n'); mkdirSync(join(shop, 'node_modules/kept'), { recursive: true })
    git('add', '.'); git('commit', '-qm', 'Start')
    const db = new RelayDb(join(dir, 'relay.db'))
    db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true })
    db.close()
    await open()
    projectId = relay.db.addProject(shop).id
    vi.spyOn(relay.engines, 'refreshCodex').mockImplementation(async () => relay.engines.statusOf('codex'))
    windows('codex', 90, 200)
  })
  afterEach(async () => { await relay.shutdown(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

  it('wait until a plan is about to reset, then run once, on that plan', async () => {
    windows('claude', 30, 200)
    const { id } = relay.later.save({ prompt: 'Say hello' })
    await relay.later.tick()
    expect(job(id).state).toBe('waiting')
    windows('claude', 30, 40)
    await relay.later.tick()
    await until(() => job(id).state === 'done')
    expect(relay.db.getSession(job(id).sessionId!)!.engine).toBe('claude')
    const n = relay.db.listMessages(job(id).sessionId!).length
    await relay.later.tick()
    expect(relay.db.listMessages(job(id).sessionId!)).toHaveLength(n)
  })
  it('run one at a time, and only on the plan a job asks for', async () => {
    windows('claude', 30, 40)
    const start = vi.spyOn(relay, 'startWork').mockImplementation(() => new Promise(() => {}))
    const codex = relay.catalog().find((m) => m.engine === 'codex')!.id
    relay.later.save({ prompt: 'For Codex', model: codex })
    const a = relay.later.save({ prompt: 'One' }), b = relay.later.save({ prompt: 'Two' })
    await relay.later.tick(); await relay.later.tick()
    expect(start).toHaveBeenCalledTimes(1)
    expect([job(a.id).state, job(b.id).state]).toEqual(['running', 'waiting'])
  })
  it('do nothing while switched off', async () => {
    windows('claude', 30, 40)
    const { id } = relay.later.save({ prompt: 'Say hello' })
    relay.later.set({ on: false })
    await relay.later.tick()
    expect(job(id).state).toBe('waiting')
  })
  it('read an old number again first, and stay put when little is left after all', async () => {
    windows('claude', 30, 40)
    relay.db.latestLimits = () => []
    const ask = vi.spyOn(relay, 'oneShot').mockImplementation(async () => { windows('claude', 90, 40); return { ok: true } as never })
    const { id } = relay.later.save({ prompt: 'Say hello' })
    await relay.later.tick()
    expect(ask).toHaveBeenCalledTimes(1)
    expect(job(id).state).toBe('waiting')
  })
  it('work in a copy of a project, without a second yes', async () => {
    relay.saveSettings({ autoApprove: false })
    windows('claude', 30, 40)
    const { id } = relay.later.save({ prompt: 'Fix the total', projectId })
    await relay.later.tick()
    await until(() => ['done', 'failed'].includes(job(id).state))
    const plan = relay.db.getPlan(job(id).planId!)!
    expect(plan.rows[0]!.assignment.engine).toBe('claude')
    expect(plan.status).toBe('done')
    expect(job(id)).toMatchObject({ state: 'done', says: planResult(plan) })
  })
  it('say so when Thunder closed in the middle', async () => {
    const s = relay.createSession({ projectId: null, title: 'Half' })
    relay.db.addMessage({ sessionId: s.id, role: 'user', content: 'Half', meta: null } as never)
    const { id } = relay.later.save({ prompt: 'Half' })
    relay.db.kvSet('later', [{ ...job(id), state: 'running', sessionId: s.id }])
    relay.later.settle()
    expect(job(id)).toMatchObject({ state: 'failed', says: 'Thunder closed before it was finished.' })
  })

  it('update packages in a copy that does not share the installed ones', async () => {
    const shared = (await openTree(shop, join(dir, 'threads'), 'one'))!, own = (await openTree(shop, join(dir, 'threads'), 'two', false))!
    expect(lstatSync(join(shared.path, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(own.path, 'node_modules'))).toBe(false)
    await closeTree(shared); await closeTree(own)
    expect(existsSync(join(shop, 'node_modules/kept'))).toBe(true)
  })
  it('prepare a change on a schedule, and wait for the last one to be merged', async () => {
    expect(() => relay.saveSchedule({ prompt: 'Update', upkeep: 'packages', projectId: null })).toThrow('Choose a project')
    const t = relay.saveSchedule({ title: 'Package updates', prompt: 'Update the packages', upkeep: 'packages', projectId })
    await relay.runSchedule(t.id)
    const done = relay.schedules()[0]!, plan = relay.db.getPlan(done.planId!)!
    expect(done).toMatchObject({ lastOutcome: 'done', result: planResult(plan) })
    expect(plan.upkeep).toBe('packages')
    expect(plan.request).toContain('last seven days')
    relay.db.savePlan({ ...plan, tree: plan.tree ?? { root: shop, sub: '', path: shop, base: 'x' }, mergedAt: null, diff: { files: [{ path: 'package.json', added: 1, removed: 1, status: 'M' }], added: 1, removed: 1 } } as Plan)
    await expect(relay.runSchedule(t.id)).rejects.toThrow('still waiting for you')
    expect(relay.schedules()[0]).toMatchObject({ lastOutcome: 'skipped', planId: plan.id })
  })
  it('need a Git project for a change', async () => {
    const plain = join(dir, 'plain'); mkdirSync(plain)
    const t = relay.saveSchedule({ prompt: 'Update', upkeep: 'changes', projectId: relay.db.addProject(plain).id })
    await expect(relay.runSchedule(t.id)).rejects.toThrow('needs a Git project')
    expect(relay.schedules()[0]!.enabled).toBe(false)
  })
})
