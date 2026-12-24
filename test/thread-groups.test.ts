import { describe, expect, it } from 'vitest'
import { age, madeFiles, threadGroups } from '../src/renderer/src/river/threads'
import { threadGroup } from '../src/shared/threadState'

const now = 10 * 24 * 3600e3
const plan = (id: string, over: object = {}) => ({ id, sessionId: 's', title: id, status: 'done', rows: [{ id: 'r', title: id, status: 'done', finishedAt: now - 1000, resultSummary: `**${id}** is finished\nmore`, assignment: { engine: 'claude', model: 'x' } }], createdAt: now - 5000, finishedAt: now - 1000, ...over }) as any
const list = (plans: any[], over: object = {}) => threadGroups({ plans, approvals: [], now, unread: () => false, ...over })
const ids = (rows: { plan: { id: string } }[]) => rows.map((r) => r.plan.id)
const tree = { root: '/r', sub: '', path: '/copy', base: 'b' }
const diff = (...files: string[]) => ({ files: files.map((path) => ({ path, status: 'added' })) })

describe('thread groups', () => {
  it('sorts every state into one of four groups', () => {
    const got = list([
      plan('ask', { status: 'draft' }), plan('busy', { status: 'running' }), plan('answered'), plan('stopped', { status: 'cancelled' }), plan('next', { status: 'draft', after: 'busy' }),
      plan('old', { createdAt: 0, finishedAt: 1, rows: [] }), plan('merged', { mergedAt: now }), plan('closed', { status: 'draft', resolvedAt: now }), plan('unmerged', { tree, diff: diff('a.ts') })
    ])
    expect(ids(got.need).sort()).toEqual(['ask', 'unmerged'])
    expect(ids(got.work)).toEqual(['busy'])
    expect(ids(got.idle).sort()).toEqual(['answered', 'next', 'old', 'stopped'])
    expect(ids(got.done).sort()).toEqual(['closed', 'merged'])
  })
  it('asks even when the thread was resolved', () => {
    expect(threadGroup(plan('a', { resolvedAt: now }), [{ sessionId: 's', subtaskId: 'a/r' }] as any, now)).toBe('need')
  })
  it('lists two tries of a race once', () => {
    expect(list([plan('a', { race: 'x' }), plan('b', { race: 'x' })]).idle).toHaveLength(1)
  })
  it('says what came of it in plain text', () => {
    expect(list([plan('a')]).idle[0].line).toBe('a is finished')
    expect(list([plan('a', { mergedAt: now })]).done[0].line).toBe('Merged. a is finished')
  })
  it('finds threads by words and files, and filters them', () => {
    const plans = [plan('coupon', { diff: diff('money.ts') }), plan('report', { diff: diff('sales.pdf') }), plan('news')]
    expect(ids(list(plans, { query: 'MONEY' }).idle)).toEqual(['coupon'])
    expect(ids(list(plans, { query: 'report finished' }).idle)).toEqual(['report'])
    expect(ids(list(plans, { sift: 'files' }).idle)).toEqual(['report'])
    expect(ids(list(plans, { sift: 'unread', unread: (id: string) => id === 'news' }).idle)).toEqual(['news'])
    expect(list(plans, { sift: 'codex' }).idle).toEqual([])
  })
  it('points at the thread copy of a file until it is merged', () => {
    const p = plan('a', { workspace: '/r', tree, diff: diff('docs/x.md', 'x.ts') })
    expect(madeFiles(p).map((f) => f.path)).toEqual(['/copy/docs/x.md'])
    expect(madeFiles({ ...p, mergedAt: now }).map((f) => f.path)).toEqual(['/r/docs/x.md'])
    expect(madeFiles(plan('b', { diff: { files: [{ path: 'x.md', status: 'deleted' }] } }))).toEqual([])
  })
  it('writes short ages', () => {
    expect([0, 5, 90, 3000].map((m) => age(now - m * 60e3, now))).toEqual(['now', '5m', '1h', '2d'])
  })
})
