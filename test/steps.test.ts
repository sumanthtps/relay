import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Relay } from '../src/core/relay'
import { stepReader, threadSteps } from '../src/shared/steps'
import type { Plan } from '../src/shared/types'

const create = (id: string, subject: string) => ({ id, tool: 'TaskCreate', input: { subject } })
const update = (taskId: string, status: string) => ({ id: 'u', tool: 'TaskUpdate', input: { taskId, status } })
const texts = (l: any) => l?.map((s: any) => `${s.state} ${s.text}`)

describe('reading a model’s step list', () => {
  it('follows Claude’s tasks by the number each one is given', () => {
    const read = stepReader()
    read('tool_call', create('a', 'Read it'))
    read('tool_call', create('b', 'Fix it'))
    read('tool_result', { id: 'b', content: 'Task #2 created successfully: Fix it' })
    read('tool_result', { id: 'a', content: 'Task #1 created successfully: Read it' })
    expect(texts(read('tool_call', update('2', 'in_progress')))).toEqual(['todo Read it', 'now Fix it'])
    expect(texts(read('tool_call', update('1', 'deleted')))).toEqual(['now Fix it'])
    expect(read('tool_call', update('9', 'completed'))).toBeNull()
    expect(read('text', { delta: 'x' })).toBeNull()
  })
  it('ignores a helper’s list and drops a task that was refused', () => {
    const read = stepReader()
    expect(read('tool_call', { ...create('a', 'Helper step'), nested: true })).toBeNull()
    read('tool_call', create('b', 'Fix it'))
    expect(read('tool_result', { id: 'b', content: 'no', isError: true })).toEqual([])
  })
  it('starts a new list on a follow-up once the old one is finished', () => {
    const read = stepReader([{ text: 'Old', state: 'done', ref: '1' }])
    expect(texts(read('tool_call', create('a', 'New')))).toEqual(['todo New'])
    const going = stepReader([{ text: 'Old', state: 'now', ref: '1' }])
    expect(texts(going('tool_call', update('1', 'completed')))).toEqual(['done Old'])
  })
  it('reads Codex’s plan and older Claude to-do lists', () => {
    expect(texts(stepReader()('steps', { plan: [{ step: 'A', status: 'completed' }, { step: 'B', status: 'inProgress' }] }))).toEqual(['done A', 'now B'])
    expect(texts(stepReader()('tool_call', { tool: 'TodoWrite', input: { todos: [{ content: 'A', status: 'pending' }] } }))).toEqual(['todo A'])
  })
  it('nests a running step’s own list under it', () => {
    const plan = { rows: [{ title: 'One', status: 'done', steps: [{ text: 'x', state: 'done' }] }, { title: 'Two', status: 'running', steps: [{ text: 'y', state: 'now' }] }] } as unknown as Plan
    expect(threadSteps(plan)).toEqual([{ text: 'One', status: 'done' }, { text: 'Two', status: 'running' }, { text: 'y', status: 'running', sub: true }])
  })
})

describe('a working thread', () => {
  let dir: string, relay: Relay
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'steps-'))
    relay = new Relay(join(dir, 'data'))
    relay.saveSettings({ autoApprove: false, claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
    await relay.init()
  })
  afterEach(async () => { await relay.shutdown(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  for (const [model, done] of [['sonnet', 1], ['gpt-6.2-sol', 1]] as const) it(`shows its steps while ${model} works`, async () => {
    const project = relay.db.addProject(dir).id
    const chat = relay.createSession({ projectId: project, mode: 'auto', model }).id
    await relay.send(chat, 'Tidy the page MAKE_STEPS SLOW_500', { newThread: true })
    const id = relay.db.listPlans(chat)[0].id
    const run = relay.approvePlan(id)
    let seen: string[] = []
    for (let i = 0; i < 200 && seen.filter((s) => s === 'done').length < done; i++) {
      await new Promise((r) => setTimeout(r, 15))
      seen = threadSteps(relay.db.getPlan(id)!).map((s) => s.status)
    }
    expect(relay.db.getPlan(id)!.status).toBe('running')
    expect(seen.slice(0, 2)).toEqual(['done', 'running'])
    await run
    expect(relay.db.getPlan(id)!.status).toBe('done')
  })
})
