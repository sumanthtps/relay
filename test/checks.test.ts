import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findChecks, sameFailure } from '../src/core/checks'
import { Relay } from '../src/core/relay'

let dir: string, work: string, relay: Relay, chat: string, project: string
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: work, encoding: 'utf8' })
const get = (id: string) => relay.db.getPlan(id)!
const thread = async (text: string) => {
  const before = new Set(relay.db.listPlans(chat).map((p) => p.id))
  await relay.send(chat, text, { newThread: true })
  return relay.db.listPlans(chat).find((p) => !before.has(p.id))!.id
}
const until = async (f: () => boolean) => { for (let i = 0; i < 600; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)) } throw new Error('timed out') }
const inCopy = (id: string, name: string) => readFileSync(join(get(id).tree!.path, name), 'utf8')
const asked = () => relay.db.listEvents(chat, 500).filter((e) => e.kind === 'status' && e.payload.state === 'steer').map((e) => String(e.payload.text))

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'checks-'))
  work = join(dir, 'work')
  mkdirSync(work)
  git('init', '-q')
  writeFileSync(join(work, 'a.txt'), 'one\n')
  writeFileSync(join(work, 'other.txt'), 'leave me\n')
  git('add', '-A'); git('commit', '-qm', 'first')
  relay = new Relay(join(dir, 'data'))
  relay.saveSettings({ autoApprove: false, balancePlans: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
  await relay.init()
  project = relay.db.addProject(work).id
  chat = relay.createSession({ projectId: project, mode: 'auto', model: 'sonnet' }).id
})
afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

describe('finding a project’s own checks', () => {
  const folder = (files: Record<string, string>) => { const d = mkdtempSync(join(dir, 'p-')); for (const [k, v] of Object.entries(files)) writeFileSync(join(d, k), v); return d }
  it('reads scripts and leaves out ones that watch, only look, or do nothing', () => {
    expect(findChecks(folder({ 'pnpm-lock.yaml': '', 'package.json': JSON.stringify({ scripts: { format: 'prettier --write .', lint: 'eslint .', typecheck: 'tsc', test: 'vitest run' } }) })).map((c) => c.command))
      .toEqual(['pnpm run format', 'pnpm run lint', 'pnpm run typecheck', 'pnpm run test'])
    expect(findChecks(folder({ 'package.json': JSON.stringify({ scripts: { format: 'prettier --check .', test: 'echo "Error: no test specified" && exit 1' } }) }))).toEqual([])
    expect(findChecks(folder({ 'package.json': JSON.stringify({ scripts: { test: 'jest --watch' } }) }))).toEqual([])
    expect(findChecks(folder({ 'package.json': '{broken' }))).toEqual([])
  })
  it('knows Python, Go, Rust and Make', () => {
    expect(findChecks(folder({ 'pyproject.toml': '[tool.ruff]\n[tool.pytest.ini_options]\n' })).map((c) => c.command)).toEqual(['ruff format .', 'ruff check .', 'pytest'])
    expect(findChecks(folder({ 'go.mod': '' })).map((c) => c.kind)).toEqual(['format', 'lint', 'test'])
    expect(findChecks(folder({ Makefile: 'lint:\n\ttrue\ntest: lint\n\ttrue\nformat := x\n' })).map((c) => c.command)).toEqual(['make lint', 'make test'])
  })
  it('treats two runs of one failure as the same', () => {
    expect(sameFailure('/tmp/a/x.test.ts failed in 12ms', '/tmp/b/x.test.ts failed in 9 ms')).toBe(true)
    expect(sameFailure('expected one', 'expected two')).toBe(false)
  })
})

describe('checking a thread’s edits', () => {
  it('does nothing until the person turns it on', async () => {
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).status).toBe('done')
    expect(get(id).checks).toBeUndefined()
  })

  it('runs in the copy, tidies only the thread’s files, and leaves no stray files', async () => {
    relay.setChecks(project, true, [
      { kind: 'test', command: 'touch report.xml && echo changed > a.txt && test -f new.txt' },
      { kind: 'format', command: 'for f in *.txt; do echo tidy >> $f; done' }
    ])
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    const p = get(id)
    expect(p.status).toBe('done')
    expect(p.checks).toMatchObject({ state: 'passed', rounds: 0 })
    expect(p.checks!.steps.map((s) => [s.kind, s.state])).toEqual([['format', 'ok'], ['test', 'ok']])
    expect(p.diff!.files.map((f) => f.path)).toEqual(['new.txt'])
    expect(inCopy(id, 'new.txt')).toBe('hello\ntidy\n')
    expect(inCopy(id, 'a.txt')).toBe('one\n')
    expect(existsSync(join(p.tree!.path, 'report.xml'))).toBe(false)
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('one\n')
    expect(asked()).toEqual([])
  })

  it('sends only the failure back, and passes once it is fixed', async () => {
    relay.setChecks(project, true, [{ kind: 'lint', command: 'echo lint is fine' }, { kind: 'test', command: 'test -f fixed.txt || { echo "need EDIT_FILE fixed.txt=yes"; exit 1; }' }])
    writeFileSync(join(work, 'fixed.txt'), 'x\n'); git('add', '-A'); git('commit', '-qm', 'passes before')
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).checks!.state).toBe('passed')
    rmSync(join(get(id).tree!.path, 'fixed.txt'))
    await relay.steerThread(id, 'EDIT_FILE more.txt=1')
    await until(() => get(id).status === 'done' && get(id).checks?.state === 'passed' && asked().length > 1)
    const sent = asked().filter((t) => t.includes('own checks'))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('need EDIT_FILE')
    expect(sent[0]).not.toContain('lint is fine')
    expect(get(id).checks!.rounds).toBe(1)
  })

  it('stops asking after two rounds, or when nothing was changed', async () => {
    writeFileSync(join(work, 'good.txt'), 'x\n'); git('add', '-A'); git('commit', '-qm', 'good')
    relay.setChecks(project, true, [{ kind: 'test', command: 'test ! -f new.txt || { echo broken; exit 1; }' }])
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    await until(() => get(id).status === 'done' && get(id).checks!.rounds === 2)
    await new Promise((r) => setTimeout(r, 300))
    expect(asked()).toHaveLength(1)
    expect(get(id).checks!.state).toBe('failed')
    expect((await relay.mergeThread(id)).merged).toBe(1)
  })

  it('does not blame the thread for what already failed', async () => {
    relay.setChecks(project, true, [{ kind: 'test', command: 'echo always broken; exit 1' }])
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).checks).toMatchObject({ state: 'passed', steps: [{ state: 'old' }] })
    expect(asked()).toEqual([])
  })

  it('can be skipped without losing the work', async () => {
    relay.setChecks(project, true, [{ kind: 'test', command: 'sleep 30' }])
    const id = await thread('EDIT_FILE new.txt=hello')
    const done = relay.approvePlan(id)
    await until(() => get(id).checks?.steps[0].state === 'run')
    relay.stop(chat, id)
    await done
    expect(get(id)).toMatchObject({ status: 'done', checks: { state: 'skipped' } })
    expect((await relay.mergeThread(id)).merged).toBe(1)
  })

  it('never runs by itself in work started from someone else’s words', async () => {
    relay.setChecks(project, true, [{ kind: 'test', command: 'true' }])
    relay.setCareful(chat)
    const id = await thread('EDIT_FILE new.txt=hello')
    await relay.approvePlan(id)
    expect(get(id).checks).toBeUndefined()
    await relay.checkThread(id)
    expect(get(id)).toMatchObject({ status: 'done', checks: { state: 'passed' } })
  })

  it('waits for a press at each step in work started from someone else’s words', async () => {
    writeFileSync(join(work, 'fixed.txt'), 'x\n'); git('add', '-A'); git('commit', '-qm', 'passes before')
    const id = await failing(true)
    await relay.checkThread(id)
    await new Promise((r) => setTimeout(r, 400))
    expect(get(id)).toMatchObject({ status: 'done', checks: { state: 'failed' } })
    expect(sentBack()).toHaveLength(0)
    await relay.sendChecks(id)
    await until(() => get(id).status === 'done' && existsSync(join(get(id).tree!.path, 'fixed.txt')))
    await new Promise((r) => setTimeout(r, 400))
    expect(sentBack()).toHaveLength(1)
    // The files changed, so the old failure no longer counts, and nothing has checked the new ones.
    expect(get(id).checks).toBeUndefined()
    await relay.checkThread(id)
    expect(get(id).checks!.state).toBe('passed')
  })

  it('sends one failure back once when the checks were pressed and are off for the project', async () => {
    writeFileSync(join(work, 'fixed.txt'), 'x\n'); git('add', '-A'); git('commit', '-qm', 'passes before')
    const id = await failing(false)
    await relay.checkThread(id)
    await until(() => sentBack().length > 0 && get(id).status === 'done')
    await new Promise((r) => setTimeout(r, 600))
    expect(sentBack()).toHaveLength(1)
    expect(get(id).checks).toBeUndefined()
  })
})

const sentBack = () => asked().filter((t) => t.includes('own checks'))
async function failing(careful: boolean): Promise<string> {
  relay.setChecks(project, careful, [{ kind: 'test', command: 'test -f fixed.txt || { echo "need EDIT_FILE fixed.txt=yes"; exit 1; }' }])
  if (careful) relay.setCareful(chat)
  const id = await thread('EDIT_FILE new.txt=hello')
  await relay.approvePlan(id)
  rmSync(join(get(id).tree!.path, 'fixed.txt'))
  return id
}
