// Something in a repository that acts by itself, or hides, once Claude or Codex opens it.
export interface RepoRisk {
  // Changes when the text, or a script it runs, changes.
  id: string
  kind: 'runs' | 'sends' | 'allows' | 'hides'
  title: string
  file: string
  detail: string
}
