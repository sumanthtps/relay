const PAGE = 'https://github.com/sumanthtps/relay/releases/tag/v'
export interface NewVersion { version: string; url: string }

const parts = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number)
export function isNewer(found: string, mine: string): boolean {
  const a = parts(found), b = parts(mine)
  if (!a || !b) return false
  const i = a.findIndex((n, k) => n !== b[k])
  return i >= 0 && a[i]! > b[i]!
}

// The newest finished release. Only its number is taken from the answer; the address is Thunder's own.
export async function latestVersion(mine: string, url = 'https://api.github.com/repos/sumanthtps/relay/releases/latest'): Promise<NewVersion | null> {
  const res = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Thunder' }, signal: AbortSignal.timeout(15_000) })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? 'GitHub is busy. Try again in an hour.' : 'GitHub did not answer. Try again later.')
  const tag = String(((await res.json()) as { tag_name?: unknown }).tag_name ?? '')
  return isNewer(tag, mine) ? { version: tag.replace(/^v/, ''), url: PAGE + tag.replace(/^v/, '') } : null
}
