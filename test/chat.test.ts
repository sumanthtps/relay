import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDangerous } from '../src/core/policy'
import type { Relay as RelayType } from '../src/core/relay'
import type { ApprovalRequest, ChatMessage, Session } from '../src/shared/types'

vi.setConfig({ testTimeout: 45_000, hookTimeout: 30_000 })

let dir: string
let relay: RelayType

beforeEach(async () => {
  process.env.RELAY_AUTO_YES_MS = '400'
  vi.resetModules()
  const { Relay } = await import('../src/core/relay')
  const { RelayDb } = await import('../src/core/db')
  dir = mkdtempSync(join(tmpdir(), 'relay-chat-'))
  const db = new RelayDb(join(dir, 'relay.db'))
  db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), autoApproveDelaySec: 0, onboarded: true })
  db.close()
  relay = new Relay(dir)
  await relay.init()
})
afterEach(async () => {
  delete process.env.RELAY_AUTO_YES_MS
  await relay.shutdown()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const until = async (pred: () => unknown, ms = 15000) => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timeout waiting')
    await new Promise((r) => setTimeout(r, 20))
  }
}
const chat = (model = 'haiku', permMode: Session['permMode'] = 'auto') => {
  const s = relay.createSession({ projectId: null, mode: 'off', model, effort: 'low' })
  relay.updateSession(s.id, { permMode })
  return s
}
const said = (id: string): ChatMessage[] => relay.db.listMessages(id)
const lines = (id: string) => said(id).map((m) => `${m.role}: ${m.content}`)
const started = (id: string) => until(() => said(id).some((m) => m.meta?.streaming))

for (const [engine, model] of [['Claude', 'haiku'], ['Codex', 'gpt-6-luna']]) {
  describe(`messages while ${engine} works`, () => {
    it('adds a message to the reply under way', async () => {
      const s = chat(model)
      const run = relay.send(s.id, 'SLOW_700 first')
      await started(s.id)
      expect(await relay.post(s.id, 'also this', { when: 'now' })).toBe('added')
      await run
      const m = said(s.id)
      expect(m.map((x) => x.role)).toEqual(['user', 'user', 'assistant'])
      expect(m[2]!.content).toContain('+added: also this')
      expect(relay.queue(s.id)).toEqual([])
    })

    it('lines up messages and sends them in order', async () => {
      const s = chat(model)
      const run = relay.send(s.id, 'SLOW_500 first')
      await started(s.id)
      expect(await relay.post(s.id, 'second', { when: 'after' })).toBe('lined')
      await relay.post(s.id, 'third', { when: 'after' })
      expect(relay.queue(s.id).map((q) => q.text)).toEqual(['second', 'third'])
      await run
      await until(() => said(s.id).filter((m) => m.role === 'assistant' && !m.meta?.streaming).length === 3 && !relay.isBusy(s.id))
      expect(said(s.id).filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['SLOW_500 first', 'second', 'third'])
      expect(relay.queue(s.id)).toEqual([])
    })

    it('edits a message, keeps the old version and goes back to it', async () => {
      const s = chat(model)
      await relay.send(s.id, 'one')
      const kept = said(s.id)[1]!
      await relay.send(s.id, 'two')
      const native = relay.db.getSession(s.id)!.nativeSessionId
      const old = lines(s.id)
      await relay.editMessage(s.id, said(s.id)[2]!.id, 'CHECK_CONTEXT two again')
      const now = said(s.id)
      expect(now).toHaveLength(4)
      expect(now[2]!.meta!.version).toEqual({ n: 1, count: 2 })
      const seen = JSON.parse(now[3]!.content)
      if (engine === 'Claude') expect(seen).toMatchObject({ forkAt: kept.meta!.nativeTurn, fork: true, sessionId: kept.meta!.nativeId })
      else expect(seen.threadId).toBe(`${kept.meta!.nativeId}@${kept.meta!.nativeTurn}`)
      expect(seen.text).not.toContain('Earlier in this conversation')
      relay.showVersion(s.id, now[2]!.id, 0)
      expect(lines(s.id)).toEqual(old)
      expect(relay.db.getSession(s.id)!.nativeSessionId).toBe(native)
      relay.showVersion(s.id, said(s.id)[2]!.id, 1)
      expect(said(s.id)[2]!.content).toBe('CHECK_CONTEXT two again')
    })
  })
}

it('sends a message next when the reply ended before reading it', async () => {
  const s = chat()
  const run = relay.send(s.id, 'SLOW_500 first')
  await started(s.id)
  expect(await relay.post(s.id, 'NEVER_READ please', { when: 'now' })).toBe('added')
  await run
  await until(() => said(s.id).at(-1)?.content.includes('NEVER_READ') && said(s.id).at(-1)?.role === 'assistant' && !relay.isBusy(s.id))
  expect(said(s.id).filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['SLOW_500 first', 'NEVER_READ please'])
})

it('holds waiting messages after a stop, until one is sent by hand', async () => {
  const s = chat()
  const run = relay.send(s.id, 'SLOW_1500 first')
  await started(s.id)
  await relay.post(s.id, 'later', { when: 'after' })
  relay.stop(s.id)
  await run
  await new Promise((r) => setTimeout(r, 200))
  expect(relay.queue(s.id).map((q) => q.text)).toEqual(['later'])
  await relay.changeQueue(s.id, relay.queue(s.id)[0]!.id, 'now')
  await until(() => said(s.id).at(-1)?.content.startsWith('echo[haiku/low]: later'))
})

it('gives a new model a short brief and the whole chat on file', async () => {
  const s = chat()
  await relay.send(s.id, 'Plan a garden')
  await relay.send(s.id, 'Add tomatoes')
  relay.updateSession(s.id, { model: 'gpt-6-luna' })
  const h = relay.handover(s.id)!
  expect(h.brief).toContain('Started with: Plan a garden')
  expect(h.brief).toContain('- Add tomatoes')
  relay.setHandover(s.id, { brief: 'We are planting tomatoes.' })
  await relay.send(s.id, 'CHECK_CONTEXT go on')
  const { text } = JSON.parse(said(s.id).at(-1)!.content)
  expect(text).toContain('We are planting tomatoes.')
  expect(text).not.toContain('Plan a garden')
  expect(readFileSync(/The whole conversation is in (.+?\.md)/.exec(text)![1]!, 'utf8')).toContain('Plan a garden')
  expect(relay.handover(s.id)).toBeNull()
})

it('brings a side chat answer into the next message once', async () => {
  const s = chat()
  await relay.send(s.id, 'main')
  const side = relay.createSideChat(s.id)
  await relay.send(side.id, 'aside')
  relay.bringBack(side.id, said(side.id).at(-1)!.id)
  await relay.send(s.id, 'CHECK_CONTEXT next')
  expect(JSON.parse(said(s.id).at(-1)!.content).text).toContain('Brought back from a side chat')
  await relay.send(s.id, 'CHECK_CONTEXT after')
  expect(JSON.parse(said(s.id).at(-1)!.content).text).not.toContain('Brought back')
})

it('asks the other provider for a second opinion', async () => {
  const s = chat()
  await relay.send(s.id, 'hello')
  await relay.secondOpinion(s.id, said(s.id)[1]!.id)
  expect(said(s.id)[1]!.meta!.second).toMatchObject({ engine: 'codex', state: 'done', verdict: 'agree', summary: 'Same answer.' })
})

it('lists a file that a command made in the shared output folder', async () => {
  const s = chat()
  await relay.send(s.id, 'FILES: garden-plan.csv')
  const out = relay.outputFolder(s.id).path
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'garden-plan.csv'), 'a')
  writeFileSync(join(out, 'from-another-chat.csv'), 'a')
  expect(relay.chatOutputs(s.id).map((o) => o.label)).toEqual(['garden-plan.csv'])
})

describe('dangerous steps in ordinary chats', () => {
  const ask = async (permMode: Session['permMode'], command: string, answer?: 'allow_once' | 'deny') => {
    const s = chat('haiku', permMode)
    const asked: ApprovalRequest[] = []
    relay.on('approval', (r: ApprovalRequest) => { asked.push(r); if (answer) relay.resolveApproval(r.id, answer) })
    const run = relay.send(s.id, `RUN_CMD[${command}]`)
    return { s, asked, run, ran: async () => { await run; return /ran=(\w+)/.exec(said(s.id).at(-1)!.content)![1] } }
  }

  it('counts down in Auto and then goes ahead', async () => {
    const t = await ask('auto', 'rm notes.txt')
    expect(await t.ran()).toBe('allow')
    expect(t.asked).toHaveLength(1)
    expect(t.asked[0]).toMatchObject({ danger: true, onceOnly: true })
    expect(t.asked[0]!.autoAt! - t.asked[0]!.createdAt).toBeGreaterThanOrEqual(400)
  })
  it('stops when the answer is no', async () => {
    expect(await (await ask('auto', 'rm notes.txt', 'deny')).ran()).toBe('deny')
  })
  it('does not ask about harmless work in Auto', async () => {
    const t = await ask('auto', 'npm install')
    expect(await t.ran()).toBe('allow')
    expect(t.asked).toHaveLength(0)
  })
  it('never asks in Full', async () => {
    const t = await ask('full', 'git push origin main')
    expect(await t.ran()).toBe('allow')
    expect(t.asked).toHaveLength(0)
  })
  it('waits for an answer in Ask, with no countdown', async () => {
    const t = await ask('manual', 'rm notes.txt')
    await until(() => t.asked.length)
    await new Promise((r) => setTimeout(r, 700))
    expect(relay.pendingApprovals()).toHaveLength(1)
    expect(t.asked[0]!.autoAt).toBeUndefined()
    relay.resolveApproval(t.asked[0]!.id, 'deny')
    expect(await t.ran()).toBe('deny')
  })
  it('drops the countdown when the chat leaves Auto', async () => {
    const t = await ask('auto', 'rm notes.txt')
    await until(() => t.asked.length)
    relay.updateSession(t.s.id, { permMode: 'manual' })
    await new Promise((r) => setTimeout(r, 700))
    expect(relay.pendingApprovals()).toHaveLength(1)
    relay.resolveApproval(t.asked[0]!.id, 'deny')
    expect(await t.ran()).toBe('deny')
  })
  it('keeps Dia asking and waiting', async () => {
    const s = chat()
    relay.setCareful(s.id)
    const asked: ApprovalRequest[] = []
    relay.on('approval', (r: ApprovalRequest) => asked.push(r))
    const run = relay.send(s.id, 'RUN_CMD[rm notes.txt]')
    await until(() => asked.length)
    await new Promise((r) => setTimeout(r, 700))
    expect(asked[0]!.autoAt).toBeUndefined()
    expect(relay.pendingApprovals()).toHaveLength(1)
    relay.resolveApproval(asked[0]!.id, 'deny')
    await run
  })
  it('knows which steps are dangerous', () => {
    for (const c of ['rm a', 'git push', 'npm publish', 'gh pr merge 3', 'curl -X POST https://x.y', 'osascript -e x', 'find . -delete']) expect(isDangerous('Bash', { command: c }), c).toBe(true)
    for (const c of ['npm install', 'git status', 'curl https://x.y', 'npm run format', 'mkdir a']) expect(isDangerous('Bash', { command: c }), c).toBe(false)
    expect(isDangerous('mcp__slack__post_message', {})).toBe(true)
    expect(isDangerous('mcp__bank__pay_invoice', {})).toBe(true)
    expect(isDangerous('mcp__linear__list_issues', {})).toBe(false)
  })
})

describe('files and background questions', () => {
  const paper = () => { const f = join(dir, 'papers'); mkdirSync(f, { recursive: true }); writeFileSync(join(f, 'old.txt'), 'x'); return f }
  const bin = `WEB[bin_files ${JSON.stringify({ paths: ['old.txt'] })}]`
  const host = { open: async () => {}, act: async () => null, find: async () => 1, tabs: () => [], note: async () => {}, done: () => {} } as never

  it('asks before the Bin in every mode but Full, and goes on by itself only in Auto', async () => {
    const f = paper()
    const binned: string[] = []
    const asked: ApprovalRequest[] = []
    relay.setWebHost(host)
    relay.trash = async (p) => { binned.push(p) }
    relay.on('approval', (a) => asked.push(a))
    const manual = chat('haiku', 'manual')
    relay.setChatFolder(manual.id, f)
    const run = relay.send(manual.id, bin)
    await until(() => asked.length)
    expect(asked[0]).toMatchObject({ tool: 'mcp__thunder__bin_files', onceOnly: true, summary: 'Move to the Bin:\nold.txt' })
    await new Promise((r) => setTimeout(r, 700))
    expect(binned).toEqual([])
    relay.resolveApproval(asked[0]!.id, 'deny')
    await run
    expect(binned).toEqual([])
    const auto = chat('haiku', 'auto')
    relay.setChatFolder(auto.id, f)
    await relay.send(auto.id, bin)
    expect(asked).toHaveLength(2)
    expect(binned).toHaveLength(1)
    const full = chat('haiku', 'full')
    relay.setChatFolder(full.id, f)
    await relay.send(full.id, bin)
    expect(asked).toHaveLength(2)
    expect(binned).toHaveLength(2)
  })

  it('answers in the background while the chat works, and leaves the answer here', async () => {
    const s = chat()
    await relay.send(s.id, 'hello')
    const lists: number[] = []
    relay.on('behind', (b) => lists.push(b.list.length))
    relay.askBehind(s.id, 'REPLY[Peru uses the sol.]END WEB[none]')
    expect(relay.behindList(s.id)).toHaveLength(1)
    await until(() => said(s.id).some((m) => m.meta?.kind === 'side'))
    expect(said(s.id).at(-1)!.content).toContain('Peru uses the sol.')
    expect(lists).toEqual([1, 0])
    expect(relay.db.getSession(relay.listSideChats(s.id)[0]!.id)!.permMode).toBe('plan')
  })
})
