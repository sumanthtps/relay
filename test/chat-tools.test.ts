import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { Terms } from '../src/core/terms'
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
  dir = mkdtempSync(join(tmpdir(), 'relay-tools-'))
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

const idle = (id: string) => until(() => !relay.isBusy(id) && relay.db.getSession(id)!.status === 'idle')
const answer = (id: string) => said(id).findLast((m) => m.role === 'assistant')!

describe('how full a chat is', () => {
  it('keeps what the model had in front of it, and what it can hold', async () => {
    const s = chat()
    await relay.send(s.id, 'FULL_62 hello')
    await idle(s.id)
    expect(answer(s.id).meta!.context).toEqual({ tokens: 124000, window: 200000 })
    const c = chat('gpt-6-luna')
    await relay.send(c.id, 'hello')
    await idle(c.id)
    expect(answer(c.id).meta!.context).toEqual({ tokens: 2010, window: null })
  })

  it('starts again from a brief once, then carries on as usual', async () => {
    const s = chat()
    await relay.send(s.id, 'FULL_90 build the receipt')
    await idle(s.id)
    const before = relay.db.getSession(s.id)!.nativeSessionId
    await relay.shorten(s.id)
    expect(relay.db.getSession(s.id)!.nativeSessionId).toBeNull()
    expect(relay.handover(s.id)).toMatchObject({ short: true, brief: expect.stringContaining('Money is stored in cents') })
    expect(said(s.id).at(-1)!.meta!.kind).toBe('short')
    await relay.send(s.id, 'CHECK_CONTEXT next')
    await idle(s.id)
    const got = answer(s.id).content
    expect(got).toContain('Money is stored in cents')
    expect(got).toContain('The whole conversation is in')
    expect(relay.handover(s.id)).toBeNull()
    const after = relay.db.getSession(s.id)!.nativeSessionId
    expect(after).toBeTruthy()
    expect(after).not.toBe(before)
    await relay.send(s.id, 'CHECK_CONTEXT again')
    await idle(s.id)
    expect(answer(s.id).content).not.toContain('Money is stored in cents')
    expect(relay.db.getSession(s.id)!.nativeSessionId).toBe(after)
  })

  it('can be undone before the next message', async () => {
    const s = chat()
    await relay.send(s.id, 'hello')
    await idle(s.id)
    const native = relay.db.getSession(s.id)!.nativeSessionId
    const count = said(s.id).length
    await relay.shorten(s.id)
    relay.undoShorten(s.id)
    expect(relay.db.getSession(s.id)!.nativeSessionId).toBe(native)
    expect(relay.handover(s.id)).toBeNull()
    expect(said(s.id)).toHaveLength(count)
  })

  it('will not start on an empty or a busy chat', async () => {
    const s = chat()
    await expect(relay.shorten(s.id)).rejects.toThrow('nothing to shorten')
    await relay.send(s.id, 'hello')
    await idle(s.id)
    const sent = relay.send(s.id, 'SLOW_400 hello')
    await until(() => relay.isBusy(s.id))
    await expect(relay.shorten(s.id)).rejects.toThrow('Wait for the reply')
    await sent
    await idle(s.id)
  })
})

describe.runIf(process.platform === 'darwin')('the terminal beside a chat', () => {
  const bin = resolve('out/native/term')
  let events: { type: string; data: any }[]
  let terms: Terms
  let home: string | undefined
  beforeEach(() => {
    if (!existsSync(bin)) { execFileSync('mkdir', ['-p', 'out/native']); execFileSync('clang', ['-O2', 'native/term.c', '-o', bin]) }
    home = process.env.HOME
    process.env.HOME = work
    writeFileSync(join(work, '.zshrc'), "PS1='> '\nunsetopt zle prompt_sp\n")
    events = []
    terms = new Terms(bin, (type, data) => events.push({ type, data }))
  })
  afterEach(() => { terms.closeAll(); process.env.HOME = home })
  const busy = (n: number) => () => terms.list('a')[0]?.busy === !!n

  it('is a real shell in the chat’s folder, at the size of the panel', async () => {
    const id = terms.open('a', work, 91, 17)
    terms.type(id, 'echo "at:$PWD"; stty size; echo "é✓"\n')
    await until(() => /at:.*relay-work[^]*17 91[^]*é✓/.test(terms.show(id)))
    terms.resize(id, 120, 40)
    terms.type(id, 'sleep 0.2; stty size\n')
    await until(() => terms.show(id).includes('40 120'))
  })

  it('says when a program runs, passes on Control-C, and goes away on exit', async () => {
    const id = terms.open('a', work, 80, 24)
    await until(() => terms.show(id).includes('> '))
    terms.type(id, 'sleep 30\n')
    await until(busy(1))
    terms.type(id, '\x03')
    await until(busy(0))
    terms.type(id, 'exit\n')
    await until(() => !terms.list('a').length)
    expect(events.at(-1)).toEqual({ type: 'terms', data: { sessionId: 'a', terms: [] } })
    expect(() => terms.type(id, 'x')).toThrow('closed')
  })

  it('stops what runs in it when it is closed', async () => {
    const id = terms.open('a', work, 80, 24)
    terms.type(id, 'sh -c \'echo $$ > pid; sleep 60\'\n')
    await until(() => existsSync(join(work, 'pid')) && busy(1)())
    const pid = Number(execFileSync('cat', [join(work, 'pid')]))
    terms.close(id)
    await until(() => { try { process.kill(pid, 0); return false } catch { return true } })
  })

  it('holds a runaway program back until the panel catches up', async () => {
    const id = terms.open('a', work, 80, 24)
    terms.show(id)
    terms.type(id, 'yes\n')
    const sent = () => events.filter((e) => e.type === 'term').reduce((n, e) => n + e.data.text.length, 0)
    await until(() => sent() > 1_000_000)
    await new Promise((r) => setTimeout(r, 150))
    const stopped = sent()
    await new Promise((r) => setTimeout(r, 200))
    expect(sent()).toBe(stopped)
    terms.seen(id, stopped)
    await until(() => sent() > stopped)
    terms.hide(id)
    expect(terms.show(id).length).toBeLessThan(700_000)
  })
})
