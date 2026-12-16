import { describe, expect, it } from 'vitest'
import { defaultConfig, reviewContext, reviewerPrompt, type CodeReview } from '../src/core/codereview'
import { areaOf, lookupFeedback, previousFeedback, type Feedback } from '../src/core/reviewHistory'
import { matchPath, parseDiff, reviewLinks, splitDiffByFile } from '../src/shared/reviewDiff'

const signal = new AbortController().signal
const diff = `diff --git a/web/cart.tsx b/web/cart.tsx
--- a/web/cart.tsx
+++ b/web/cart.tsx
@@ -12,1 +12,2 @@
--- counter
+++ counter
+return total
`
const page = (nodes: unknown[], next: string | null = null) => ({ nodes, pageInfo: { hasNextPage: !!next, endCursor: next } })
const candidate = (number: number, ...paths: string[]) => ({ number, files: page(paths.map((path) => ({ path }))) })
const local: Feedback = { number: 5, path: 'web/cart.tsx', at: 0, text: 'Avoid floating point arithmetic', source: 'Local' }

describe('review history', () => {
  it('paginates past backend-only PRs to 25 distinct frontend PRs, excluding the current PR from the count', async () => {
    const fetched: string[] = []
    let pages = 0
    const query = async <T>(fields: string, ids?: string[]): Promise<T> => {
      if (ids) {
        fetched.push(...ids)
        return ids.map((id) => ({ id, comments: page([{ body: 'Please test ' + id }, { body: 'automated note', author: { __typename: 'Bot' } }]) })) as T
      }
      if (fields.startsWith('pullRequests(')) {
        pages++
        const rows = pages === 1 ? [candidate(100, 'web/cart.tsx'), ...Array.from({ length: 36 }, (_, i) => candidate(99 - i, 'backend/service.ts')),
          candidate(63, 'web/cart.tsx', 'api/cart.ts'), candidate(62, 'components/button.tsx'), candidate(61, 'renderer/app.tsx')]
          : Array.from({ length: 40 }, (_, i) => candidate(60 - i, 'apps/store-web/home.tsx'))
        return { pullRequests: page(rows, 'continue') } as T
      }
      const data = Object.fromEntries([...fields.matchAll(/pr(\d+): pullRequest/g)].map(([, id]) => ['pr' + id, {
        reviewThreads: page([{ id: 'web' + id, path: 'web/cart.tsx' }, { id: 'api' + id, path: 'server/auth.ts' }]),
        reviews: page([{ body: 'general feedback for ' + id }])
      }]))
      return data as T
    }
    const result = await lookupFeedback('team/app', 100, diff, [local, { ...local, path: 'api/payments.go', text: 'backend only' }], signal, query)
    expect(pages).toBe(2)
    expect(result.report.checked).toEqual(Array.from({ length: 25 }, (_, i) => 63 - i))
    expect(result.report.partial).toBe(false)
    expect(fetched).toHaveLength(26)
    expect(fetched.every((id) => id.startsWith('web'))).toBe(true)
    expect(result.rows.map((x) => x.text)).toContain('Please test web100')
    expect(result.rows.map((x) => x.text)).toContain(local.text)
    expect(result.rows.some((x) => ['backend only', 'automated note', 'general feedback for 63'].includes(x.text))).toBe(false)
  })

  it('supports small repositories and filters frontend history out of backend work', async () => {
    const query = async <T>(fields: string) => (fields.startsWith('pullRequests(')
      ? { pullRequests: page([candidate(5, 'web/a.ts'), candidate(4, 'src/server/b.ts')]) }
      : { pr4: { reviewThreads: page([]), comments: page([{ body: 'Existing server discussion' }]) } }) as T
    const result = await lookupFeedback('team/app', 0, '+++ b/backend/auth.go', [local], signal, query)
    expect(result.report.checked).toEqual([4])
    expect(result.rows.map((x) => x.text)).toEqual(['Existing server discussion'])
    expect(areaOf('frontend/src/api/data.ts')).toBe('frontend')
    expect(areaOf('apps/orders-api/client.ts')).toBe('backend')
  })

  it('reports incomplete history and keeps relevant local corrections if GitHub fails', async () => {
    const result = await lookupFeedback('team/app', 2, diff, [local], signal, async () => { throw Error('offline') })
    expect(result.report.partial).toBe(true)
    expect(result.rows).toEqual([local])
    await expect(lookupFeedback('team/app', 2, diff, [], AbortSignal.abort())).rejects.toThrow()
  })

  it('keeps edited comments from matching repos only and ignores untouched model output', () => {
    const review = { status: 'done', pr: { owner: 'one', repo: 'web', number: 3 }, related: [{ owner: 'two', repo: 'api', number: 6 }],
      comments: [{ file: 'web#3/view.tsx', title: 'Check empty state', edited: true, detail: 'Show reset' }, { file: 'web#3/a.ts', title: 'Skip' },
        { file: 'api#6/db.ts', title: 'Separate project', replies: [{ text: 'Other comment' }] }] } as CodeReview
    const rows = previousFeedback([review], 'ONE/web')
    expect(rows).toHaveLength(1)
    expect(rows[0].path).toBe('view.tsx')
    expect(previousFeedback([review], 'other/web')).toEqual([])
  })

  it('keeps review instructions and enabled notes scoped to the matching project', () => {
    const cfg = defaultConfig()
    cfg.instructions = 'Explain impact'
    cfg.memories = ['', 'one/web', 'other/web', '/tmp/test', 'one/web'].map((scope, i) => ({ scope, text: 'note-' + i, id: String(i), on: i !== 4 }))
    const pr = { owner: 'one', repo: 'web' } as CodeReview['pr']
    const ctx = reviewContext(cfg, { pr })
    expect(ctx.memories).toBe(2)
    const prompt = reviewerPrompt({ title: 'Review', body: '' } as any, diff, false, cfg, '', ctx.text)
    expect(prompt).toContain('Explain impact')
    expect(prompt).toContain('note-1')
    expect(prompt).not.toMatch(/note-[234]/)
    const folder = reviewContext(cfg, { pr, local: { cwd: '/tmp/test', sessionId: null } })
    expect(folder.text).toContain('note-3')
    expect(folder.text).not.toContain('note-1')
  })
})

describe('diff and review links', () => {
  it('counts code resembling diff headers and retains paths for deleted files', () => {
    const text = diff + 'diff --git a/old file.ts b/old file.ts\n--- a/old file.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-old'
    expect(splitDiffByFile(text)[0]).toMatchObject({ added: 2, removed: 1 })
    expect(parseDiff(text).get('old file.ts')?.[0][0].o).toBe(1)
    expect(parseDiff(text).get('web/cart.tsx')?.[0][2].n).toBe(13)
    expect(matchPath(['a/index.ts', 'b/index.ts'], 'index.ts')).toBeUndefined()
  })
  it('normalizes PR links and rejects partial or ambiguous selections', () => {
    const link = 'https://github.com/org/site/pull/13'
    expect(reviewLinks(link + '/files\n' + link).urls).toEqual([link])
    expect(reviewLinks(link + ' focus on the migration')).toMatchObject({ urls: [link], focus: 'the migration' })
    expect(reviewLinks('https://example.com/x ' + link).urls).toEqual([])
    expect(reviewLinks(link + ' https://github.com/alt/site/pull/13').error).toBeTruthy()
  })
})
