import { useEffect, useRef, useState } from 'react'
import { siGithub } from 'simple-icons'
import type { FirstLook } from '../../shared/firstLook'
import { GithubPicker } from './GithubPicker'
import { I } from './icons'
import { Modal } from './Modal'
import { api, getState, openProjectChat, safe, set } from './store'
import './new-project.css'

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, '~')
const count = (l: FirstLook) => l.files === null ? '' : `${l.files.toLocaleString()}${l.more ? '+' : ''} file${l.files === 1 ? '' : 's'}`

const GithubMark = () => <svg className="np-mark" viewBox="0 0 24 24" aria-hidden="true"><path d={siGithub.path} /></svg>

// A folder, a file or a GitHub repository that was added. A repository has no look until its folder is there.
interface Item { key: string; repo?: string; look?: FirstLook; error?: string }

export function NewProjectModal({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [instructions, setInstructions] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [reading, setReading] = useState<string | null>(null)
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [github, setGithub] = useState(false)
  // What was suggested last. Only an untouched suggestion is replaced.
  const said = useRef({ name: '', instructions: '' })
  const looks = items.flatMap((x) => x.look ?? [])
  // The first folder leads the project, also while it is still being copied.
  const main = items.find((x) => x.look ? x.look.folder : !x.error)?.look
  const copying = items.some((x) => !x.look && !x.error)
  const failed = items.some((x) => x.error)
  const waits = busy || !!reading || copying || failed
  const tasks = main?.tasks ?? []
  const picked = tasks.filter((t) => !skip.has(t))

  useEffect(() => {
    const { name: n, instructions: i } = said.current
    said.current = { name: main?.name ?? '', instructions: main?.instructions ?? '' }
    setName((v) => !v.trim() || v === n ? said.current.name : v)
    setInstructions((v) => !v.trim() || v === i ? said.current.instructions : v)
    // The first two are on, the rest wait to be picked.
    setSkip(new Set(main?.tasks.slice(2)))
  }, [main?.path])
  const add = async (paths: string[]) => {
    const fresh = paths.filter((p) => p && !looks.some((l) => l.path === p))
    if (!fresh.length || reading) return
    setReading(fresh[0]!.split('/').pop()!)
    const found = await safe(Promise.all(fresh.map((p) => api.call('lookAt', p))))
    setReading(null)
    if (found) setItems((l) => [...l, ...found.filter((x) => !l.some((y) => y.look?.path === x.path)).map((look) => ({ key: look.path, look }))])
  }
  const choose = async () => void add((await safe(api.call('pickProjectContext'))) ?? [])
  const fetch = async (repo: string) => {
    const put = (x: Partial<Item>) => setItems((l) => l.map((y) => y.key === repo ? { ...y, error: undefined, ...x } : y))
    put({})
    try {
      const look = await api.call('lookAt', await api.call('githubRepoFolder', repo))
      // The same folder may have been dropped here already.
      setItems((l) => l.some((y) => y.look?.path === look.path) ? l.filter((y) => y.key !== repo) : l.map((y) => y.key === repo ? { ...y, look, error: undefined } : y))
    } catch (e) { put({ error: (e as Error).message }) }
  }
  const create = async () => {
    if (!name.trim() || waits) return
    setBusy(true)
    const p = await safe(api.call('createProject', { name: name.trim(), instructions, paths: looks.map((l) => l.path) }))
    setBusy(false)
    if (!p) return
    set((st) => ({ projects: [p, ...st.projects.filter((x) => x.id !== p.id)] }))
    close()
    await openProjectChat(p.id)
    const { currentSessionId, currentProjectId } = getState()
    if (picked.length && currentSessionId && currentProjectId === p.id) await safe(api.call('startTasks', currentSessionId, picked))
  }
  const what = (l: FirstLook) => l === main ? l.known ? 'Already a project' : count(l) : l.repo ? main?.repo ? 'Another repository' : 'Linked folder' : l.folder ? 'Linked folder' : 'File'
  return (
    <Modal label={github ? 'GitHub repositories' : 'New project'} close={github ? () => setGithub(false) : close}>
      {github ? <GithubPicker added={items.flatMap((x) => x.repo ?? [])} back={() => setGithub(false)} add={(repos) => { setGithub(false); setItems((l) => [...l, ...repos.map((r) => ({ key: r.name, repo: r.name }))]); for (const r of repos) void fetch(r.name) }} /> :
      <form className={`modal np-modal np${over ? ' over' : ''}`} onSubmit={(e) => { e.preventDefault(); void create() }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files].map((f) => window.relay.pathForFile(f))) }}>
        <div className="np-head"><h2>New project</h2><button type="button" className="ib" aria-label="Close" onClick={close}><I n="x" /></button></div>
        <label>Name<input className="inp" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Instructions<textarea className="inp" rows={3} title="Claude and Codex read these in every chat of this project" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
        <fieldset><legend>Folders, files and GitHub</legend>
          {items.map(({ key, repo, look: l, error }) => <div key={key} className={`np-item${error ? ' bad' : ''}`} title={l?.path ?? repo}>
            {repo ? <GithubMark /> : <I n={l!.folder ? 'folder' : 'doc'} s={16} />}
            <span><b>{repo ?? l!.path.split('/').pop()}</b><small role={l ? undefined : error ? 'alert' : 'status'}>{l ? short(l.path) : error ?? 'Getting it ready…'}</small></span>
            {l ? <em>{what(l)}</em> : error ? <button type="button" className="btn" onClick={() => void fetch(repo!)}>Try again</button> : <span className="np-spin" aria-hidden="true" />}
            <button type="button" className="ib sm" aria-label={`Remove ${repo ?? l!.path}`} onClick={() => setItems((x) => x.filter((y) => y.key !== key))}><I n="x" s={13} /></button>
          </div>)}
          <div className="np-add">
            <button type="button" className={`np-drop${items.length ? ' more' : ''}`} disabled={!!reading} onClick={() => void choose()}><span aria-live="polite">{reading ? `Reading ${reading}` : items.length ? 'Add folders or files' : 'Drop folders or files, or choose'}</span></button>
            <button type="button" className="np-hub" onClick={() => setGithub(true)}><GithubMark />GitHub</button>
          </div>
        </fieldset>
        {looks.some((l) => l.risks) && <p className="np-risk"><I n="shield" s={14} />Some of this acts by itself once it is opened. Thunder shows you what, and asks, before anything runs.</p>}
        {tasks.length > 0 && <fieldset><legend>First tasks</legend>{tasks.map((t) => <label key={t} className="np-task"><input type="checkbox" checked={!skip.has(t)} onChange={() => setSkip((s) => { const n = new Set(s); if (!n.delete(t)) n.add(t); return n })} />{t}</label>)}</fieldset>}
        {!items.length && <p>Without a folder, Thunder makes one in Documents.</p>}
        <div className="np-foot">
          <button type="button" className="btn gh" onClick={close}>Cancel</button>
          <button type="submit" className="btn pr" disabled={!name.trim() || waits} title={failed ? 'Remove what could not be copied, or try it again' : copying ? 'A repository is still being copied' : picked.length ? 'The picked tasks start as threads, on your plan' : undefined}>{busy ? 'Creating…' : picked.length ? `Create and start ${picked.length}` : 'Create'}</button>
        </div>
      </form>}
    </Modal>
  )
}
