import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drive, type DriverDeps } from '../src/core/dia/driver'
import { HandError, type Hand } from '../src/core/dia/hand'
import { codexPilot, type Pilot, type PilotTurn } from '../src/core/dia/pilot'
import { FORGET, Readying } from '../src/core/dia/ready'
import type { DiaView } from '../src/shared/dia-guard'
import { Ear, sameWords } from '../src/shared/dia-ready'

const view = (...names: string[]): DiaView => ({ app: 'Notes', bundle: '', pid: 7, title: 'Notes', controls: names.map((name, i) => ({ id: i + 1, role: 'button', name, x: 9 * i, y: 1, w: 8, h: 8 })), text: [], frame: { x: 0, y: 0, w: 99, h: 99 } })
const window = view('New note', 'Search', 'Share', 'Folders')
const click = '{"steps":[{"do":"click","id":1,"say":"Starting a note"}]}', done = '{"steps":[{"do":"done","say":"Finished"}]}'
const go = () => new AbortController().signal

describe('listening for a pause', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  // When each word arrived in a real call, in milliseconds.
  const said: [number, string][] = [[0, 'Please'], [30, ' open'], [100, ' the'], [300, ' Notes'], [500, ' app'], [700, ' and'], [800, ' write'], [1200, ' buy'], [1900, ' milk'], [2000, '.']]
  const play = (words: [number, string][]) => {
    const heard: [number, string, string][] = [], start = Date.now()
    const ear = new Ear((text, how) => heard.push([Date.now() - start, how, text]))
    let text = ''
    for (const [at, word] of words) { vi.advanceTimersByTime(start + at - Date.now()); text += word; ear.words(text) }
    return { ear, heard, text, start }
  }
  it('starts once, as soon as the sentence sounds finished', () => {
    const t = play(said)
    vi.advanceTimersByTime(1100)
    t.ear.done(t.text + ' ')
    expect(t.heard.map((h) => h[1])).toEqual(['pause', 'done'])
    // Handed over 1.1 s after the last word in that call.
    expect(t.heard[0]).toEqual([2150, 'pause', 'Please open the Notes app and write buy milk.'])
  })
  it('tries twice at most, and says when the sentence goes on', () => {
    const t = play([[0, 'Delete the'], [900, ' old draft'], [1900, ' no wait'], [2900, ' keep it']])
    vi.advanceTimersByTime(5000)
    expect(t.heard.map((h) => h[1])).toEqual(['pause', 'changed', 'pause', 'changed'])
  })
  it('compares words, not punctuation', () => {
    expect(sameWords('Open Notes.', 'open notes')).toBe(true)
    expect(sameWords('Don’t delete it', 'dont delete it')).toBe(true)
    expect(sameWords('Delete it', 'Don’t delete it')).toBe(false)
    expect(sameWords('', '')).toBe(false)
  })
})

describe('getting ready', () => {
  function setup(answers: string[], look: () => DiaView = () => window) {
    const turns: string[] = []
    const act = vi.fn(async () => ({ how: 'press' }))
    const hand = { look: vi.fn(async () => look()), act, locate: async () => ({ x: 1, y: 1, target: { name: 'New note' } }), pointer: async () => ({ x: 0, y: 0 }), stop: vi.fn() } as unknown as Hand
    const pilot: Pilot = { engine: 'codex', model: 'test', close: () => undefined, turn: async ({ text }) => { turns.push(text); return answers[Math.min(turns.length, answers.length) - 1] } }
    const ready = new Readying(500)
    const run = (task: string, over: Partial<DriverDeps> = {}) => drive(task, { hand, pilot, head: ready.take(task, pilot), openApp: async () => true, capture: async () => null, approve: async () => false, answer: async () => '', onState: () => undefined, ...over }, go())
    return { ready, hand, pilot, act, turns, run }
  }
  const settle = () => new Promise((r) => setTimeout(r, 5))

  it('does nothing until the sentence is complete, then uses what it worked out', async () => {
    const t = setup([click, done])
    t.ready.prepare('Start a note', t.hand, t.pilot)
    await settle()
    expect(t.turns).toHaveLength(1)
    const result = t.run('Start a note.')
    await settle()
    expect(t.act).not.toHaveBeenCalled()
    t.ready.hear('Start a note.', 'done')
    expect(await result).toMatchObject({ ok: true })
    expect(t.act).toHaveBeenCalledTimes(1)
    expect(t.turns).toHaveLength(2)
  })
  it.each([['before it is handed over', false], ['after it is handed over', true]])('drops it when the sentence changes direction %s', async (_name, late) => {
    const t = setup([click, done])
    t.ready.prepare('Delete the draft', t.hand, t.pilot)
    await settle()
    if (!late) t.ready.hear('Delete the draft no wait', 'changed')
    const result = t.run(late ? 'Delete the draft' : 'Delete the draft no wait keep it')
    if (late) { await settle(); t.ready.hear('Delete the draft no wait', 'changed'); t.ready.hear('Delete the draft no wait', 'done') }
    await result
    expect(t.act).not.toHaveBeenCalled()
    expect(t.turns).toHaveLength(2)
    expect(t.turns[1].startsWith(FORGET + 'Task: Delete the draft')).toBe(true)
  })
  it('thinks again when the end of the sentence never comes, or the window changed', async () => {
    const t = setup([click, done])
    t.ready.prepare('Start a note', t.hand, t.pilot)
    await settle()
    await t.run('Start a note')
    expect(t.act).not.toHaveBeenCalled()
    let now = window
    const u = setup([click, done], () => now)
    u.ready.prepare('Start a note', u.hand, u.pilot)
    await settle()
    now = view('Other', 'Search', 'Share', 'Folders')
    u.ready.hear('Start a note', 'done')
    await u.run('Start a note')
    expect(u.act).not.toHaveBeenCalled()
    expect(u.turns).toHaveLength(2)
  })
  it('reads and sends nothing from an app that is off limits', async () => {
    const t = setup([click], () => { throw new HandError('blocked', 'Bank') })
    t.ready.prepare('Pay the bill', t.hand, t.pilot)
    await settle()
    t.ready.hear('Pay the bill', 'done')
    expect((await t.run('Pay the bill')).say).toContain('Bank is on your list')
    expect(t.turns).toEqual([])
    expect(t.act).not.toHaveBeenCalled()
  })
  it('refuses when the app was put on the list after she got ready', async () => {
    let off = false
    const t = setup([click], () => { if (off) throw new HandError('blocked', 'Bank'); return window })
    t.ready.prepare('Start a note', t.hand, t.pilot)
    await settle()
    off = true
    t.ready.hear('Start a note', 'done')
    expect((await t.run('Start a note')).say).toContain('Bank is on your list')
    expect(t.act).not.toHaveBeenCalled()
  })
  it('only looks early on Claude, where stopping would end the session', async () => {
    const t = setup([done])
    t.pilot.engine = 'claude'
    t.ready.prepare('Start a note', t.hand, t.pilot)
    await settle()
    expect(t.hand.look).toHaveBeenCalledTimes(1)
    expect(t.turns).toEqual([])
    await t.run('Start a note')
    expect(t.turns[0].startsWith('Task: ')).toBe(true)
  })
  it('still asks before a risky step it worked out early', async () => {
    const send = view('Send', 'Search', 'Share', 'Folders')
    const t = setup(['{"steps":[{"do":"click","id":1}]}'], () => send)
    t.hand.locate = async () => ({ x: 1, y: 1, target: { name: 'Send' } })
    const approve = vi.fn(async () => false)
    t.ready.prepare('Send it to Leah', t.hand, t.pilot)
    await settle()
    t.ready.hear('Send it to Leah', 'done')
    await t.run('Send it to Leah', { approve })
    expect(approve).toHaveBeenCalledTimes(1)
    expect(t.act).not.toHaveBeenCalled()
  })
})

it('keeps a dropped answer out of the next one', async () => {
  let n = 0
  const server = Object.assign(new EventEmitter(), {
    startThread: async () => ({ thread: { id: 't' } }), startTurn: vi.fn(async () => ({ turn: { id: 'turn' + ++n } })), interruptTurn: vi.fn(async () => undefined)
  })
  const pilot = await codexPilot(server as never, 'test', '/')
  const note = (method: string, params: object) => server.emit('notification', method, { threadId: 't', ...params })
  const stop = new AbortController()
  const first = pilot.turn({ text: 'one', signal: stop.signal } satisfies PilotTurn)
  await new Promise((r) => setTimeout(r, 5))
  stop.abort()
  await expect(first).rejects.toThrow('Stopped')
  expect(server.interruptTurn).toHaveBeenCalledWith('t', 'turn1')
  const second = pilot.turn({ text: 'two', signal: go() })
  await new Promise((r) => setTimeout(r, 5))
  expect(server.startTurn).toHaveBeenCalledTimes(1)
  note('item/completed', { turnId: 'turn1', item: { type: 'agentMessage', text: 'old' } })
  note('turn/completed', { turn: { id: 'turn1', status: 'interrupted' } })
  await new Promise((r) => setTimeout(r, 5))
  note('item/completed', { turnId: 'turn1', item: { type: 'agentMessage', text: 'older' } })
  note('item/completed', { turnId: 'turn2', item: { type: 'agentMessage', text: 'new' } })
  note('turn/completed', { turn: { id: 'turn2', status: 'completed' } })
  expect(await second).toBe('new')
  expect(server.listenerCount('notification')).toBe(0)
})
