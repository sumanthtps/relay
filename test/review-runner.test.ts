import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeReviewer } from '../src/core/codereview-runner'
import type { Relay } from '../src/core/relay'
import * as github from '../src/core/review'
import * as history from '../src/core/reviewHistory'
import * as review from '../src/core/codereview'

const url = 'https://github.com/team/shop/pull/24'
const diff = 'diff --git a/web/price.ts b/web/price.ts\n--- a/web/price.ts\n+++ b/web/price.ts\n@@ -1 +1 @@\n-old\n+new'
const info = { title: 'Prices', url, body: '', headRefName: 'cart', baseRefName: 'main', additions: 1, deletions: 1, changedFiles: 1, author: 'pat', headRefOid: 'commit' }

function fixture() {
  const storage = new Map<string, unknown>()
  const prompts: string[] = []
  const relay = {
    db: {
      kvGet: (key: string) => structuredClone(storage.get(key)),
      kvSet: (key: string, value: unknown) => storage.set(key, structuredClone(value)),
      kvDelete: (key: string) => storage.delete(key)
    },
    emit: vi.fn(),
    catalog: () => [],
    oneShot: async ({ prompt }: { prompt: string }) => {
      prompts.push(prompt)
      return { ok: true, structured: { summary: 'Reviewed', findings: [{ file: 'web/price.ts', line: 1, title: 'Round once', detail: 'Check cents', severity: 'medium', reviewers: ['sonnet'] }] } }
    }
  }
  vi.spyOn(github, 'fetchPr').mockResolvedValue({ info, diff })
  const lookup = vi.spyOn(history, 'reviewHistory').mockResolvedValue({ text: 'Past feedback goes here', report: { lookups: [], sources: [] } })
  const reviewer = new CodeReviewer(relay as unknown as Relay)
  reviewer.setConfig({ reviewers: [{ model: 'sonnet', effort: 'low' }], instructions: 'Prefer examples', memories: [{ id: '1', text: 'Amounts use cents', scope: 'team/shop', on: true }] })
  return { reviewer, lookup, prompts }
}

afterEach(() => vi.restoreAllMocks())

describe('review delivery', () => {
  it('includes repo history and review memory before the first reviewer, and can disable history independently', async () => {
    const { reviewer, lookup, prompts } = fixture()
    const r = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(r.id)?.status).toBe('done'))
    expect(prompts[0]).toContain('Prefer examples')
    expect(prompts[0]).toContain('Amounts use cents')
    expect(prompts[0]).toContain('Past feedback goes here')
    expect(reviewer.get(r.id)?.consolidator).toBeNull()
    reviewer.setConfig({ useHistory: false })
    const next = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(next.id)?.status).toBe('done'))
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(prompts[1]).not.toContain('Past feedback goes here')
    expect(prompts[1]).toContain('Amounts use cents')
  })

  it('blocks stale selections and excludes resolved comments from publishing', async () => {
    const { reviewer } = fixture()
    const post = vi.spyOn(review, 'publishReview').mockResolvedValue('posted')
    const r = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(r.id)?.status).toBe('done'))
    const c = reviewer.get(r.id)!.comments[0]!
    reviewer.resolve(r.id, c.id, true)
    await expect(reviewer.publishAll(r.id, 'COMMENT', [c.id])).rejects.toThrow('selection changed')
    expect(post).not.toHaveBeenCalled()
    reviewer.resolve(r.id, c.id, false)
    await reviewer.publishAll(r.id, 'COMMENT', [c.id], 'My summary')
    expect(post).toHaveBeenCalledWith(expect.anything(), 'commit', diff, 'My summary', [expect.objectContaining({ id: c.id })], 'COMMENT')
  })

  it('does not restore a review deleted during a history lookup', async () => {
    const { reviewer, lookup, prompts } = fixture()
    let finish!: () => void
    lookup.mockReturnValue(new Promise((resolve) => { finish = () => resolve({ text: '', report: { lookups: [], sources: [] } }) }))
    const r = await reviewer.start(url)
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled())
    reviewer.delete(r.id)
    finish()
    await new Promise((resolve) => setImmediate(resolve))
    expect(reviewer.list()).toEqual([])
    expect(prompts).toEqual([])
  })
})
