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
    front: async () => ({ app: '', window: 0, w: 0, h: 0 }), behind: async () => ({}), pointer: async () => pointer, stop: vi.fn(), close: vi.fn()
  }
  const turns: string[] = []
  const deps: DriverDeps = {
    hand, openApp: vi.fn(async () => true), capture: async () => null, approve: vi.fn(async () => true), answer: async () => 'Yes',
    pilot: { engine: 'codex', model: 'test', close: vi.fn(), turn: async ({ text }) => { turns.push(text); return JSON.stringify(replies[Math.min(turn++, replies.length - 1)]) } },
    onState: (s) => states.push(s), ...over
  }
  return { deps, act, states, turns, move: (x: number) => { pointer = { x, y: 0 } } }
}
const off = () => { throw new HandError('blocked', 'Bank') }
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
  it('sends without asking only when being asked is turned off', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }, done], [view(button(1, 'Send')), view(button(2, 'Sent'))], { asks: () => false })
    const r = await drive('Send it', t.deps, new AbortController().signal)
    expect(r.ok).toBe(true)
    expect(t.deps.approve).not.toHaveBeenCalled()
    expect(t.act).toHaveBeenCalledTimes(1)
  })
  it('lets go when the user moves the mouse, then looks again', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }, { do: 'click', id: 2 }] }, done], [view(button(1, 'One'), button(2, 'Two')), view(button(3, 'Three'))])
    t.act.mockImplementationOnce(async () => { t.move(200); return { how: 'press' } })
    await drive('Go', t.deps, new AbortController().signal)
    expect(t.act).toHaveBeenCalledTimes(1)
    expect(t.states.some((s) => s.phase === 'taken')).toBe(true)
    expect(t.turns[1]).toContain('The user used the Mac')
  })
  it('finds a control again after the app rebuilds it', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }, done], [view(button(1, 'Reply')), view(button(5, 'Reply'))])
    const locate = vi.fn(async (a: { target?: number }) => { if (a.target === 1) throw new HandError('moved', 'gone'); return { x: 1, y: 1 } })
    t.deps.hand.locate = locate
    await drive('Reply', t.deps, new AbortController().signal)
    expect(t.act).toHaveBeenCalledWith(expect.objectContaining({ target: 5 }))
  })
  it('sees nothing of an app that is off limits, and says why', async () => {
    const capture = vi.fn(async () => null)
    const t = setup([done], [], { capture })
    t.deps.hand.look = async () => off()
    const r = await drive('Read this', t.deps, new AbortController().signal)
    expect(r).toMatchObject({ ok: false, steps: [] })
    expect(r.say).toContain('Bank is on your list of apps I never touch')
    expect(t.turns).toEqual([])
    expect(capture).not.toHaveBeenCalled()
  })
  it.each(['click', 'double_click', 'right_click', 'drag', 'type', 'key', 'scroll', 'menu', 'pick'])('stops at once when the app is off limits: %s', async (kind) => {
    const t = setup([{ steps: [{ do: kind, id: 1, text: 'down', x: 0.1, y: 0.1, x2: 0.5, y2: 0.5, say: 'Trying' }, { do: 'click', id: 1 }] }, done], [view(button(1, 'One'))])
    t.act.mockImplementation(async () => off())
    const r = await drive('Go', t.deps, new AbortController().signal)
    expect(r.say).toContain('Bank is on your list')
    expect(t.act).toHaveBeenCalledTimes(1)
    expect(t.turns).toHaveLength(1)
  })
  it('does not open an app that is off limits', async () => {
    const t = setup([{ steps: [{ do: 'app', text: 'Bank' }] }, done], [view(button(1, 'One'))], { openApp: async () => off() })
    expect((await drive('Open my bank', t.deps, new AbortController().signal)).say).toContain('Bank is on your list')
  })
  it('stops when one of her own steps leads into such an app', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }, done], [])
    let looks = 0
    t.deps.hand.look = async () => looks++ ? off() : view(button(1, 'Open in Bank'))
    expect((await drive('Go', t.deps, new AbortController().signal)).say).toContain('Bank is on your list')
    expect(t.turns).toHaveLength(1)
  })
  it('looks past what is showing before saying something is not there', async () => {
    const t = setup([{ steps: [{ do: 'done', say: 'I can’t find the guest password here.' }] }, done], [view(button(1, 'One'))])
    expect(await drive('What is it?', t.deps, new AbortController().signal)).toMatchObject({ ok: true, say: 'Finished' })
    expect(t.turns[1]).toContain('out of view')
  })
  it('shows the command and the question it is asking about', async () => {
    const shell = { ...view({ ...button(1, 'shell'), role: 'text area', focused: true }), app: 'Terminal', bundle: 'com.apple.Terminal' }
    const t = setup([{ steps: [{ do: 'type', id: 1, text: 'rm old.txt' }, { do: 'key', text: 'return' }] }], [shell], { approve: vi.fn(async () => false) })
    await drive('Remove it', t.deps, new AbortController().signal)
    expect(t.states).toContainEqual(expect.objectContaining({ phase: 'hold', reason: 'run', say: 'rm old.txt in Terminal' }))
    const ok = setup([{ steps: [{ do: 'click', id: 1 }] }], [{ ...view(button(1, 'OK')), text: ['Are you sure you want to delete 5 files?'] }], { approve: vi.fn(async () => false) })
    ok.deps.hand.locate = async () => ({ x: 1, y: 1, target: { name: 'OK' } })
    await drive('Clear', ok.deps, new AbortController().signal)
    expect(ok.states).toContainEqual(expect.objectContaining({ phase: 'hold', reason: 'delete', say: 'Are you sure you want to delete 5 files?' }))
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
  it('picks up where it stopped after the user borrows the mouse, without asking the model again', async () => {
    const same = view(button(1, 'One'), button(2, 'Two'), button(3, 'Three'), button(4, 'Four'))
    const t = setup([{ steps: [{ do: 'click', id: 1 }, { do: 'click', id: 2 }] }, done], [same])
    t.act.mockImplementationOnce(async () => { t.move(200); return { how: 'press' } })
    await drive('Go', t.deps, new AbortController().signal)
    expect(t.act.mock.calls.map(([a]: any) => a.target)).toEqual([1, 2])
    expect(t.turns).toHaveLength(2)
  })
  it('stops when a button has turned into Send since the plan was made', async () => {
    const approve = vi.fn(async () => false)
    const t = setup([{ steps: [{ do: 'click', id: 1 }] }], [view(button(1, 'Next'))], { approve })
    t.deps.hand.locate = async () => ({ x: 1, y: 1, target: { role: 'button', name: 'Send' } })
    await drive('Go on', t.deps, new AbortController().signal)
    expect(approve).toHaveBeenCalledOnce()
    expect(t.act).not.toHaveBeenCalled()
  })
  it('stops before dragging something onto the Bin', async () => {
    const approve = vi.fn(async () => false)
    const t = setup([{ steps: [{ do: 'drag', id: 1, x2: 0.9, y2: 0.9 }] }], [view(button(1, 'report.pdf'))], { approve })
    t.deps.hand.locate = async (a) => (a.target ? { x: 1, y: 1, target: { name: 'report.pdf' } } : { x: 90, y: 90, at: { name: 'Bin' } })
    await drive('Tidy up', t.deps, new AbortController().signal)
    expect(approve).toHaveBeenCalledOnce()
    expect(t.act).not.toHaveBeenCalled()
  })
  it('looks at the result before it says done', async () => {
    const t = setup([{ steps: [{ do: 'click', id: 1 }, { do: 'done', say: 'Saved' }] }, { steps: [{ do: 'done', say: 'It would not save' }] }], [view(button(1, 'Save')), { ...view(button(1, 'Save')), text: ['Not saved'] }])
    expect((await drive('Save', t.deps, new AbortController().signal)).say).toBe('It would not save')
    expect(t.turns[1]).toContain('Not saved')
  })
  it('tells the model which steps a correction left undone', async () => {
    let words: string[] = []
    const t = setup([{ steps: [{ do: 'click', id: 1, say: 'First' }, { do: 'click', id: 2, say: 'Second' }] }, done], [view(button(1, 'One'), button(2, 'Two'))], { heard: () => words.splice(0) })
    t.act.mockImplementationOnce(async () => { words = ['Not Two, Three']; return { how: 'press' } })
    await drive('Go', t.deps, new AbortController().signal)
    expect(t.turns[1]).toContain('the first 1 were done. Not done yet: Second')
  })
  it('notices when a field did not take the text', async () => {
    const field: DiaControl = { ...button(1, 'Title'), role: 'text field' }
    const t = setup([{ steps: [{ do: 'type', id: 1, text: 'Review' }, { do: 'click', id: 2 }] }, done], [view(field, button(2, 'Save'))])
    t.act.mockResolvedValueOnce({ how: 'keys', value: 'Draft' } as any)
    await drive('Rename', t.deps, new AbortController().signal)
    expect(t.act).toHaveBeenCalledOnce()
    expect(t.turns[1]).toContain('It now shows "Draft"')
  })
  it('scrolls to words by itself', async () => {
    const page = (n: number) => ({ ...view(button(1, 'Back'), button(2, `Invoice ${n}`)), text: [`Page ${n}`] })
    const t = setup([{ steps: [{ do: 'find', text: 'Invoice 31' }] }, done], [page(317), page(20), page(31)])
    await drive('Find it', t.deps, new AbortController().signal)
    expect(t.act).toHaveBeenCalledTimes(2)
    expect(t.turns[1]).toContain('"Invoice 31" is showing now')
  })
  it('stays in its own app when the user goes to another', async () => {
    const mail = view(button(1, 'Reply')), other = { ...view(button(1, 'Play')), app: 'Music', pid: 9 }
    let calls = 0
    const t = setup([{ steps: [{ do: 'wait' }] }, done], [mail])
    t.deps.hand.look = async (pid) => (pid === 7 ? mail : calls++ ? other : mail)
    await drive('Reply', t.deps, new AbortController().signal)
    expect(t.turns[1]).toContain('Your task is still in Mail')
    expect(t.turns[1]).not.toContain('Play')
  }, 20_000)
  it('gives up on a model that does not answer', async () => {
    const t = setup([], [view(button(1, 'One'))], { patience: 20 })
    t.deps.pilot.turn = vi.fn(({ signal }) => new Promise<string>((_, no) => signal.addEventListener('abort', () => no(Error('Stopped.')))))
    expect((await drive('Go', t.deps, new AbortController().signal)).say).toContain('not answering')
    expect(t.deps.pilot.turn).toHaveBeenCalledTimes(2)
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
