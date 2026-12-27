import { expect, it, vi } from 'vitest'
import type { Pilot } from '../src/core/dia/pilot'
import { recap, Sessions } from '../src/core/dia/sessions'

const tick = () => new Promise((r) => setTimeout(r, 1))
function setup() {
  const made: { n: number; turns: string[]; closed: boolean; ready: () => void; fail: () => void }[] = []
  let busy = false
  const swapped = vi.fn()
  const open = () => new Promise<Pilot>((resolve, reject) => {
    const m = { n: made.length, turns: [] as string[], closed: false, fail: () => reject(Error('offline')), ready: () => resolve({ engine: 'codex', model: 'test', turn: async ({ text }) => { m.turns.push(text); return '' }, close: () => { m.closed = true } }) }
    made.push(m)
  })
  const s = new Sessions(() => !busy, swapped)
  const say = async (text: string) => { await (await s.get('a', open)).turn({ text, signal: new AbortController().signal }) }
  return { s, made, open, say, swapped, busy: (on: boolean) => { busy = on } }
}

it('gives every task a new session, and never makes a quick one wait for it', async () => {
  const t = setup()
  const first = t.say('one')
  t.made[0].ready()
  await first
  t.s.renew()
  await t.say('two')
  expect(t.made[0].turns).toEqual(['one', 'two'])
  t.made[1].ready()
  await tick()
  await t.say('three')
  expect(t.made[1].turns).toEqual(['three'])
  expect(t.made.map((m) => m.closed)).toEqual([true, false])
  expect(t.s.used).toBe(1)
})

it('never swaps the session under a running task, and does so when it ends', async () => {
  const t = setup()
  const first = t.say('one')
  t.made[0].ready()
  await first
  t.s.renew()
  t.busy(true)
  t.made[1].ready()
  await tick()
  await t.say('two')
  expect(t.made[0].turns).toEqual(['one', 'two'])
  t.busy(false)
  t.s.renew()
  await t.say('three')
  expect(t.made[1].turns).toEqual(['three'])
  expect(t.made).toHaveLength(2)
})

it('keeps the old session when no new one can be opened, and tries again later', async () => {
  const t = setup()
  const first = t.say('one')
  t.made[0].ready()
  await first
  t.s.renew()
  t.made[1].fail()
  await tick()
  await t.say('two')
  expect(t.made[0].turns).toEqual(['one', 'two'])
  t.s.renew()
  t.made[2].ready()
  await tick()
  await t.say('three')
  expect(t.made[2].turns).toEqual(['three'])
})

it('drops a broken session at once', async () => {
  const t = setup()
  const first = t.say('one')
  t.made[0].ready()
  await first
  t.s.renew(true)
  await tick()
  expect(t.made[0].closed).toBe(true)
  t.made[1].fail()
  await tick()
  const again = t.say('two')
  t.made[2].ready()
  await again
  expect(t.made[2].turns).toEqual(['two'])
})

it('closes everything, also a session that is still opening', async () => {
  const t = setup()
  const first = t.say('one')
  t.made[0].ready()
  await first
  t.s.renew()
  t.s.close()
  t.made[1].ready()
  await tick()
  expect(t.made.map((m) => m.closed)).toEqual([true, true])
  expect(t.s.current).toBeUndefined()
})

it('remembers only the last few tasks, in short', () => {
  expect(recap([])).toBe('')
  const text = recap([1, 2, 3, 4, 5].map((n) => ({ task: `Task ${n}`, say: 'x'.repeat(900), ok: n !== 5 })))
  expect(text).not.toContain('Task 1')
  expect(text).toContain('"Task 5": not finished. ')
  expect(text.length).toBeLessThan(1700)
})
