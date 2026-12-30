import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { takeClaim } from '../src/core/goals'
import { threadState } from '../src/shared/threadState'
import type { Relay as RelayType } from '../src/core/relay'
import type { Session } from '../src/shared/types'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 })
let dir: string
let work: string
let relay: RelayType

const open = async () => {
  vi.resetModules()
  const { Relay } = await import('../src/core/relay')
  relay = new Relay(dir)
  await relay.init()
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'relay-go-'))
  work = realpathSync(mkdtempSync(join(tmpdir(), 'relay-work-')))
  const { RelayDb } = await import('../src/core/db')
  const db = new RelayDb(join(dir, 'relay.db'))
  db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), autoApproveDelaySec: 0, onboarded: true })
  db.close()
  await open()
})
afterEach(async () => {
  await relay.shutdown()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})
const until = async (pred: () => unknown, ms = 20000) => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timeout waiting')
    await new Promise((r) => setTimeout(r, 20))
  }
}
const chat = (model = 'haiku', permMode: Session['permMode'] = 'full') => {
  const s = relay.createSession({ projectId: null, mode: 'off', model, effort: 'low' })
  relay.updateSession(s.id, { permMode })
  relay.db.kvSet(`cwd:session:${s.id}`, work)
  return relay.db.getSession(s.id)!
}
const said = (id: string) => relay.db.listMessages(id)
const users = (id: string) => said(id).filter((m) => m.role === 'user')
const hour = () => Date.now() + 3600_000
const useUp = (claude = hour(), codex = hour()) => { relay.engines.markExhausted('claude', claude); relay.engines.markExhausted('codex', codex) }
// Moves both plans past their reset, then lets the clock tick.
const reset = () => { useUp(Date.now() - 1000, Date.now() - 1000); relay.engines.expireLimits(); relay.checkWaits(Date.now() + 2 * 3600_000) }

describe('carrying on after a limit resets', () => {
  for (const model of ['haiku', 'gpt-6-luna']) it(`holds a message and sends it once, for ${model}`, async () => {
    const s = chat(model)
    useUp(hour(), hour() + 5000)
    await relay.send(s.id, 'hello there')
    const w = relay.waits()[s.id]!
    expect(w.engines).toHaveLength(2)
    expect(w.until).toBe(relay.engines.statusOf('claude').resetsAt)
    expect(w.about).toBe(false)
    relay.checkWaits()
    expect(relay.waits()[s.id]).toBeTruthy()
    reset()
    await until(() => said(s.id).some((m) => m.role === 'assistant' && m.content && !m.meta?.streaming))
    expect(users(s.id)).toHaveLength(1)
    expect(relay.waits()).toEqual({})
  })
  it('holds work the limit stopped partway', async () => {
    relay.saveSettings({ failover: false })
    const s = chat()
    await relay.send(s.id, 'LIMIT please')
    expect(relay.waits()[s.id]).toMatchObject({ kind: 'send', text: 'LIMIT please', engines: ['claude'], partway: true })
    expect(users(s.id)).toHaveLength(1)
  })
  it('stays held while the plan is still used up, and never switches without failover', async () => {
    relay.saveSettings({ failover: false })
    const s = chat()
    relay.engines.markExhausted('claude', hour())
    await relay.send(s.id, 'one')
    relay.checkWaits(Date.now() + 2 * 3600_000)
    expect(relay.waits()[s.id]?.engines).toEqual(['claude'])
    expect(said(s.id).some((m) => m.role === 'assistant')).toBe(false)
  })
  it('lines up later messages, and cancelling sends nothing', async () => {
    const s = chat()
    useUp()
    await relay.send(s.id, 'one')
    await relay.send(s.id, 'two')
    expect(relay.queue(s.id).map((q) => q.text)).toEqual(['two'])
    relay.cancelWait(s.id)
    reset()
    await new Promise((r) => setTimeout(r, 300))
    expect(said(s.id).some((m) => m.role === 'assistant')).toBe(false)
  })
  it('never sends by itself on a guessed reset when that could cost credits', async () => {
    relay.saveSettings({ failover: false })
    const s = chat(), at = Date.now()
    relay.engines.recordClaudeOverage({ status: 'rejected', reason: null, using: false })
    relay.engines.markExhausted('claude', null)
    await relay.send(s.id, 'one')
    expect(relay.waits()[s.id]?.about).toBe(true)
    relay.engines.recordClaudeOverage({ status: 'allowed', reason: null, using: false })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(at + 3600_000)
    relay.engines.expireLimits()
    relay.checkWaits()
    clock.mockRestore()
    await new Promise((r) => setTimeout(r, 200))
    expect(relay.waits()[s.id]?.ask).toBe(true)
    expect(said(s.id).some((m) => m.role === 'assistant')).toBe(false)
    await relay.goNow(s.id)
    await until(() => said(s.id).some((m) => m.role === 'assistant' && m.content && !m.meta?.streaming))
    expect(relay.waits()).toEqual({})
  })
  it('asks about credits first, and a no holds the work', async () => {
    relay.saveSettings({ failover: false })
    const s = chat()
    relay.on('approval', (r) => setTimeout(() => relay.answerQuestions(r.id, [['Wait']])))
    relay.engines.markExhausted('claude', hour())
    relay.engines.recordClaudeOverage({ status: 'allowed', reason: null, using: false })
    await relay.send(s.id, 'one')
    expect(relay.waits()[s.id]).toMatchObject({ text: 'one', about: false, partway: false })
  })
  it('stops asking about credits once the plan resets', async () => {
    relay.saveSettings({ failover: false })
    const s = chat()
    relay.engines.markExhausted('claude', hour())
    relay.engines.recordClaudeOverage({ status: 'allowed', reason: null, using: false })
    const sent = relay.send(s.id, 'one')
    await until(() => relay.pendingApprovals().length)
    relay.engines.markExhausted('claude', Date.now() - 1000)
    relay.engines.expireLimits()
    ;(relay as any).dropCreditAsks()
    await sent
    expect(relay.pendingApprovals()).toHaveLength(0)
    expect(relay.db.kvGet('credits:agreed')).toBeFalsy()
    expect(said(s.id).findLast((m) => m.role === 'assistant')!.content).toContain('echo')
  })
  it('a finish line waits, even after a yes to credits', async () => {
    relay.saveSettings({ failover: false })
    const s = chat(), asks: unknown[] = []
    relay.on('approval', (r) => { asks.push(r); setTimeout(() => relay.answerQuestions(r.id, [[r.questions![0]!.options[0]!.label]])) })
    relay.engines.markExhausted('claude', hour())
    relay.engines.recordClaudeOverage({ status: 'allowed', reason: null, using: false })
    await relay.send(s.id, 'one')
    expect(asks).toHaveLength(1)
    await relay.send(s.id, 'two', { goal: { text: 'All done', cap: 25 } })
    expect(relay.waits()[s.id]).toMatchObject({ text: 'two' })
    expect(asks).toHaveLength(1)
  })
  it('can be turned off', async () => {
    relay.saveSettings({ waitForReset: false })
    const s = chat()
    useUp()
    await relay.send(s.id, 'one')
    expect(relay.waits()).toEqual({})
    expect(said(s.id).at(-1)?.role).toBe('system')
  })
  it('survives a restart', async () => {
    const s = chat()
    useUp()
    await relay.send(s.id, 'one')
    await relay.shutdown()
    await open()
    expect(relay.waits()[s.id]?.text).toBe('one')
    relay.checkWaits(Date.now() + 2 * 3600_000)
    await until(() => said(s.id).some((m) => m.role === 'assistant' && m.content && !m.meta?.streaming))
    expect(users(s.id)).toHaveLength(1)
  })
  it('holds a project thread', async () => {
    execFileSync('git', ['init', '-q', work])
    const p = relay.db.addProject(work)
    const s = relay.createSession({ projectId: p.id, mode: 'off', model: 'haiku', effort: 'low' })
    relay.updateSession(s.id, { permMode: 'full' })
    useUp()
    await relay.send(s.id, 'say hello', { newThread: true })
    await until(() => Object.keys(relay.waits()).length)
    await relay.send(s.id, 'say goodbye', { newThread: true })
    expect(Object.values(relay.waits()).map((w) => w.text)).toEqual(['say hello', 'say goodbye'])
    reset()
    await until(() => relay.db.listPlans(s.id)[0]?.status === 'done')
    await until(() => { relay.checkWaits(Date.now() + 2 * 3600_000); return relay.db.listPlans(s.id).length === 2 })
    expect(relay.waits()).toEqual({})
  })
  it('holds a thread the limit stopped', async () => {
    relay.saveSettings({ failover: false })
    execFileSync('git', ['init', '-q', work])
    const p = relay.db.addProject(work)
    const s = relay.createSession({ projectId: p.id, mode: 'off', model: 'haiku', effort: 'low' })
    relay.updateSession(s.id, { permMode: 'full' })
    await relay.send(s.id, 'LIMIT here', { newThread: true })
    const plan = relay.db.listPlans(s.id)[0]!
    await until(() => relay.waits()[plan.id])
    expect(relay.waits()[plan.id]).toMatchObject({ kind: 'plan', engines: ['claude'] })
    expect(threadState(relay.db.getPlan(plan.id)!)).toBe('lined')
    relay.stop(s.id, plan.id)
    expect(relay.waits()).toEqual({})
    expect(relay.db.getPlan(plan.id)!.waitUntil).toBeUndefined()
  })
})

describe('working until it is done', () => {
  const twice = 'n=$(cat n 2>/dev/null || echo 0); echo $((n+1)) > n; [ $n -ge 1 ]'
  for (const model of ['haiku', 'gpt-6-luna']) it(`runs again until the check passes, for ${model}`, async () => {
    const s = chat(model)
    await relay.send(s.id, 'fix it', { goal: { text: 'all tests pass', check: twice, cap: 50 } })
    await until(() => relay.goals()[s.id]?.state === 'done')
    expect(relay.goals()[s.id]!.rounds).toBe(2)
    expect(users(s.id)).toHaveLength(1)
    expect(said(s.id).filter((m) => m.role === 'assistant')).toHaveLength(2)
    expect(said(s.id).some((m) => m.content.includes('<goal>'))).toBe(false)
    expect(relay.goals()[s.id]!.used).toBeGreaterThan(0)
  })
  it('checks a claim with a second look', async () => {
    const s = chat()
    await relay.send(s.id, 'fix it', { goal: { text: 'CLAIM_DONE', cap: 50 } })
    await until(() => relay.goals()[s.id]?.state === 'done')
    const d = chat()
    await relay.send(d.id, 'fix it', { goal: { text: 'CLAIM_DONE DOUBT', cap: 50 } })
    await until(() => relay.goals()[d.id]?.state === 'paused')
    expect(relay.goals()[d.id]!.why).toContain('same way')
  })
  it('tells the model once when the finish line is over', async () => {
    const s = chat()
    await relay.send(s.id, 'fix it', { goal: { text: 'CLAIM_DONE', cap: 50 } })
    await until(() => relay.goals()[s.id]?.state === 'done')
    await relay.send(s.id, 'one CHECK_CONTEXT')
    expect(said(s.id).at(-1)!.content).toContain('no longer applies')
    await relay.send(s.id, 'two CHECK_CONTEXT')
    expect(said(s.id).at(-1)!.content).not.toContain('no longer applies')
  })
  it('stops when it needs the person', async () => {
    const s = chat()
    await relay.send(s.id, 'fix it', { goal: { text: 'CLAIM_STUCK', cap: 50 } })
    await until(() => relay.goals()[s.id]?.state === 'paused')
    expect(relay.goals()[s.id]!.why).toContain('staging password')
  })
  it('stops at the spending cap, and goes on once it is raised', async () => {
    const s = chat()
    await relay.send(s.id, 'fix it', { goal: { text: 'tests pass', check: 'test -f never', cap: 0.0001 } })
    await until(() => relay.goals()[s.id]?.state === 'paused')
    expect(relay.goals()[s.id]).toMatchObject({ capped: true })
    expect(said(s.id).filter((m) => m.role === 'assistant')).toHaveLength(1)
    await expect(relay.changeGoal(s.id, 'resume')).rejects.toThrow('cap')
    writeFileSync(join(work, 'never'), '')
    await relay.changeGoal(s.id, 'resume', 25)
    await until(() => relay.goals()[s.id]?.state === 'done')
  })
  it('stops with Stop', async () => {
    const s = chat()
    const run = relay.send(s.id, 'SLOW_3000 fix', { goal: { text: 'tests pass', check: 'false', cap: 50 } })
    await until(() => said(s.id).some((m) => m.meta?.streaming))
    relay.stop(s.id)
    await run
    await new Promise((r) => setTimeout(r, 200))
    expect(relay.goals()[s.id]?.state).toBe('paused')
    expect(said(s.id).filter((m) => m.role === 'assistant')).toHaveLength(1)
  })
  it('refuses chats that only read', () => {
    expect(() => relay.setGoal(chat('haiku', 'plan').id, { text: 'x', cap: 10 })).toThrow('only reads')
  })
  it('works in a project thread', async () => {
    execFileSync('git', ['init', '-q', work])
    const p = relay.db.addProject(work)
    const s = relay.createSession({ projectId: p.id, mode: 'off', model: 'haiku', effort: 'low' })
    relay.updateSession(s.id, { permMode: 'full' })
    await relay.send(s.id, 'fix it', { newThread: true, goal: { text: 'tests pass', check: twice, cap: 50 } })
    const plan = relay.db.listPlans(s.id)[0]!
    await until(() => relay.goals()[plan.id]?.state === 'done')
    expect(relay.goals()[plan.id]!.rounds).toBe(2)
    expect(JSON.stringify(relay.db.getPlan(plan.id))).not.toContain('<goal>')
  })
  it('reads the claim off the end only', () => {
    expect(takeClaim('Fixed.\n\n<goal>done: 12 pass</goal>')).toEqual({ text: 'Fixed.', claim: { state: 'done', why: '12 pass' } })
    expect(takeClaim('Write <goal>done: x</goal> last.').claim).toBeNull()
  })
})

describe('rewinding', () => {
  const read = (f: string) => readFileSync(join(work, f), 'utf8')
  for (const model of ['haiku', 'gpt-6-luna']) for (const git of [true, false]) it(`puts files and chat back and undoes it, for ${model}${git ? '' : ' without Git'}`, async () => {
    if (git) execFileSync('git', ['init', '-q', work])
    writeFileSync(join(work, 'a.txt'), 'one\r\n')
    writeFileSync(join(work, 'gone.txt'), 'keep')
    writeFileSync(join(work, '.env'), 'SECRET=1')
    const s = chat(model)
    await relay.send(s.id, 'first')
    const native = relay.db.getSession(s.id)!.nativeSessionId
    await relay.send(s.id, 'second')
    writeFileSync(join(work, 'a.txt'), 'two\n')
    mkdirSync(join(work, 'sub'))
    writeFileSync(join(work, 'sub/new.txt'), 'new')
    rmSync(join(work, 'gone.txt'))
    writeFileSync(join(work, '.env'), 'SECRET=2')
    const m = users(s.id)[1]!
    const p = await relay.rewindPreview(s.id, m.id)
    expect(p.files.map((f) => [f.path, f.change])).toEqual([['a.txt', 'changed'], ['gone.txt', 'back'], ['sub/new.txt', 'removed']])
    expect(p.messages).toBe(2)
    const res = await relay.rewind(s.id, m.id, { files: p.files.map((f) => f.path), chat: true, now: p.now })
    expect(res).toMatchObject({ failed: [], text: 'second' })
    expect([read('a.txt'), read('gone.txt'), read('.env'), existsSync(join(work, 'sub'))]).toEqual(['one\r\n', 'keep', 'SECRET=2', false])
    expect(users(s.id)).toHaveLength(1)
    if (git) expect(execFileSync('git', ['-C', work, 'count-objects'], { encoding: 'utf8' })).toMatch(/^0 /)
    expect(relay.rewound(s.id)).toMatchObject({ files: 3, chat: true })
    await relay.undoRewind(s.id)
    expect([read('a.txt'), existsSync(join(work, 'gone.txt')), read('sub/new.txt')]).toEqual(['two\n', false, 'new'])
    expect(users(s.id)).toHaveLength(2)
    expect(relay.db.getSession(s.id)!.nativeSessionId).toBeTruthy()
    expect(native).toBeTruthy()
    expect(relay.rewound(s.id)).toBeNull()
  })
  it('puts back only the chosen files, and refuses when they changed since', async () => {
    writeFileSync(join(work, 'a.txt'), '1'); writeFileSync(join(work, 'b.txt'), '1')
    const s = chat()
    await relay.send(s.id, 'first')
    writeFileSync(join(work, 'a.txt'), '2'); writeFileSync(join(work, 'b.txt'), '2')
    const m = users(s.id)[0]!
    const p = await relay.rewindPreview(s.id, m.id)
    writeFileSync(join(work, 'b.txt'), '3')
    await expect(relay.rewind(s.id, m.id, { files: ['a.txt'], chat: false, now: p.now })).rejects.toThrow('changed while')
    expect(read('a.txt')).toBe('2')
    const again = await relay.rewindPreview(s.id, m.id)
    await relay.rewind(s.id, m.id, { files: ['a.txt'], chat: false, now: again.now })
    expect([read('a.txt'), read('b.txt')]).toEqual(['1', '3'])
    expect(users(s.id)).toHaveLength(1)
    writeFileSync(join(work, 'a.txt'), 'mine')
    await expect(relay.undoRewind(s.id)).rejects.toThrow('lose that work')
    expect(read('a.txt')).toBe('mine')
  })
  it('keeps the old messages as an earlier version once the chat moves on', async () => {
    const s = chat()
    await relay.send(s.id, 'first')
    await relay.send(s.id, 'second')
    const m = users(s.id)[1]!
    await relay.rewind(s.id, m.id, { files: null, chat: true, now: null })
    await relay.send(s.id, 'better CHECK_CONTEXT')
    expect(relay.rewound(s.id)).toBeNull()
    const last = users(s.id).at(-1)!
    expect(last.meta?.version).toMatchObject({ n: 1, count: 2 })
    expect(said(s.id).at(-1)!.content).toContain('went back to this point')
    await relay.showVersion(s.id, last.id, 0)
    expect(users(s.id).map((u) => u.content)).toEqual(['first', 'second'])
  })
  it('says why files cannot be put back', async () => {
    const s = chat()
    relay.db.kvDelete(`cwd:session:${s.id}`)
    await relay.send(s.id, 'first')
    const p = await relay.rewindPreview(s.id, users(s.id)[0]!.id)
    expect(p.reason).toContain('home folder')
    expect(p.files).toEqual([])
  })
})

describe('picking another model while waiting', () => {
  it('goes at once, only when asked', async () => {
    relay.saveSettings({ failover: false })
    const s = chat()
    relay.engines.markExhausted('claude', hour())
    await relay.send(s.id, 'one')
    await expect(relay.goNow(s.id)).rejects.toThrow('not reset')
    relay.updateSession(s.id, { model: 'gpt-6-luna' })
    expect(relay.waits()[s.id]).toBeTruthy()
    await relay.goNow(s.id)
    expect(said(s.id).at(-1)!.content).toContain('codex[')
    expect(users(s.id)).toHaveLength(1)
    expect(relay.waits()).toEqual({})
  })
})
