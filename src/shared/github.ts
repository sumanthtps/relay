export const GITHUB_SIGNED_OUT = 'Sign in to GitHub in Settings → Accounts.'

export interface GithubRepo {
  // Owner and name, as in acme/shop.
  name: string
  private: boolean
  about: string
  // Where a copy already is on this Mac.
  folder: string | null
}

// Reads acme/shop, or an address copied from GitHub.
export function repoName(text: string): { owner: string; repo: string } | null {
  const m = /^(?:https?:\/\/(?:www\.)?github\.com\/|github\.com\/|git@github\.com:)?([\w-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(text.trim())
  return m && !/^\.+$/.test(m[2]) && !/^(www\.)?github\.com$/i.test(m[1]) ? { owner: m[1], repo: m[2] } : null
}
