import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { RelayDb } from '../src/core/db'
import { oldFirst, pastTasks, Trials, type TrialHost } from '../src/core/trials'
import { failed } from '../src/core/turn-guard'
import { costLine, trialSummary, type Trial } from '../src/shared/trial'

const usage = { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }
const model = (id: string, engine: string, tier = 'mid') => ({ id, engine, tier, label: id }) as never
function make(over: Partial<TrialHost> = {}) {
  const db = new RelayDb(join(mkdtempSync(join(tmpdir(), 'trial-')), 'relay.db'))
  const chat = (ask: string, meta: object = {}, asked: object | null = null) => {
    const s = db.createSession({ projectId: null, title: ask.slice(0, 20), engine: 'claude', model: 'sonnet', effort: 'medium', mode: 'off' } as never)
    const m = db.addMessage({ sessionId: s.id, role: 'user', content: ask, meta: asked as never })
    db.addMessage({ sessionId: s.id, role: 'assistant', content: `old: ${ask}`, meta: { engine: 'claude', model: 'sonnet', path: 'direct', usage, streaming: false, endedAt: Date.now() + 2000, ...meta } })
    return { s, m }
  }
  const ok = (text: string, structured: unknown = null) => ({ ...failed(''), ok: true, error: null, text, structured, usage })
  const host: TrialHost = {
    db: () => db, models: () => [model('sonnet', 'claude'), model('opus', 'claude', 'heavy'), model('sol', 'codex')], available: () => true, perPercent: () => ({ claude: 1000, codex: 1000 }),
    pick: (e) => model(e === 'claude' ? 'sonnet' : 'sol', e), again: vi.fn(async () => ok('new answer')),
    judge: vi.fn(async (_m, prompt: string) => ok('', { better: /Second answer \(B\):\nnew answer/.test(prompt) ? 'B' : 'A', why: 'the first answer is clearer' })),
    skillEngine: async (x) => x === '/tidy' ? 'claude' : null, changed: () => undefined, ...over
  }
  return { db, chat, host, trials: new Trials(host), ok }
}
const finish = (t: Trials) => vi.waitFor(() => { const x = t.list()[0]!; expect(x.state).not.toBe('running'); return x })

it('offers only opening questions that changed nothing', () => {
  const { db, chat } = make()
  const good = chat('How do refunds work in our shop?')
  chat('Too short'); chat('/tidy this folder for me please'); chat('What is in this picture here?', {}, { images: 1 }); chat('This one failed when it ran', { error: 'x' })
  const wrote = chat('Rename the button in the header')
  db.addEvent({ sessionId: wrote.s.id, id: crypto.randomUUID(), at: Date.now(), subtaskId: null, kind: 'tool_call', payload: { id: 'a', tool: 'Edit', input: {} } } as never)
  const read = chat('Read the notes and sum them up')
  db.addEvent({ sessionId: read.s.id, id: crypto.randomUUID(), at: Date.now(), subtaskId: null, kind: 'tool_call', payload: { id: 'b', tool: 'Read', input: {} } } as never)
  expect(pastTasks(db).map((t) => t.id).sort()).toEqual([good.m.id, read.m.id].sort())
})

it('asks again, compares blind, and never sends anything before a press', async () => {
  const { chat, trials, host } = make()
  const ids = ['How do refunds work in our shop?', 'Explain what a closure is to me', 'Which plan is the cheapest one?'].map((a) => chat(a).m.id)
  const cost = await trials.cost({ taskIds: ids, model: 'opus', skill: null })
  expect(cost.runs).toBe(3)
  expect(cost.plans.map((p) => p.engine).sort()).toEqual(['claude', 'codex'])
  expect(host.again).not.toHaveBeenCalled(); expect(host.judge).not.toHaveBeenCalled()
  await trials.start({ taskIds: ids, model: 'opus', skill: null })
  await expect(trials.start({ taskIds: ids, model: 'opus', skill: null })).rejects.toThrow('running already')
  const t = await finish(trials)
  expect(t.judge).toBe('sol')
  expect(t.tasks.map((x) => x.better)).toEqual(['new', 'new', 'new'])
  for (const x of t.tasks) expect(x.why).toBe(oldFirst(x.id) ? 'The earlier answer is clearer' : 'The new answer is clearer')
  expect(trials.choose(t.id, t.tasks[0]!.id, 'old').tasks[0]!.mine).toBe('old')
  expect(trialSummary(trials.list()[0]!, 'Opus')).toMatchObject({ title: 'Opus did better', sub: expect.stringContaining('Better on 2, the same on 0, worse on 1') })
})

it('tries a skill on the model that answered before', async () => {
  const { chat, trials, host } = make()
  const id = chat('How do refunds work in our shop?').m.id
  await trials.start({ taskIds: [id], model: null, skill: '/tidy' }); await finish(trials)
  const [, ask, used] = vi.mocked(host.again).mock.calls[0]!
  expect([ask, used.id]).toEqual(['/tidy How do refunds work in our shop?', 'sonnet'])
  await expect(trials.start({ taskIds: [id], model: null, skill: '/gone' })).rejects.toThrow('not there any more')
})

it('ends at a limit, and when it is stopped', async () => {
  const again = vi.fn(async () => ({ ...failed('limit'), limitReached: { resetsAt: null } }))
  const { chat, trials } = make({ again })
  const ids = [chat('How do refunds work in our shop?').m.id, chat('Explain what a closure is to me').m.id]
  await trials.start({ taskIds: ids, model: 'opus', skill: null })
  expect(await finish(trials)).toMatchObject({ state: 'stopped', note: expect.stringContaining('limit'), tasks: [{ state: 'waiting' }, { state: 'waiting' }] })
  expect(again).toHaveBeenCalledTimes(1)
  const slow = make({ again: (_s, _a, _m, signal) => new Promise((r) => signal.addEventListener('abort', () => r({ ...failed('Stopped.'), cancelled: true }))) })
  await slow.trials.start({ taskIds: [slow.chat('How do refunds work in our shop?').m.id], model: 'opus', skill: null })
  slow.trials.stop()
  expect(await finish(slow.trials)).toMatchObject({ state: 'stopped', note: 'You stopped it.' })
})

it('words the cost and small results plainly', () => {
  expect(costLine({ runs: 1, judge: 'x', plans: [{ engine: 'claude', low: 2.2, high: 7 }, { engine: 'codex', low: 0.1, high: 0.4 }] })).toBe('This uses about 2 to 7% of Claude’s and less than 1% of ChatGPT’s 5-hour limits. A guess from what these tasks used before.')
  const task = (usd: number, now: number, better: 'new' | 'same') => ({ id: 'a', ask: 'a', model: 'm', engine: 'claude', at: 0, old: { text: '', seconds: 10, usd }, now: { text: '', seconds: 30, usd: now }, state: 'done', better })
  expect(trialSummary({ state: 'done', tasks: [task(1, 0.4, 'same')] } as unknown as Trial, 'Haiku')).toEqual({ title: 'Haiku did about as well', sub: 'Better on 0, the same on 1, worse on 0, 60% cheaper, 3.0 times as long. 1 task is only a small test, so read the answers too.' })
})
