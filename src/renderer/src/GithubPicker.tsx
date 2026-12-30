import { useCallback, useEffect, useState } from 'react'
import { repoName, type GithubRepo } from '../../shared/github'
import { I } from './icons'
import { SearchField } from './SearchField'
import { GitHubSignIn } from './settings/rows'
import { api, useStore } from './store'

type Status = Awaited<ReturnType<typeof api.call<'githubStatus'>>>

// Picks repositories for a new project. Nothing is copied until Add is pressed.
export function GithubPicker({ added, back, add }: { added: string[]; back: () => void; add: (repos: GithubRepo[]) => void }) {
  const login = useStore((s) => s.login)
  const [repos, setRepos] = useState<GithubRepo[] | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<GithubRepo[]>([])
  const done = login?.engine === 'github' && !!(login as { done?: boolean }).done
  const load = useCallback(() => {
    setError(''); setRepos(null); setStatus(null)
    void api.call('githubRepos').then(setRepos, async (e: Error) => {
      const now = await api.call('githubStatus').catch(() => null)
      setStatus(now)
      setError(now && !now.signedIn ? '' : e.message)
    })
  }, [])
  useEffect(load, [load, done])
  const has = (list: { name: string }[], name: string) => list.some((r) => r.name.toLowerCase() === name.toLowerCase())
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const asked = repoName(query)
  const other = asked && `${asked.owner}/${asked.repo}`
  const found = (repos ?? []).filter((r) => { const text = `${r.name} ${r.about}`.toLowerCase(); return words.every((x) => text.includes(x)) || other?.toLowerCase() === r.name.toLowerCase() })
  // A repository that is not in the list can still be named.
  const rows = repos && other && !has(repos, other) ? [...found, { name: other, private: false, about: 'Not in your list', folder: null }] : found
  const toggle = (r: GithubRepo) => setPicked((l) => has(l, r.name) ? l.filter((x) => x.name.toLowerCase() !== r.name.toLowerCase()) : [...l, r])
  const signIn = !!status && !status.signedIn
  return (
    <div className="modal np-modal np np-git">
      <div className="np-head"><button type="button" className="ib" aria-label="Back" title="Back" onClick={back}><I n="back" /></button><h2>GitHub</h2></div>
      {signIn ? <div className="np-sign"><p>{status.installed ? 'Connect GitHub to pick from your repositories.' : 'Thunder reaches GitHub through its command-line tool. In Terminal, run: brew install gh'}</p><div><GitHubSignIn d={{ login, github: status, checkGithub: load }} /></div></div>
        : error ? <div className="np-sign" role="alert"><p>{error}</p><div><button type="button" className="btn" onClick={load}>Try again</button></div></div>
        : <>
          <SearchField label="Search, or type owner/name" value={query} onChange={setQuery} autoFocus />
          <div className="np-repos scroll" role="group" aria-label="Repositories" aria-busy={!repos}>
            {!repos && <p role="status">Loading your repositories…</p>}
            {rows.map((r) => {
              const [owner, name] = r.name.split('/'), there = has(added.map((x) => ({ name: x })), r.name)
              return <label key={r.name}>
                <input type="checkbox" disabled={there} checked={there || has(picked, r.name)} onChange={() => toggle(r)} />
                <span><b><i>{owner}/</i>{name}</b>{r.about && <small>{r.about}</small>}</span>
                <em>{there ? 'Added' : r.folder ? 'On this Mac' : r.private ? 'Private' : ''}</em>
              </label>
            })}
            {repos && !rows.length && <p role="status">{query ? 'No repository matches. Type owner/name to add another one.' : 'You have no repositories yet.'}</p>}
          </div>
          {picked.some((r) => !r.folder) && <p>If one isn’t on this Mac yet, it’s copied to Documents, Thunder, Projects.</p>}
        </>}
      {!signIn && !error && <div className="np-foot">
        <button type="button" className="btn gh" onClick={back}>Cancel</button>
        <button type="button" className="btn pr" disabled={!picked.length} onClick={() => add(picked)}>{picked.length > 1 ? `Add ${picked.length}` : 'Add'}</button>
      </div>}
    </div>
  )
}
