import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Relay } from '../src/core/relay'
import { crossAsk, isBig, readCross } from '../src/shared/crossCheck'
import type { EngineId } from '../src/shared/types'

vi.setConfig({ testTimeout: 20_000 })

let dir: string, work: string, relay: Relay, chat: string, project: string
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work })
const get = (id: string) => relay.db.getPlan(id)!
const until = async (f: () => boolean) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)) } throw new Error('timed out') }
const lines = (n: number, word = 'x') => Array.from({ length: n }, (_, i) => `${word}${i}`).join('_')
const sent = () => relay.db.listMessages(chat).filter((m) => m.meta?.kind === 'checks').map((m) => m.content)
const lead = (model: string) => { chat = relay.createSession({ projectId: project, mode: 'auto', model }).id }
const thread = async (text: string) => {
  const before = new Set(relay.db.listPlans(chat).map((p) => p.id))
  await relay.send(chat, text, { newThread: true })
  const id = relay.db.listPlans(chat).find((p) => !before.has(p.id))!.id
  await relay.approvePlan(id)
  return id
}
const inCopy = (id: string, name: string) => readFileSync(join(get(id).tree!.path, name), 'utf8')

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cross-check-'))
  work = join(dir, 'work')
  mkdirSync(work)
  git('init', '-q')
  writeFileSync(join(work, 'a.txt'), 'one\n')
  git('add', '-A'); git('commit', '-qm', 'first')
  relay = new Relay(join(dir, 'data'))
  relay.saveSettings({ autoApprove: false, balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  await relay.init()
  project = relay.db.addProject(work).id
  lead('sonnet')
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

describe('what counts as a bigger change', () => {
  const f = (path: string, added: number) => ({ path, added, removed: 0 })
  it('is many lines or several files, without lock files', () => {
    expect([isBig([f('a.ts', 59)]), isBig([f('a.ts', 60)]), isBig([f('package-lock.json', 900), f('a.ts', 2)]), isBig(['a', 'b', 'c', 'd'].map((x) => f(x, 1)))]).toEqual([false, true, false, true])
  })
  it('names a file too long to show instead of cutting it', () => {
    const ask = crossAsk('Do it', '', [{ path: 'big.ts', added: 1, removed: 0, status: 'M', diff: 'z'.repeat(130_000) }, { path: 'a.ts', added: 1, removed: 0, status: 'M', diff: '+ok' }], [])
    expect(ask).toContain('File: a.ts\n+ok')
    expect(ask).toMatch(/Too long to show[^]*big\.ts$/)
    expect(ask.length).toBeLessThan(3000)
  })
  it('tells an unreadable answer from no problems', () => {
    expect([readCross(null, []), readCross({ problems: [] }, []), readCross({ problems: [{ file: 'no.ts', line: 1, what: 'x' }] }, [{ path: 'a.ts' }])]).toEqual([null, [], []])
  })
})

describe.each([['claude', 'sonnet', 'codex', 'EDIT_FILE'], ['codex', 'gpt-6.2-sol', 'claude', 'CODEX_FILE']] as [EngineId, string, EngineId, string][])('when %s made the change', (engine, model, other, write) => {
  beforeEach(() => lead(model))

  it('has the other one read a big change, and leaves a small one alone', async () => {
    const id = await thread(`${write} new.txt=${lines(80)}`)
    expect(get(id)).toMatchObject({ status: 'done', cross: { state: 'passed', engine: other, problems: [], rounds: 0 } })
    expect(get(id).rows[0]!.assignment.engine).toBe(engine)
    expect(get(await thread(`${write} small.txt=BUG`)).cross).toBeUndefined()
    expect(sent()).toEqual([])
  })

  it('sends a problem back once, then reads the fix', async () => {
    const id = await thread(`${write} new.txt=BUG_${lines(80)}`)
    await until(() => get(id).status === 'done' && get(id).cross?.state === 'passed')
    expect(inCopy(id, 'new.txt')).toBe('fine\n')
    expect(get(id).rows[0]!.assignment.engine).toBe(engine)
    expect(sent()).toEqual([`${other === 'codex' ? 'Codex' : 'Claude'} found a problem. Sent back to check.`])
  })

  it('does not go round again when the author leaves the code as it is', async () => {
    const id = await thread(`${write} new.txt=BUG_STUBBORN_${lines(80)}`)
    await until(() => get(id).status === 'done' && get(id).cross?.rounds === 1)
    await new Promise((r) => setTimeout(r, 300))
    expect(get(id)).toMatchObject({ status: 'done', cross: { state: 'failed', rounds: 1, problems: [{ file: 'new.txt', line: 1, what: 'This is wrong.' }] } })
    expect(sent()).toHaveLength(1)
  })

  it('leaves the thread done when the other plan is low or runs out', async () => {
    const now = relay.engines.statusOf(other).state
    relay.engines.statusOf(other).state = 'near_limit'
    expect(get(await thread(`${write} new.txt=BUG_${lines(80)}`))).toMatchObject({ status: 'done' })
    expect(relay.db.listPlans(chat)[0]!.cross).toBeUndefined()
    relay.engines.statusOf(other).state = now
    // Only the reader sees this word, in the line that was taken out.
    writeFileSync(join(work, 'a.txt'), 'LIMIT\n'); git('commit', '-qam', 'limit')
    expect(get(await thread(`${write} a.txt=BUG_${lines(80)}`))).toMatchObject({ status: 'done', cross: { state: 'skipped', problems: [] } })
    expect(relay.engines.statusOf(other).state).toBe('exhausted')
    expect(sent()).toEqual([])
  })
})

it('does nothing when it is turned off', async () => {
  relay.saveSettings({ crossCheck: false })
  const id = await thread(`EDIT_FILE new.txt=BUG_${lines(80)}`)
  expect(get(id)).toMatchObject({ status: 'done' })
  expect(get(id).cross).toBeUndefined()
})

it('reads again only after another big change', async () => {
  const id = await thread(`EDIT_FILE new.txt=${lines(80)}`)
  await relay.steerThread(id, 'EDIT_FILE tiny.txt=BUG')
  expect(get(id)).toMatchObject({ status: 'done', cross: { state: 'old' } })
  await relay.steerThread(id, 'Is that right?')
  expect(get(id).cross!.state).toBe('old')
  await relay.steerThread(id, `EDIT_FILE more.txt=STUBBORN_${lines(70)}`)
  await until(() => get(id).status === 'done' && get(id).cross?.state === 'failed' && get(id).cross!.rounds === 1)
})

it('waits for the project’s own checks to pass first', async () => {
  relay.setChecks(project, true, [{ kind: 'test', command: 'test -f never.txt' }])
  writeFileSync(join(work, 'never.txt'), ''); git('add', '-A'); git('commit', '-qm', 'passes before')
  const id = await thread(`EDIT_FILE new.txt=${lines(80)}`)
  expect(get(id)).toMatchObject({ checks: { state: 'passed' }, cross: { state: 'passed' } })
  rmSync(join(get(id).tree!.path, 'never.txt'))
  await relay.steerThread(id, `EDIT_FILE more.txt=BUG_${lines(80)}`)
  await until(() => get(id).status === 'done' && get(id).checks?.rounds === 2)
  expect(get(id).cross!.state).toBe('old')
})

it('a restart during the reading keeps the finished work', async () => {
  const id = await thread(`EDIT_FILE new.txt=${lines(80)}`)
  const p = get(id)
  relay.db.savePlan({ ...p, status: 'running', cross: { ...p.cross!, state: 'running' } })
  relay.db.recoverInterrupted()
  expect(get(id)).toMatchObject({ status: 'done', cross: { state: 'skipped' } })
})
