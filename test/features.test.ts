import { describe, it, expect } from 'vitest'
import { parsePrUrl, changedLines, parseFindings, trimDiff, reviewBody } from '../src/core/review'
import { applyBlock, parseImport, BLOCK_START, searchHistory, keywords } from '../src/core/memory'
import { nextRunAt } from '../src/core/relay'
import { parseDiff, prefixDiffPaths, splitDiffByFile } from '../src/shared/reviewDiff'

const DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,3 +10,4 @@ fn
 keep
-old
+new1
+new2
 tail
`

describe('PR review helpers', () => {
  it('finds PR links in text', () => {
    expect(parsePrUrl('please review https://github.com/acme/app/pull/128 thanks')).toEqual({ owner: 'acme', repo: 'app', number: 128, url: 'https://github.com/acme/app/pull/128' })
    expect(parsePrUrl('https://github.com/acme/app/issues/3')).toBeNull()
  })
  it('maps new-side line numbers so only valid lines get inline comments', () => {
    const m = changedLines(DIFF)
    expect([...m.get('src/a.ts')!]).toEqual([10, 11, 12, 13])
  })
  it('opens and anchors quoted paths with spaces and UTF-8 names, even in multi-PR reviews', () => {
    const original = DIFF.replaceAll(/([ab])\/src\/a.ts/g, (_match, side: string) =>
      '"' + side + '/src/caf\\303\\251 with spaces.ts"')
    const path = 'src/café with spaces.ts'
    expect(splitDiffByFile(original)[0]?.path).toBe(path)
    expect(changedLines(original).get(path)).toEqual(new Set([10, 11, 12, 13]))
    const tagged = prefixDiffPaths(original, 'shop#9')
    expect(splitDiffByFile(tagged)[0]?.path).toBe('shop#9/' + path)
    expect(parseDiff(tagged).get('shop#9/' + path)?.[0]?.find((line) => line.n === 11)?.text).toBe('new1')
  })
  it('parses and cleans findings', () => {
    const r = parseFindings('```json\n{"summary":"ok","findings":[{"file":"src/a.ts","line":11,"severity":"high","title":"Bug","detail":"d","suggestion":null},{"file":"x","line":"7","severity":"weird","title":"T","detail":""}]}\n```')
    expect(r.summary).toBe('ok')
    expect(r.findings[0]).toMatchObject({ file: 'src/a.ts', line: 11, severity: 'high' })
    expect(r.findings[1]).toMatchObject({ line: null, severity: 'low' })
  })
  it('trims very large diffs per file', () => {
    const big = DIFF + 'diff --git a/b b/b\n' + '+x\n'.repeat(80000)
    const t = trimDiff(big, 5000)
    expect(t.truncated).toBe(true)
    expect(t.text).toContain('left out')
  })
  it('lists findings that cannot be inline in the review body', () => {
    expect(reviewBody('s', [], [{ file: 'f', line: 99, severity: 'low', title: 'T', detail: 'D' }])).toContain('f:99')
  })
})

describe('memory and instructions', () => {
  it('writes and replaces a marked block without touching the rest', () => {
    const once = applyBlock('# Mine\nkeep me\n', 'be brief')
    expect(once).toContain('keep me')
    expect(once).toContain(BLOCK_START)
    const twice = applyBlock(once, 'be very brief')
    expect(twice.match(new RegExp(BLOCK_START, 'g'))!.length).toBe(1)
    expect(twice).toContain('be very brief')
    expect(applyBlock(twice, '')).toBe('# Mine\nkeep me\n')
  })
  it('imports one fact per line', () => {
    expect(parseImport('- Likes terse replies\n2. Uses TypeScript\n\nok')).toEqual(['Likes terse replies', 'Uses TypeScript'])
  })
  it('finds related past messages', () => {
    const msgs = [
      { id: '1', sessionId: 'a', role: 'user' as const, content: 'set up the postgres migration for billing', meta: null, createdAt: 1 },
      { id: '2', sessionId: 'a', role: 'user' as const, content: 'lunch plans', meta: null, createdAt: 2 }
    ]
    expect(keywords('the postgres billing migration')).toEqual(['postgres', 'billing', 'migration'])
    expect(searchHistory('fix the billing migration', msgs).map((m) => m.id)).toEqual(['1'])
  })
})

describe('schedules', () => {
  it('computes the next run', () => {
    const from = new Date('2026-12-14T10:30:00').getTime()
    expect(new Date(nextRunAt({ every: 'daily', time: '09:00' }, from)).getDate()).toBe(15)
    expect(new Date(nextRunAt({ every: 'daily', time: '11:00' }, from)).getHours()).toBe(11)
    expect(new Date(nextRunAt({ every: 'hourly', time: '00:15' }, from)).getHours()).toBe(11)
    const fri = new Date('2026-12-18T10:00:00').getTime()
    expect(new Date(nextRunAt({ every: 'weekdays', time: '09:00' }, fri)).getDay()).toBe(1)
  })
})

describe('thread routing', async () => {
  const { matchThread } = await import('../src/core/planner')
  const now = Date.now()
  const threads = [
    { id: 'a', title: 'Fix the login bug in auth.ts', goal: 'Fix the login bug in auth.ts', status: 'done', createdAt: now - 3600_000 * 3 },
    { id: 'b', title: 'Add dark mode to settings page', goal: 'Add dark mode', status: 'done', createdAt: now - 60_000 }
  ]
  it('routes by shared words and file names', () => {
    expect(matchThread('the login bug still happens in auth.ts on refresh', threads, now)?.id).toBe('a')
  })
  it('routes continuation phrases to the latest thread', () => {
    expect(matchThread('also make the toggle remember the choice', threads, now)?.id).toBe('b')
  })
  it('starts new work otherwise', () => {
    expect(matchThread('write a release note for v2', threads, now)).toBeNull()
  })
})

it('enforces provider capacity and a writer lock across plans, without blocking other reads', async () => {
  const { WorkerQueue } = await import('../src/core/scheduler')
  const queue = new WorkerQueue(() => 1)
  const controller = new AbortController()
  const first = await queue.acquire('claude', '/work', controller.signal)
  const second = queue.acquire('codex', '/work', controller.signal)
  const read = await queue.acquire('codex', null, controller.signal)
  const cancellation = new AbortController()
  const queued = queue.acquire('claude', null, cancellation.signal)
  cancellation.abort()
  expect(await queued).toBeNull()
  let started = false
  void second.then(() => { started = true })
  first!()
  await Promise.resolve()
  expect(started).toBe(false)
  read!()
  const release = await second
  expect(started).toBe(true)
  release!()
})

it('reads compressed Codex history, successful Claude writes and deduplicates by provider', async () => {
  const { scanArtifacts, mergeArtifacts } = await import('../src/core/artifacts')
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { zstdCompressSync } = await import('node:zlib')
  const home = mkdtempSync(join(tmpdir(), 'relay-artifacts-'))
  try {
    const root = join(home, '.codex/sessions')
    const claude = join(home, '.claude/projects/demo')
    for (const dir of [root, claude]) mkdirSync(dir, { recursive: true })
    const codex = [{ type: 'session_meta', payload: { cwd: home, id: 'abc' } },
      { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'FileChange', changes: { 'test.ts': { type: 'update', unified_diff: '+ok' } } } } }]
    writeFileSync(join(root, 'test.jsonl.zst'), zstdCompressSync(Buffer.from(codex.map((o) => JSON.stringify(o)).join('\n'))))
    writeFileSync(join(claude, 'a.jsonl'), JSON.stringify({ cwd: home, toolUseResult: { filePath: 'test.ts' } }))
    const result = await scanArtifacts(home)
    expect(result.skipped).toBe(0)
    expect(mergeArtifacts([...result.items, ...result.items])).toHaveLength(2)
    expect(result.items.find((i) => i.engine === 'codex')).toMatchObject({ path: join(home, 'test.ts'), diff: '+ok' })
  } finally { rmSync(home, { recursive: true, force: true }) }
})

import { safeOverrides } from '../src/core/relay'
import { it as it2, expect as expect2 } from 'vitest'
it2('never uses the test echo CLIs outside tests', () => {
  expect2(safeOverrides({ claudePathOverride: '/x/test/fakes/fake-claude.mjs', codexPathOverride: '/opt/codex' }, {})).toEqual({ claude: null, codex: '/opt/codex' })
  expect2(safeOverrides({ claudePathOverride: '/x/test/fakes/fake-claude.mjs' }, { RELAY_DATA_DIR: '/tmp/x' }).claude).toBe('/x/test/fakes/fake-claude.mjs')
})
