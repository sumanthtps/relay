import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseClaudeLine } from '../src/core/claude/engine'
import { RelayDb } from '../src/core/db'
import { localModelName } from '../src/shared/localModels'

import { addSpend, dollars, noSpend, spendOf, usdFor } from '../src/shared/prices'

const LOCAL = 'ollama:qwen2.5-coder:3b'
const t = (input = 0, cacheRead = 0, cacheWrite = 0, cacheWriteLong = 0, output = 0) => ({ input, cacheRead, cacheWrite, cacheWriteLong, output })

it('prices each kind of token on its own', () => {
  expect(usdFor('claude', 'opus', t(1e6))).toBeCloseTo(4)
  expect(usdFor('claude', 'opus', t(0, 1e6))).toBeCloseTo(0.2)
  expect(usdFor('claude', 'opus', t(0, 0, 1e6, 4e5))).toBeCloseTo(0.6 * 5 + 0.4 * 8)
  expect(usdFor('claude', 'sonnet', t(0, 0, 1e6, 1e6, 1e6))).toBeCloseTo(14)
  expect(usdFor('codex', 'gpt-6.2-sol', t(1e6, 1e6, 0, 0, 1e6))).toBeCloseTo(12.1)
})

it('never guesses a price, and local models are free', () => {
  expect(usdFor('codex', 'gpt-9-new', t(1e6))).toBeNull()
  expect(usdFor('codex', 'constructor', t(1e6))).toBeNull()
  expect(usdFor('ollama', 'anything', t(1e6))).toBe(0)
  const s = addSpend(noSpend(), 'codex', 'gpt-9-new', t(5))
  expect(dollars(s)).toBe('No price')
  expect(dollars(addSpend(s, 'claude', 'opus', t(1e6)))).toBe('$4.00+')
  expect(dollars(addSpend(noSpend(), 'codex', 'gpt-6-luna', t(100)))).toBe('<$0.01')
  expect(dollars(noSpend())).toBe('$0.00')
})

it('reads how much Claude saved to the longer cache', () => {
  const [ev] = parseClaudeLine({ type: 'result', subtype: 'success', session_id: 's', usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 30, cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 } } }) as any
  expect(ev.usage).toMatchObject({ cacheWriteTokens: 30, cacheWriteLongTokens: 20 })
})

it('groups usage by thread, with retries on the same thread', () => {
  const db = new RelayDb(join(mkdtempSync(join(tmpdir(), 'spend-')), 'relay.db'))
  const add = (subtaskId: string | null, projectId = 'p') => db.addUsage({ sessionId: 's', projectId, subtaskId, kind: null, engine: 'claude', model: 'opus', tier: 'heavy', input: 10, output: 1, cacheRead: 0, cacheWrite: 4, cacheWriteLong: 3, heavyEq: 1, role: 'worker' })
  add('t1/r1'); add('t1/r1/retry1'); add(null); add('review-first'); add('t9/r1', 'other')
  const rows = db.usageRows(0, { projectId: 'p' })
  expect(rows.map((r) => [r.planId, r.tokens.input, r.tokens.cacheWriteLong]).sort()).toEqual([['t1', 20, 6], [null, 20, 6]].sort())
})

it('prices one answer, and a model on this Mac at nothing', () => {
  const u = { inputTokens: 1e6, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  expect(dollars(spendOf('sonnet', u))).toBe('$2.00')
  expect(localModelName(LOCAL)).toBeTruthy()
  expect(dollars(spendOf(LOCAL, u))).toBe('$0.00')
})
