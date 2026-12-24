import { afterEach, describe, expect, it, vi } from 'vitest'
import { listPullQueue, mergesByViewer } from '../src/core/pullQueues'
import { GITHUB_SIGNED_OUT } from '../src/shared/github'
import * as github from '../src/core/review'

const pr = { number: 8, title: 'Discount rules', url: 'https://github.com/orbit/checkout/pull/8', updatedAt: '2026-09-02', author: { login: 'pat' }, repository: { nameWithOwner: 'orbit/checkout' } }
const page = <T>(nodes: T[], endCursor: string | null = null) => ({ nodes, pageInfo: { endCursor, hasNextPage: !!endCursor } })
afterEach(() => vi.restoreAllMocks())

describe('GitHub pull request lists', () => {
  it('uses separate search qualifiers for outstanding requests and submitted reviews, and follows pages', async () => {
    const cli = vi.spyOn(github, 'githubJson')
      .mockResolvedValueOnce({ data: { search: { ...page([pr], 'next-page'), issueCount: 2 } } })
      .mockResolvedValueOnce({ data: { search: { ...page([{ ...pr, number: 9, url: pr.url + '9' }]), issueCount: 2 } } })
      .mockResolvedValueOnce({ data: { search: { ...page([pr]), issueCount: 1 } } })
    expect(await listPullQueue('requested')).toHaveLength(2)
    expect(await listPullQueue('reviewed')).toEqual([expect.objectContaining({ kind: 'reviewed', number: 8 })])
    expect(cli.mock.calls[0]?.[0].at(-1)).toContain('is:open review-requested:@me')
    expect(cli.mock.calls[1]?.[0].at(-1)).toContain('after: "next-page"')
    expect(cli.mock.calls[2]?.[0].at(-1)).toContain('reviewed-by:@me')
  })

  it('lists every open PR of mine with its reviewers, and skips drafts', async () => {
    vi.spyOn(github, 'githubJson').mockResolvedValue({ data: { viewer: { pullRequests: page([
      { ...pr, reviewDecision: null, reviewRequests: { totalCount: 1, nodes: [{ requestedReviewer: { login: 'mei' } }, { requestedReviewer: { name: 'Payments' } }] }, latestReviews: { nodes: [{ state: 'APPROVED', submittedAt: '2026-09-01', author: { login: 'ben' } }, { state: 'CHANGES_REQUESTED', submittedAt: '2026-08-30', author: { login: 'mei' } }, { state: 'COMMENTED', submittedAt: '2026-08-30', author: { login: 'pat' } }] }, isDraft: false },
      { ...pr, number: 9, reviewDecision: 'REVIEW_REQUIRED', reviewRequests: null, isDraft: false },
      { ...pr, number: 10, reviewDecision: 'REVIEW_REQUIRED', reviewRequests: { totalCount: 1 }, isDraft: true },
      { ...pr, number: 11, reviewDecision: 'APPROVED', reviewRequests: { totalCount: 0 }, isDraft: false }
    ]) } } })
    const mine = await listPullQueue('awaiting')
    expect(mine.map((p) => p.number)).toEqual([8, 9, 11])
    expect(mine[0]!.reviewers).toEqual([
      { name: 'ben', state: 'approved', at: '2026-09-01' }, { name: 'mei', state: 'waiting', at: '2026-08-30' }, { name: 'Payments', state: 'waiting', at: null }
    ])
  })

  it('uses the authenticated merge actor, resumes repository pages, and keeps the merge date', async () => {
    const cli = vi.spyOn(github, 'githubJson')
      .mockResolvedValueOnce({ data: { viewer: { login: 'Sam', repositories: page([
        { id: 'repo-1', pullRequests: page([
          { ...pr, mergedAt: '2026-09-01', mergedBy: { login: 'sam' } },
          { ...pr, author: { login: 'sam' }, mergedAt: '2026-08-03', mergedBy: { login: 'pat' } }
        ], 'within-repo') }
      ], 'next-repos') } } })
      .mockResolvedValueOnce({ data: { viewer: { login: 'Sam' }, repo0: { id: 'repo-1', pullRequests: page([]) } } })
      .mockResolvedValueOnce({ data: { viewer: { login: 'Sam', repositories: page([]) } } })
    const first = await mergesByViewer(null)
    expect(first.rows).toEqual([expect.objectContaining({ number: 8, author: 'pat', updatedAt: '2026-09-01' })])
    const second = await mergesByViewer(first.cursor)
    expect(second.cursor?.pending).toEqual([])
    expect(cli.mock.calls[1]?.[0].at(-1)).toContain('after: "within-repo"')
    expect((await mergesByViewer(second.cursor)).cursor).toBeNull()
    expect(cli.mock.calls[2]?.[0].at(-1)).toContain('after: "next-repos"')
  })

  it('explains a gh failure without showing the command', () => {
    const fail = (stderr: string) => github.ghFailure(Object.assign(new Error('Command failed: gh api graphql -f query={ author { login } }'), { stderr }))
    expect(fail('To get started with GitHub CLI, please run:  gh auth login')).toBe(GITHUB_SIGNED_OUT)
    expect(fail('gh: Bad credentials (HTTP 401)')).toBe(GITHUB_SIGNED_OUT)
    expect(fail('error connecting to api.github.com')).toBe('Could not reach GitHub. Check your connection.')
    expect(fail('gh: Something went wrong (HTTP 502)')).toBe('GitHub request failed. gh: Something went wrong (HTTP 502)')
    expect(fail('')).toBe('GitHub request failed.')
  })
})
