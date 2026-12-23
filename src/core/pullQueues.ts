import { githubJson } from './review'

const PR_FIELDS = 'number title url updatedAt additions deletions changedFiles author { login } repository { nameWithOwner }'
const REVIEW_FIELDS = 'reviewRequests(first: 20) { totalCount nodes { requestedReviewer { ... on User { login } ... on Team { name } } } } latestReviews(first: 20) { nodes { state submittedAt author { login } } }'
const PAGE_FIELDS = 'pageInfo { hasNextPage endCursor }'
type Cursor = string | null
type Page<T> = { nodes: (T | null)[]; pageInfo: { hasNextPage: boolean; endCursor: Cursor } }
type Pull = { number: number; title: string; url: string; updatedAt: string; author: { login: string } | null; repository: { nameWithOwner: string }; additions?: number; deletions?: number; changedFiles?: number
  reviewRequests?: { totalCount: number; nodes?: ({ requestedReviewer: { login?: string; name?: string } | null } | null)[] } | null
  latestReviews?: { nodes: ({ state: string; submittedAt: string | null; author: { login: string } | null } | null)[] } | null }
export type ReviewerState = 'approved' | 'changes' | 'commented' | 'waiting'
export type QueueReviewer = { name: string; state: ReviewerState; at: string | null }
type MergedPull = Pull & { mergedAt: string; mergedBy: { login: string } | null }
export type PullQueueKind = 'requested' | 'awaiting' | 'reviewed' | 'merged'
export type PullQueueItem = ReturnType<typeof item>
type MergeRepository = { id: string; cursor: string }

export type MergeCursor = { repos: Cursor; moreRepos: boolean; pending: MergeRepository[] }

// Someone asked again counts as waiting, whatever they said before.
export function reviewersOf(pr: Pick<Pull, 'reviewRequests' | 'latestReviews' | 'author'>): QueueReviewer[] {
  const people = new Map<string, QueueReviewer>()
  for (const review of pr.latestReviews?.nodes ?? []) {
    const name = review?.author?.login
    const state = ({ APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented' } as Record<string, ReviewerState>)[review?.state ?? '']
    if (name && state && name !== pr.author?.login) people.set(name, { name, state, at: review!.submittedAt })
  }
  for (const request of pr.reviewRequests?.nodes ?? []) {
    const name = request?.requestedReviewer?.login ?? request?.requestedReviewer?.name
    if (name) people.set(name, { name, state: 'waiting', at: people.get(name)?.at ?? null })
  }
  return [...people.values()]
}

function item(pr: Pull, kind: PullQueueKind, updatedAt = pr.updatedAt) {
  return { number: pr.number, title: pr.title, url: pr.url, updatedAt, author: pr.author?.login ?? '', repo: pr.repository.nameWithOwner, kind, added: pr.additions ?? 0, removed: pr.deletions ?? 0, files: pr.changedFiles ?? 0, reviewers: reviewersOf(pr) }
}

async function graphql<T>(query: string) {
  const response = await githubJson<{ data?: T; errors?: { message: string }[] }>(['api', 'graphql', '-f', 'query=' + query])
  if (response.errors?.length || !response.data) throw new Error(response.errors?.[0]?.message ?? 'GitHub returned no pull request data')
  return response.data
}

async function search(kind: 'requested' | 'reviewed') {
  const qualifier = kind === 'requested' ? 'is:open review-requested:@me' : 'reviewed-by:@me'
  const rows = new Map<string, PullQueueItem>()
  // Search exposes up to 1,000 results per query. Split by creation date before paginating a larger result set.
  const searchRange = async (start: number, end: number): Promise<void> => {
    const date = (timestamp: number) => new Date(timestamp).toISOString()
    const q = `is:pr ${qualifier} created:${date(start)}..${date(end)} sort:updated-desc`
    let cursor: Cursor = null
    let page: Page<Pull> & { issueCount: number }
    do {
      const result: { search: Page<Pull> & { issueCount: number } } = await graphql(`{
        search(type: ISSUE, query: ${JSON.stringify(q)}, first: 100, after: ${JSON.stringify(cursor)}) {
          issueCount ${PAGE_FIELDS} nodes { ... on PullRequest { ${PR_FIELDS} ${REVIEW_FIELDS} } }
        }
      }`)
      page = result.search
      if (!cursor && page.issueCount > 1000) {
        if (end - start < 1000) throw new Error('GitHub search returned too many results for one timestamp')
        const middle = Math.floor((start + end) / 2000) * 1000
        await searchRange(start, middle)
        await searchRange(middle + 1000, end)
        return
      }
      for (const pr of page.nodes) if (pr?.url) rows.set(pr.url, item(pr, kind))
      cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
    } while (cursor)
  }
  await searchRange(Date.UTC(2008, 0, 1), Math.ceil(Date.now() / 1000) * 1000)
  return [...rows.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function listPullQueue(kind: Exclude<PullQueueKind, 'merged'>): Promise<PullQueueItem[]> {
  if (kind === 'requested' || kind === 'reviewed') return search(kind)
  if (kind !== 'awaiting') throw new Error('Unknown pull request list')
  type AwaitingPull = Pull & { isDraft: boolean; reviewDecision: string | null }
  const rows: PullQueueItem[] = []
  let cursor: Cursor = null
  do {
    const data: { viewer: { pullRequests: Page<AwaitingPull> } } = await graphql(`{
      viewer { pullRequests(states: OPEN, first: 100, after: ${JSON.stringify(cursor)}, orderBy: { field: UPDATED_AT, direction: DESC }) {
        ${PAGE_FIELDS} nodes { ${PR_FIELDS} ${REVIEW_FIELDS} isDraft reviewDecision }
      } }
    }`)
    const page = data.viewer.pullRequests
    for (const pr of page.nodes) if (pr && !pr.isDraft) rows.push(item(pr, 'awaiting'))
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
  } while (cursor)
  return rows
}

const MERGED_FIELDS = `${PAGE_FIELDS} nodes { ${PR_FIELDS} mergedAt mergedBy { login } }`
type RepositoryMerges = { id: string; pullRequests: Page<MergedPull> }

export async function mergesByViewer(cursor: MergeCursor | null) {
  const state = cursor ?? { repos: null, moreRepos: true, pending: [] }
  const connection = 'pullRequests(states: MERGED, first: 100, orderBy: { field: CREATED_AT, direction: DESC }'
  let repos: (RepositoryMerges | null)[]
  let viewer: string
  let next: MergeCursor = { ...state, pending: [] }
  if (state.pending.length) {
    const nodes = state.pending.map(({ id, cursor }, i) =>
      `repo${i}: node(id: ${JSON.stringify(id)}) { ... on Repository { id ${connection}, after: ${JSON.stringify(cursor)}) { ${MERGED_FIELDS} } } }`)
    const data = await graphql<{ viewer: { login: string } } & Record<`repo${number}`, RepositoryMerges | null>>(`{ viewer { login } ${nodes.join('\n')} }`)
    viewer = data.viewer.login
    repos = state.pending.map((_, i) => data[`repo${i}`])
  } else {
    const data = await graphql<{ viewer: { login: string; repositories: Page<RepositoryMerges> } }>(`{
      viewer { login repositories(first: 6, after: ${JSON.stringify(state.repos)}, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
        orderBy: { field: CREATED_AT, direction: DESC }) {
        ${PAGE_FIELDS} nodes { id ${connection}) { ${MERGED_FIELDS} } }
      } }
    }`)
    viewer = data.viewer.login
    const page = data.viewer.repositories
    repos = page.nodes
    next = { repos: page.pageInfo.endCursor, moreRepos: page.pageInfo.hasNextPage, pending: [] }
  }
  let checked = 0
  const rows = repos.flatMap((repo) => {
    if (!repo?.pullRequests) return []
    const { nodes, pageInfo } = repo.pullRequests
    if (pageInfo.hasNextPage && pageInfo.endCursor) next.pending.push({ id: repo.id, cursor: pageInfo.endCursor })
    checked += nodes.length
    return nodes.flatMap((pr) => pr?.mergedBy?.login.toLowerCase() === viewer.toLowerCase() ? [item(pr, 'merged', pr.mergedAt)] : [])
  })
  return { rows, checked, cursor: next.moreRepos || next.pending.length ? next : null }
}
