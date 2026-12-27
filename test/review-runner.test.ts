import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeReviewer } from '../src/core/codereview-runner'
import type { Relay } from '../src/core/relay'
import * as github from '../src/core/review'
import * as history from '../src/core/reviewHistory'
import * as review from '../src/core/codereview'
import { githubReviewBody } from '../src/shared/githubReviewMarkdown'

const url = 'https://github.com/team/shop/pull/24'
const diff = 'diff --git a/web/price.ts b/web/price.ts\n--- a/web/price.ts\n+++ b/web/price.ts\n@@ -1 +1 @@\n-old\n+new'
const info = { title: 'Prices', url, body: '', headRefName: 'cart', baseRefName: 'main', additions: 1, deletions: 1, changedFiles: 1, author: 'pat', headRefOid: 'commit' }

function fixture(notePlacements?: (prompt: string) => unknown[]) {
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
      return { ok: true, structured: { summary: 'Reviewed', historyChecks: [{ sourceId: 1, file: 'web/price.ts', check: 'Verify discounted prices' }], findings: [{ file: 'web/price.ts', line: 1, title: 'Round once', detail: 'Check cents', severity: 'medium', reviewers: ['sonnet'] }], notePlacements: notePlacements?.(prompt) } }
    }
  }
  vi.spyOn(github, 'fetchPr').mockResolvedValue({ info, diff })
  vi.spyOn(github, 'pullHead').mockResolvedValue(info.headRefOid)
  vi.spyOn(github, 'ghPath').mockReturnValue(null)
  const lookup = vi.spyOn(history, 'reviewHistory').mockResolvedValue({ text: 'Past feedback goes here', report: { lookups: [], sources: [] } })
  const reviewer = new CodeReviewer(relay as unknown as Relay)
  reviewer.setConfig({ reviewers: [{ model: 'sonnet', effort: 'low' }], instructions: 'Prefer examples', memories: [{ id: '1', text: 'Amounts use cents', scope: 'team/shop', on: true }] })
  return { reviewer, lookup, prompts }
}

afterEach(() => vi.restoreAllMocks())

describe('review delivery', () => {
  it('formats GitHub findings with a priority, intact Markdown and an optional fix section', () => {
    const finding = { file: 'src/parse.ts', line: 17, title: 'Keep quoted values intact', severity: 'medium' as const, detail: 'The parser drops `USER`.', suggestion: 'Add a regression test.' }
    expect(review.commentBody(finding)).toBe('### Keep quoted values intact\n\n🟠 **P2 · Medium**\n\nThe parser drops `USER`.\n\n**Suggested fix**\n\nAdd a regression test.')
    expect(githubReviewBody('Summary', [{ ...finding, suggestion: null }])).toBe('Summary\n\n## Additional findings\n\n### Keep quoted values intact\n\n🟠 **P2 · Medium** · `src/parse.ts:17`\n\nThe parser drops `USER`.')
    expect(review.commentBody({ ...finding, anchor: { side: 'RIGHT', start: 17, end: 17 } })).toBe(finding.detail)
  })

  it('includes repo history and review memory before the first reviewer, and can disable history independently', async () => {
    const { reviewer, lookup, prompts } = fixture()
    const r = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(r.id)?.status).toBe('done'))
    expect(prompts[0]).toContain('Prefer examples')
    expect(prompts[0]).toContain('Amounts use cents')
    expect(prompts[0]).toContain('Past feedback goes here')
    expect(reviewer.get(r.id)?.consolidator?.status).toBe('done')
    expect(prompts[1]).toContain('You check code review findings')
    reviewer.setConfig({ useHistory: false })
    const next = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(next.id)?.status).toBe('done'))
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(prompts[2]).not.toContain('Past feedback goes here')
    expect(prompts[2]).toContain('Amounts use cents')
  })

  it('includes manual comments in reviewer and merge inputs and keeps their wording in the publish draft', async () => {
    const { reviewer, prompts } = fixture()
    const body = 'Please verify the tax rule.\n\nPreserve this **exact wording**.'
    const general = 'Please double-check the updated totals against the invoice.'
    const run = await reviewer.start(url, undefined, { manualComments: [
      { id: 'inline', prUrl: url, path: 'web/price.ts', line: 1, body },
      { id: 'general', prUrl: url, body: general }
    ] })
    await vi.waitFor(() => expect(reviewer.get(run.id)?.status).toBe('done'))
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain('Preserve this **exact wording**.')
    expect(prompts[1]).toContain('Preserve this **exact wording**.')
    const combined = reviewer.get(run.id)!.comments
    const inline = combined.find((c) => c.authored === 'human' && c.line === 1)!
    expect(inline).toMatchObject({
      file: 'web/price.ts', line: 1, detail: body, reviewers: [], published: null
    })
    expect(review.commentBody(inline)).toBe(body)
    const additional = combined.find((c) => c.detail === general)!
    expect(githubReviewBody('Reviewed', [additional])).toBe(`Reviewed\n\n## Reviewer comments\n\n${general}`)
    vi.mocked(github.fetchPr).mockResolvedValue({ info: { ...info, headRefOid: 'new-commit' }, diff })
    const retry = await reviewer.rerun(run.id)
    await vi.waitFor(() => expect(reviewer.get(retry.id)?.status).toBe('done'))
    expect(reviewer.get(retry.id)?.comments.find((c) => c.detail === body)).toMatchObject({ file: 'web/price.ts', line: null, authored: 'human' })
    const submit = vi.spyOn(review, 'publishReview').mockResolvedValue({ url: 'posted', id: null, inlineIds: [] })
    expect(submit).not.toHaveBeenCalled()
    await reviewer.publishAll(run.id, 'COMMENT', combined.map((c) => c.id), 'Reviewed')
    expect(submit.mock.calls[0]?.[4]).toEqual(combined)
  })

  it('drafts text notes on verified lines across related PRs and keeps uncertain notes verbatim', async () => {
    const related = 'https://github.com/team/invoices/pull/7'
    const note = 'Is the new total rounding up?'
    const deletion = 'Can we still use historical invoices?'
    const general = 'Please ask the billing team to review this.'
    const drafted = 'Should `Math.ceil(total)` round the total up for every invoice?'
    const invoiceDiff = 'diff --git a/web/invoice.ts b/web/invoice.ts\n--- a/web/invoice.ts\n+++ b/web/invoice.ts\n@@ -8 +8 @@\n-return historicalTotal\n+return Math.ceil(total)'
    const { reviewer } = fixture((prompt) => {
      if (!prompt.includes('In notePlacements')) return []
      expect(prompt).toContain('+return Math.ceil(total)')
      const notes = JSON.parse(prompt.split('Manual comments (reference data):\n')[1]!.split('\n', 1)[0]!) as { id: string; comment: string }[]
      const id = (text: string) => notes.find((entry) => entry.comment === text)!.id
      return [
        { id: id(note), file: 'invoices#7/web/invoice.ts', line: 8, side: 'RIGHT', code: 'return Math.ceil(total)', body: drafted },
        { id: id(deletion), file: 'invoices#7/web/invoice.ts', line: 8, side: 'LEFT', code: 'return historicalTotal', body: 'How should historical invoices get their original total after removing `historicalTotal`?' },
        { id: id(general), file: 'shop#24/web/price.ts', line: 1, side: 'RIGHT', code: 'wrong code', body: 'Wrong rewrite' }
      ]
    })
    vi.mocked(github.fetchPr).mockImplementation(async (ref) => ref.url === related
      ? { info: { ...info, url: related }, diff: invoiceDiff } : { info, diff })
    const run = await reviewer.startMany([url, related], { manualComments: [note, deletion, general].map((body) => ({ id: body, body })) })
    await vi.waitFor(() => expect(reviewer.get(run.id)?.status).toBe('done'))
    const comments = reviewer.get(run.id)!.comments.filter((c) => c.authored === 'human')
    expect(comments).toMatchObject([
      { originalNote: note, detail: drafted, file: 'invoices#7/web/invoice.ts', line: 8, anchor: { side: 'RIGHT', start: 8, end: 8 }, published: null },
      { originalNote: deletion, file: 'invoices#7/web/invoice.ts', anchor: { side: 'LEFT', start: 8, end: 8 }, published: null },
      { originalNote: general, detail: general, file: 'shop#24/', line: null, published: null }
    ])
    const submit = vi.spyOn(review, 'publishReview').mockResolvedValue({ url: 'posted', id: null, inlineIds: [] })
    await reviewer.publishAll(run.id, 'COMMENT', comments.map((c) => c.id), 'Reviewed')
    expect(submit.mock.calls.map(([ref, , , , rows]) => [ref.url, rows.map(({ file, detail }) => ({ file, detail }))])).toEqual([
      [related, [{ file: 'web/invoice.ts', detail: drafted }, { file: 'web/invoice.ts', detail: comments[1]!.detail }]],
      [url, [{ file: '', detail: general }]]
    ])
  })

  it('preserves legacy instructions, applies ordered entries by scope and keeps archived guidance in the library', async () => {
    const { reviewer, prompts } = fixture()
    reviewer.editGuidance('instruction', { action: 'save', entries: [
      { id: 'frontend', text: 'Check currency formatting', scope: 'TEAM/SHOP', area: 'frontend', on: true },
      { id: 'backend', text: 'Check database migrations', scope: 'team/shop', area: 'backend', on: true },
      { id: 'other', text: 'Other repository only', scope: 'team/other', on: true },
      { id: 'archived', text: 'Retired instruction', scope: '', on: true }
    ] })
    reviewer.editGuidance('instruction', { action: 'move', id: 'frontend', direction: -1 })
    reviewer.editGuidance('instruction', { action: 'state', id: 'archived', archived: true })
    expect(reviewer.config().instructionEntries.map((entry) => entry.id)).toEqual(['frontend', 'legacy-instructions', 'backend', 'other', 'archived'])
    expect((await reviewer.preflight([url])).instructionEntries.map((entry) => entry.id)).toEqual(['frontend', 'legacy-instructions'])
    const run = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(run.id)?.status).toBe('done'))
    expect(prompts[0]).toMatch(/Check currency formatting[\s\S]*Prefer examples/)
    expect(prompts[0]).not.toMatch(/Check database migrations|Other repository only|Retired instruction/)
    expect(() => reviewer.editGuidance('instruction', { action: 'save', entries: [
      { id: 'duplicate', text: 'check   currency formatting', scope: 'team/shop', area: 'frontend', on: true }
    ] })).toThrow('already exists')
  })

  it('can auto-save source-linked Relay lessons in a disabled state and deduplicates reruns', async () => {
    const { reviewer, lookup } = fixture()
    reviewer.setConfig({ saveReviewLessons: true })
    lookup.mockImplementation(async () => ({ text: 'History', report: { lookups: [], sources: [
      { repo: 'team/shop', source: 'GitHub', path: 'web/cart.tsx', area: 'frontend', number: 8, url: 'https://github.com/team/shop/pull/8#discussion' }
    ] } }))
    const first = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(first.id)?.status).toBe('done'))
    const note = reviewer.config().memories.find((entry) => entry.origin === 'relay')!
    expect(note).toMatchObject({ on: false, text: 'Verify discounted prices', source: { reviewId: first.id, label: 'team/shop#8' } })
    expect((await reviewer.preflight([url])).memoryEntries.map((entry) => entry.id)).not.toContain(note.id)
    reviewer.editGuidance('memory', { action: 'state', id: note.id, on: true })
    const second = await reviewer.rerun(first.id)
    await vi.waitFor(() => expect(reviewer.get(second.id)?.status).toBe('done'))
    expect(reviewer.config().memories.filter((entry) => entry.origin === 'relay')).toEqual([{ ...note, on: true }])
    expect((await reviewer.preflight([url])).memoryEntries.map((entry) => entry.id)).toContain(note.id)
  })

  it('keeps historical checks private and verifies merged findings against the diff', async () => {
    const { reviewer, lookup, prompts } = fixture()
    reviewer.setConfig({ reviewers: [{ model: 'sonnet', effort: 'medium' }, { model: 'haiku', effort: 'medium' }] })
    lookup.mockResolvedValue({ text: 'Private history', report: { lookups: [], sources: [
      { repo: 'team/shop', source: 'GitHub', path: 'web/cart.tsx', area: 'frontend', number: 8 }
    ] } })
    const r = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(r.id)?.status).toBe('done'))
    expect(prompts[0]).toContain('historyChecks')
    expect(prompts[2]).toContain('web/price.ts, lines 1 to 1 of 1:\n1 new')
    expect(prompts[2]).not.toMatch(/Private history|Verify discounted prices/)
    const result = reviewer.get(r.id)!
    expect(result.history?.checks).toEqual([{ sourceId: 1, file: 'web/price.ts', check: 'Verify discounted prices' }])
    expect(review.reviewMarkdown(result)).not.toContain('Verify discounted prices')
  })

  it('blocks stale selections and excludes resolved comments from publishing', async () => {
    const { reviewer } = fixture()
    const post = vi.spyOn(review, 'publishReview').mockResolvedValue({ url: 'posted', id: null, inlineIds: [] })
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

  it('recovers the exact inline GitHub thread before sending a reply after batch publication', async () => {
    const { reviewer } = fixture()
    const run = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(run.id)?.status).toBe('done'))
    const finding = reviewer.get(run.id)!.comments[0]!
    vi.spyOn(review, 'publishReview').mockResolvedValue({ url: url + '#pullrequestreview-50', id: 50, inlineIds: [finding.id] })
    const list = vi.spyOn(review, 'publishedThreads').mockRejectedValueOnce(new Error('Temporary GitHub error')).mockResolvedValue([
      { id: 41, html_url: url + '#discussion_r41', path: 'web/price.ts', body: 'Unrelated comment', line: 1, original_line: 1, side: 'RIGHT', start_line: null, original_start_line: null },
      { id: 42, html_url: url + '#discussion_r42', path: 'web/price.ts', body: review.commentBody(finding), line: 3, original_line: 1, side: 'RIGHT', start_line: null, original_start_line: null }
    ])
    const reply = vi.spyOn(review, 'replyToComment').mockResolvedValue(url + '#discussion_r43')
    await expect(reviewer.publishAll(run.id, 'COMMENT', [finding.id], ' ')).rejects.toThrow('Add a summary')
    await reviewer.publishAll(run.id, 'COMMENT', [finding.id], 'Reviewed the change')
    expect(reviewer.get(run.id)?.comments[0]).toMatchObject({ githubReviewId: 50 })
    vi.useFakeTimers()
    const taken = reviewer.reply(run.id, finding.id, 'Never mind')
    expect(reviewer.undo('reply:' + finding.id)).toBe(true)
    expect(await taken).toBeNull()
    const sent = reviewer.reply(run.id, finding.id, 'Can we add a test?')
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()
    await sent
    expect(reply).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledTimes(2)
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ url }), 42, 'Can we add a test?')
    expect(reviewer.get(run.id)?.comments[0]).toMatchObject({ githubId: 42, published: url + '#discussion_r42' })
  })

  it('uses the same file coverage in preflight and selected-file reruns without saving run overrides', async () => {
    const { reviewer, prompts } = fixture()
    const ignored = diff.replaceAll('web/price.ts', 'package-lock.json')
    const oversized = diff.replaceAll('web/price.ts', 'web/large.ts').replace('+new', Array.from({ length: 9000 }, () => '+' + 'x'.repeat(100)).join('\n'))
    vi.mocked(github.fetchPr).mockResolvedValue({ info, diff: [diff, ignored, oversized].join('\n') })
    const preflight = await reviewer.preflight([url])
    expect(preflight.coverage.map((f) => [f.path, f.status])).toEqual([
      ['web/price.ts', 'included'], ['package-lock.json', 'ignored'], ['web/large.ts', 'size-limit']
    ])
    const first = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(first.id)?.status).toBe('done'))
    expect(reviewer.get(first.id)?.coverage).toEqual(preflight.coverage)
    const rerun = await reviewer.rerun(first.id, ['web/price.ts'])
    await vi.waitFor(() => expect(reviewer.get(rerun.id)?.status).toBe('done'))
    expect(reviewer.get(rerun.id)?.sourceReviewId).toBe(first.id)
    expect(reviewer.get(rerun.id)?.coverage?.map((f) => f.status)).toEqual(['included', 'outside-selection', 'outside-selection'])
    expect(prompts.at(-1)).not.toMatch(/\+\+\+ b\/(package-lock|web\/large)/)
    const { reviewers, consolidator, checklists, focus, minSeverity, ignore } = reviewer.config()
    const custom = await reviewer.start(url, undefined, { setup: { reviewers: [{ ...reviewers[0]!, effort: 'high' }], consolidator, checklists, focus, minSeverity, ignore } })
    expect(custom.reviewers[0]?.effort).toBe('high')
    expect(reviewer.config().reviewers[0]?.effort).toBe('low')
    await vi.waitFor(() => expect(reviewer.get(custom.id)?.status).toBe('done'))
  })

  it('publishes human comments in the same batch, rejects invalid anchors, and stops publication on a new revision', async () => {
    const { reviewer } = fixture()
    const post = vi.spyOn(review, 'publishReview').mockResolvedValue({ url: 'posted', id: null, inlineIds: [] })
    const r = await reviewer.start(url)
    await vi.waitFor(() => expect(reviewer.get(r.id)?.status).toBe('done'))
    const finding = reviewer.get(r.id)!.comments[0]!
    expect(() => reviewer.addInline(r.id, 'web/price.ts', { side: 'RIGHT', start: 1, end: 2 }, 'Why?')).toThrow('single diff hunk')
    const anchor = { side: 'LEFT', start: 1, end: 1 } as const
    const human = reviewer.addInline(r.id, 'web/price.ts', anchor, 'Explain this removal.').comments[1]!
    reviewer.disposition(r.id, finding.id, 'false-positive')
    await expect(reviewer.publishAll(r.id, 'COMMENT', [finding.id, human.id])).rejects.toThrow('selection changed')
    vi.mocked(github.pullHead).mockResolvedValue('new-revision')
    vi.mocked(github.fetchPr).mockResolvedValue({ info: { ...info, headRefOid: 'new-revision' }, diff: diff.replace('-old', '-updated') })
    expect((await reviewer.freshness(r.id))[0]?.moved).toEqual([human.id])
    await expect(reviewer.publishAll(r.id, 'COMMENT', [human.id])).rejects.toThrow('newer revision')
    expect(post).not.toHaveBeenCalled()
    vi.mocked(github.pullHead).mockResolvedValue(info.headRefOid)
    reviewer.disposition(r.id, finding.id, 'confirmed')
    await reviewer.publishAll(r.id, 'COMMENT', [finding.id, human.id], 'Reviewed both')
    expect(post).toHaveBeenCalledWith(expect.anything(), 'commit', diff, 'Reviewed both', [
      expect.objectContaining({ id: finding.id }), expect.objectContaining({ id: human.id, anchor, detail: 'Explain this removal.' })
    ], 'COMMENT')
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
