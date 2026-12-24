import { describe, expect, it } from 'vitest'
import { isOlder, isReady, needs, rows, strongest, type Source } from '../src/shared/sidebar'

const now = 1_800_000_000_000
const day = 24 * 3600e3
const session = (id: string, o: any = {}): any => ({ id, projectId: null, title: id, status: 'idle', pinned: false, archived: false, parentId: null, createdAt: now, updatedAt: now, ...o })
const plan = (id: string, o: any = {}): any => ({ id, sessionId: 's1', title: id, status: 'done', rows: [], createdAt: now, finishedAt: now, ...o })
const ask = (id: string, o: any = {}): any => ({ id, sessionId: 's1', subtaskId: null, engine: 'claude', tool: 'Bash', summary: 'npm test', sideEffect: 'exec', createdAt: now, ...o })
const src = (o: Partial<Source>): Source => ({ projects: [{ id: 'p', name: 'Shop' } as any], sessions: [session('s1', { projectId: 'p' })], plans: {}, approvals: [], now, ...o })
const changed = { tree: {}, diff: { files: [{}], added: 1, removed: 0 } }

describe('needs', () => {
  it('asks a plain question for each kind of waiting work', () => {
    const list = needs(src({ plans: { s1: [plan('Pay', changed), plan('Plan it', { status: 'draft' }), plan('Half', { status: 'paused' }), plan('Broke', { status: 'failed' }), plan('Fine')] } }))
    expect(list.map((n) => n.ask).sort()).toEqual(['Go on with “Half”?', 'Merge “Pay”?', 'Start “Plan it”?', '“Broke” did not finish'])
    expect(list.every((n) => n.from === 'Shop' && n.source === 'projects')).toBe(true)
  })
  it('calls work ready only when merging is all that is left', () => {
    const ready = (plans: any[], approvals: any[] = []) => needs(src({ plans: { s1: plans }, approvals })).map(isReady)
    expect(ready([plan('a', changed)])).toEqual([true])
    expect(ready([plan('a', { ...changed, status: 'failed' })])).toEqual([false])
    expect(ready([plan('a', { status: 'draft' })])).toEqual([false])
    expect(ready([plan('a', { ...changed, race: 'r' }), plan('b', { ...changed, race: 'r' })])).toEqual([false])
    expect(ready([plan('a', changed)], [ask('q', { subtaskId: 'a/1' })])).toEqual([false])
  })
  it('puts permissions first and never lists their thread twice', () => {
    const list = needs(src({ plans: { s1: [plan('Old', { status: 'draft', createdAt: now - 1000 }), plan('t', { status: 'running' })] }, approvals: [ask('a', { subtaskId: 't/1' })] }))
    expect(list.map((n) => n.key)).toEqual(['a:a', 'p:Old:draft'])
  })
  it('lists a race once, and a chat question under its chat', () => {
    const list = needs(src({ sessions: [session('s1', { projectId: 'p' }), session('s2')], plans: { s1: [plan('x', { ...changed, race: 'r' }), plan('y', { ...changed, race: 'r' })] }, approvals: [ask('q', { sessionId: 's2', questions: [{ question: 'Which year?' }] })] }))
    expect(list.map((n) => [n.ask, n.from, n.plans.length])).toEqual([['Which year?', 's2', 0], ['Pick one try at “x”', 'Shop', 2]])
  })
  it('knows Dia, reviews, an hour off, and the three days', () => {
    const reviews = [{ id: 'r', number: 42, repo: 'a', title: 'Fix', at: now, comments: [{ id: 'c', file: 'f', line: 1, title: 't' }] }, { id: 'old', number: 1, repo: 'a', title: 'Old', at: now - 4 * day, comments: [{ id: 'c', file: 'f', line: 1, title: 't' }] }]
    const o = src({ sessions: [session('s1', { title: 'Dia · Book a room' })], approvals: [ask('a')], reviews })
    expect(needs(o).map((n) => [n.source, n.from, n.ask])).toEqual([['dia', 'Dia', 'Let Claude run a command?'], ['review', 'Fix', 'Send 1 comment on #42?']])
    expect(needs({ ...o, later: { 'a:a': now + 1 } }).map((n) => n.source)).toEqual(['review'])
    expect(needs({ ...o, later: { 'a:a': now - 1 } })).toHaveLength(2)
  })
  it('asks about a side chat inside its parent chat', () => {
    expect(needs(src({ sessions: [session('s1'), session('side', { parentId: 's1' })], approvals: [ask('a', { sessionId: 'side' })] }))[0]!.sessionId).toBe('s1')
  })
})

describe('rows', () => {
  it('shows threads in place of their chat, with a state each', () => {
    const list = rows(src({ sessions: [session('s1', { projectId: 'p' }), session('s2', { status: 'running' }), session('s3'), session('s4', { parentId: 's3' })], unread: ['s3'], plans: { s1: [plan('a', { status: 'running' }), plan('b', { resolvedAt: now })] } }))
    expect(Object.fromEntries(list.map((r) => [r.id, r.state]))).toEqual({ a: 'work', s2: 'work', s3: 'new' })
    expect(strongest(list)).toBe('work')
  })
  it('moves only quiet, unpinned chats to older after three days', () => {
    const old = now - 4 * day
    const list = rows(src({ sessions: [session('quiet', { updatedAt: old }), session('pin', { updatedAt: old, pinned: true }), session('unread', { updatedAt: old }), session('busy', { updatedAt: old, status: 'running' }), session('today')], unread: ['unread'] }))
    expect(list.filter((r) => isOlder(r, now)).map((r) => r.id)).toEqual(['quiet'])
  })
})
