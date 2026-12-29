import { githubJson, githubText, type PrRef } from './review'

export interface Standing {
  state: 'ready' | 'conflict' | 'behind' | 'draft' | 'closed' | 'waiting' | 'unknown'
  base: string
  others: { number: number; title: string; url: string; author: string; files: string[] }[]
}
export interface PullCommit { sha: string; title: string; author: string; at: string }

type Pull = { number: number; title: string; url: string; isDraft: boolean; author: { login: string } | null; files: { nodes: { path: string }[] | null } | null }
type Answer = { data?: { repository: { pullRequest: (Pull & { state: string; mergeable: string; mergeStateStatus: string; baseRefName: string }) | null; pullRequests: { nodes: Pull[] } } | null } }

export async function standing(ref: PrRef, mine: string[]): Promise<Standing> {
  const files = (n: number) => `number title url isDraft author { login } files(first: ${n}) { nodes { path } }`
  const query = `{ repository(owner: ${JSON.stringify(ref.owner)}, name: ${JSON.stringify(ref.repo)}) { pullRequest(number: ${Number(ref.number)}) { ${files(1)} state mergeable mergeStateStatus baseRefName } pullRequests(states: OPEN, first: 30, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${files(60)} } } } }`
  const { data } = await githubJson<Answer>(['api', 'graphql', '-f', 'query=' + query])
  const pull = data?.repository?.pullRequest
  if (!pull) throw new Error('Pull request not found')
  const state = pull.state !== 'OPEN' ? 'closed' : pull.mergeable === 'CONFLICTING' ? 'conflict' : pull.isDraft ? 'draft' : pull.mergeable === 'UNKNOWN' ? 'unknown'
    : pull.mergeStateStatus === 'BEHIND' ? 'behind' : ['CLEAN', 'HAS_HOOKS', 'UNSTABLE'].includes(pull.mergeStateStatus) ? 'ready' : 'waiting'
  const here = new Set(mine)
  const others = (data!.repository!.pullRequests.nodes ?? []).filter((p) => p.number !== Number(ref.number)).flatMap((p) => {
    const shared = (p.files?.nodes ?? []).map((f) => f.path).filter((path) => here.has(path))
    return shared.length ? [{ number: p.number, title: p.title, url: p.url, author: p.author?.login ?? '', files: shared }] : []
  })
  return { state, base: pull.baseRefName, others: others.sort((a, b) => b.files.length - a.files.length).slice(0, 8) }
}

export async function pullCommits(ref: PrRef): Promise<PullCommit[]> {
  type Row = { sha: string; commit: { message: string; author: { name: string; date: string } | null }; author: { login: string } | null }
  const pages = await githubJson<Row[][]>(['api', '--paginate', '--slurp', `repos/${ref.owner}/${ref.repo}/pulls/${Number(ref.number)}/commits?per_page=100`])
  return pages.flat().map((c) => ({ sha: c.sha, title: c.commit.message.split('\n', 1)[0]!, author: c.author?.login ?? c.commit.author?.name ?? '', at: c.commit.author?.date ?? '' }))
}

export async function commitDiff(ref: PrRef, sha: string): Promise<string> {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Commit not found')
  return githubText(['api', '-H', 'Accept: application/vnd.github.diff', `repos/${ref.owner}/${ref.repo}/commits/${sha}`])
}
