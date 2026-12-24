import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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
  rmSync(dir, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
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
