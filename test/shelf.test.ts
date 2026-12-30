import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { copyInto, findInside, firstWords, readLast, saveLast, stories, withState } from '../src/core/shelf'
import { nextRunAt, repeats, runsBetween } from '../src/shared/schedule'
import { collapse, dayCounts, lineWith, put, readShelves } from '../src/shared/shelf'
import type { ArtifactItem } from '../src/shared/types'

const dir = mkdtempSync(join(tmpdir(), 'shelf-unit-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const item = (o: Partial<ArtifactItem>): ArtifactItem => ({ id: 'a', engine: 'claude', path: '/w/plan.md', sessionId: 's1', sessionTitle: 'One', kind: 'file', at: 1, diff: null, ...o })

it('makes one cover of a file that both tools worked on, with every chat in its story', () => {
  const both = [item({}), item({ id: 'b', engine: 'codex', sessionId: 's2', at: 5, diff: '+x' })]
  const [file, ...rest] = collapse(both)
  expect(rest).toEqual([])
  expect(file).toMatchObject({ engine: 'codex', engines: ['codex', 'claude'], at: 5, finished: true })
  expect(file!.story.map((t) => t.sessionId)).toEqual(['s2', 's1'])
})

it('leaves out the native copy of a chat Thunder already lists', () => {
  const story = stories([item({}), item({ native: true, sessionId: 'n1', at: 3 }), item({ native: true, sessionId: 'n2', at: 2 })], new Set(['n1']))
  expect(story.get('/w/plan.md')!.map((t) => t.sessionId)).toEqual(['n2', 's1'])
})

it('says which files are gone', () => {
  const path = join(dir, 'here.md')
  writeFileSync(path, 'hello')
  expect(withState([item({ path }), item({ path: join(dir, 'nowhere.md') })], new Map()).map((f) => [f.gone, f.size])).toEqual([[false, 5], [true, undefined]])
})

it('names the repository a file is in', () => {
  mkdirSync(join(dir, 'kites/.git'), { recursive: true }); mkdirSync(join(dir, 'kites/src/core'), { recursive: true })
  expect(withState([item({ path: join(dir, 'kites/src/core/a.ts') }), item({ path: join(dir, 'loose.ts') })], new Map()).map((f) => f.repo)).toEqual(['kites', undefined])
})

it('remembers the last look without the changes in it', async () => {
  expect(await readLast(dir)).toEqual([])
  await saveLast(dir, [item({ diff: '+secret' })])
  expect(await readLast(dir)).toEqual([item({ diff: null })])
  writeFileSync(join(dir, 'shelf-last.json'), '{"broken')
  expect(await readLast(dir)).toEqual([])
})

it('finds words inside files, but never opens one that can hold keys', async () => {
  const at = (name: string, text: string) => { writeFileSync(join(dir, name), text); return join(dir, name) }
  const paths = [at('a.md', 'First\nThe Red  kite flew'), at('b.ts', 'const kite = 1'), at('.env', 'RED=kite'), at('id_rsa', 'red kite'), at('c.txt', 'red \0 kite'), join(dir, 'missing.md'), dir]
  expect(await findInside(['red', 'KITE'], paths)).toEqual({ [paths[0]!]: 'The Red kite flew' })
  expect(await findInside([], paths)).toEqual({})
  expect(await findInside(['kite'], paths, () => false)).toEqual({})
  expect(await firstWords(paths[2]!)).toBeNull()
  expect(await firstWords(paths[1]!)).toBe('const kite = 1')
})

it('cuts a long line around the word', () => {
  const line = lineWith(`${'a '.repeat(100)}needle${' b'.repeat(200)}`, ['needle'])!
  expect(line).toMatch(/^….*needle.*…$/)
  expect(line.length).toBeLessThan(145)
  expect(lineWith('one two', ['one', 'three'])).toBeNull()
})

it('copies without writing over a file', async () => {
  const from = join(dir, 'x.csv'), to = join(dir, 'to')
  writeFileSync(from, 'new'); mkdirSync(to); writeFileSync(join(to, 'x.csv'), 'old')
  expect(await copyInto([from, join(dir, 'no.csv')], to)).toEqual({ copied: 1, missed: [join(dir, 'no.csv')] })
  expect(readFileSync(join(to, 'x.csv'), 'utf8')).toBe('old')
  expect(readFileSync(join(to, 'x 2.csv'), 'utf8')).toBe('new')
})

it('reads stored shelves whatever is in them', () => {
  expect(readShelves(null)).toEqual({ kept: [], shelves: [] })
  expect(readShelves({ kept: ['/a', '/a', 3, 'b'], shelves: [{ id: '1', name: ' Launch ', paths: ['/a'] }, { id: '1', name: 'Twice' }, { id: '2', name: '' }, null] }))
    .toEqual({ kept: ['/a'], shelves: [{ id: '1', name: 'Launch', paths: ['/a'] }] })
  expect(put(['/a'], ['/a', '/b'], true)).toEqual(['/a', '/b'])
  expect(put(['/a', '/b'], ['/a'], false)).toEqual(['/b'])
})

it('counts days, today last', () => {
  const now = new Date(2026, 2, 30, 15).getTime(), days = dayCounts([now, now - 3600e3, new Date(2026, 2, 28, 23).getTime()], now, 5)
  expect(days.map((d) => d.n)).toEqual([0, 0, 1, 0, 2])
})

it('runs a weekly task on its day', () => {
  const friday = { every: 'weekly', day: 5, time: '17:00' } as const
  const before = new Date(2026, 11, 25, 16).getTime(), first = nextRunAt(friday, before)
  expect(new Date(first).getDate()).toBe(25)
  expect(new Date(nextRunAt(friday, first)).getDate()).toBe(1)
  expect(new Date(nextRunAt({ every: 'weekly', day: 0, time: '09:00' }, before)).getDay()).toBe(0)
  expect(repeats(friday)).toBe('Fridays at 17:00')
  expect(runsBetween({ every: 'hourly', time: '00:10' }, before, before + 86400e3)).toHaveLength(24)
})
