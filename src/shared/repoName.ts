// "owner/name" from what was typed or pasted, or null when it is not a GitHub repository.
export function repoName(text: string): string | null {
  const name = text.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/+$/, '').replace(/\.git$/i, '')
  return /^[a-z\d](?:[a-z\d_-]{0,38})\/(?!\.{1,2}$)[\w.-]{1,100}$/i.test(name) ? name : null
}
