import { describe, expect, it, vi } from 'vitest'
import { drive, type DriverDeps, type DriverState } from '../src/core/dia/driver'
import { HandError, type Hand } from '../src/core/dia/hand'
import type { DiaControl, DiaView } from '../src/shared/dia-guard'

const button = (id: number, name: string): DiaControl => ({ id, role: 'button', name, x: 10 * id, y: 10, w: 8, h: 8 })
const view = (...controls: DiaControl[]): DiaView => ({ app: 'Mail', bundle: '', pid: 7, title: 'Inbox', controls, text: [], frame: { x: 0, y: 0, w: 100, h: 100 } })

function setup(replies: object[], views: DiaView[], over: Partial<DriverDeps> = {}) {
  const states: DriverState[] = []
  let turn = 0, looked = 0, pointer = { x: 0, y: 0 }
  const act = vi.fn(async () => ({ how: 'press' }))
  const hand: Hand = {
    look: async () => views[Math.min(looked++, views.length - 1)],
    act, locate: async (a) => ({ x: 1, y: 1, target: { name: String(a.target) } }),
    behind: async () => ({}), pointer: async () => pointer, stop: vi.fn(), close: vi.fn()
  }
  const turns: string[] = []
  const deps: DriverDeps = {
    hand, openApp: vi.fn(async () => true), capture: async () => null, approve: vi.fn(async () => true), answer: async () => 'Yes',
    pilot: { engine: 'codex', model: 'test', close: vi.fn(), turn: async ({ text }) => { turns.push(text); return JSON.stringify(replies[Math.min(turn++, replies.length - 1)]) } },
    onState: (s) => states.push(s), ...over
  }
  return { deps, act, states, turns, move: (x: number) => { pointer = { x, y: 0 } } }
}
const done = { steps: [{ do: 'done', say: 'Finished' }] }

describe('drive', () => {
  it('acts without asking and finishes', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1, say: 'Replying' }] }, done], [view(button(1, 'Reply')), view(button(1, 'Bold'))])
    const r = await drive('Reply', t.deps, new AbortController().signal)
    expect(r).toMatchObject({ ok: true, say: 'Finished', steps: [{ say: 'Replying' }] })
    expect(t.deps.approve).not.toHaveBeenCalled()
  })
  it('never sends when the user says not yet, even if the model did not mark it', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }], [view(button(1, 'Send'))], { approve: vi.fn(async () => false) })
    const r = await drive('Send it', t.deps, new AbortController().signal)
    expect(r.ok).toBe(false)
    expect(t.act).not.toHaveBeenCalled()
    expect(t.states.some((s) => s.phase === 'hold' && s.reason === 'send')).toBe(true)
  })
  it('lets go when the user moves the mouse, then looks again', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }, { do: 'click', id: 2 }] }, done], [view(button(1, 'One'), button(2, 'Two')), view(button(3, 'Three'))])
    t.act.mockImplementationOnce(async () => { t.move(200); return { how: 'press' } })
    await drive('Go', t.deps, new AbortController().signal)
    expect(t.act).toHaveBeenCalledTimes(1)
    expect(t.states.some((s) => s.phase === 'taken')).toBe(true)
    expect(t.turns[1]).toContain('The user used the mouse')
  })
  it('finds a control again after the app rebuilds it', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }, done], [view(button(1, 'Reply')), view(button(5, 'Reply'))])
    const locate = vi.fn(async (a: { target?: number }) => { if (a.target === 1) throw new HandError('moved', 'gone'); return { x: 1, y: 1 } })
    t.deps.hand.locate = locate
    await drive('Reply', t.deps, new AbortController().signal)
    expect(t.act).toHaveBeenCalledWith(expect.objectContaining({ target: 5 }))
  })
  it('hands a password field to the user', async () => {
    const answer = vi.fn(async () => 'Typed it')
    const t = setup([{ steps: [{ do: 'type', id: 1, text: 'x' }] }, done], [view(button(1, 'Password'))], { answer })
    t.act.mockRejectedValueOnce(new HandError('password', 'That is a password field.'))
    expect((await drive('Sign in', t.deps, new AbortController().signal)).ok).toBe(true)
    expect(answer).toHaveBeenCalledOnce()
  })
  it('stops at once', async () => {
    const stop = new AbortController()
    const t = setup([{ steps: [{ do: 'click', id: 1 }, { do: 'click', id: 1 }] }], [view(button(1, 'One'))])
    t.act.mockImplementation(async () => { stop.abort(); return { how: 'press' } })
    expect(await drive('Go', t.deps, stop.signal)).toMatchObject({ ok: false, say: 'Stopped.' })
    expect(t.act).toHaveBeenCalledTimes(1)
    expect(t.deps.hand.stop).toHaveBeenCalled()
  })
  it('drops a plan when the user adds something, and follows it', async () => {
    const said = [[], [], ['No, Thursday'], [], [], []]
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }, done], [view(button(1, 'Wednesday')), view(button(1, 'Wednesday'))], { heard: () => said.shift() ?? [] })
    // Heard before the first look, before the turn, then just before acting.
    said.splice(0, 1)
    await drive('Pick Wednesday', t.deps, new AbortController().signal)
    expect(t.act).not.toHaveBeenCalled()
    expect(t.turns[1]).toContain('No, Thursday')
  })
  it('goes on with new words instead of the held step', async () => {
    let words: string[] = []
    const approve = vi.fn(async () => { words = ['Change it to Friday first']; return false })
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }, done], [view(button(1, 'Send'))], { approve, heard: () => words.splice(0) })
    const r = await drive('Send it', t.deps, new AbortController().signal)
    expect(t.act).not.toHaveBeenCalled()
    expect(t.turns[1]).toContain('Friday first')
    expect(r.ok).toBe(true)
  })
  it('pins notes, marks controls and hands jobs over without touching the app', async () => {
    const onNote = vi.fn(), onDraw = vi.fn(), background = vi.fn(() => true)
    const t = setup([{ steps: [{ do: 'note', name: 'Plan', text: '- One whole thing' }, { do: 'draw', id: 1, text: 'arrow', say: 'Here' }, { do: 'background', text: 'Research' }, { do: 'done', say: 'Finished' }] }], [view(button(1, 'Delete'))], { onNote, onDraw, background })
    await drive('Show me', t.deps, new AbortController().signal)
    expect(onNote).toHaveBeenCalledWith(expect.objectContaining({ title: 'Plan', text: '- One whole thing' }))
    expect(onDraw).toHaveBeenCalledWith({ shape: 'arrow', label: 'Here', x: 10, y: 10, w: 8, h: 8 })
    expect(background).toHaveBeenCalledWith('Research')
    expect(t.act).not.toHaveBeenCalled()
    expect(t.deps.approve).not.toHaveBeenCalled()
  })
})
