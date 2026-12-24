import { useRef, useState } from 'react'
import type { FirstLook } from '../../shared/firstLook'
import { I } from './icons'
import { Modal } from './Modal'
import { api, getState, openProjectChat, safe, set } from './store'
import './new-project.css'

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, '~')
const count = (l: FirstLook) => l.files === null ? '' : `${l.files.toLocaleString()}${l.more ? '+' : ''} file${l.files === 1 ? '' : 's'}`

export function NewProjectModal({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [instructions, setInstructions] = useState('')
  const [looks, setLooks] = useState<FirstLook[]>([])
  const [reading, setReading] = useState<string | null>(null)
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  // What was suggested last. Only an untouched suggestion is replaced.
  const said = useRef({ name: '', instructions: '' })
  const main = looks.find((l) => l.folder)
  const tasks = main?.tasks ?? []
  const picked = tasks.filter((t) => !skip.has(t))

  const suggest = (list: FirstLook[]) => {
    setLooks(list)
    const next = list.find((l) => l.folder)
    if (next?.path === main?.path) return
    const { name: n, instructions: i } = said.current
    said.current = { name: next?.name ?? '', instructions: next?.instructions ?? '' }
    setName((v) => !v.trim() || v === n ? said.current.name : v)
    setInstructions((v) => !v.trim() || v === i ? said.current.instructions : v)
    // The first two are on, the rest wait to be picked.
    setSkip(new Set(next?.tasks.slice(2)))
  }
  const add = async (paths: string[]) => {
    const fresh = paths.filter((p) => p && !looks.some((l) => l.path === p))
    if (!fresh.length || reading) return
    setReading(fresh[0]!.split('/').pop()!)
    const found = await safe(Promise.all(fresh.map((p) => api.call('lookAt', p))))
    setReading(null)
    if (found) suggest([...looks, ...found])
  }
  const choose = async () => void add((await safe(api.call('pickProjectContext'))) ?? [])
  const create = async () => {
    if (!name.trim() || busy || reading) return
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
    <Modal label="New project" close={close}>
      <form className={`modal np-modal np${over ? ' over' : ''}`} onSubmit={(e) => { e.preventDefault(); void create() }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files].map((f) => window.relay.pathForFile(f))) }}>
        <div className="np-head"><h2>New project</h2><button type="button" className="ib" aria-label="Close" onClick={close}><I n="x" /></button></div>
        {looks.map((l) => <div key={l.path} className="np-item" title={l.path}>
          <I n={l.folder ? 'folder' : 'doc'} s={16} />
          <span><b>{l.path.split('/').pop()}</b><small>{short(l.path)}</small></span>
          <em>{what(l)}</em>
          <button type="button" className="ib sm" aria-label={`Remove ${l.path}`} onClick={() => suggest(looks.filter((x) => x !== l))}><I n="x" s={13} /></button>
        </div>)}
        <button type="button" className={`np-drop${looks.length ? ' more' : ''}`} autoFocus disabled={!!reading} onClick={() => void choose()}>
          <span aria-live="polite">{reading ? `Reading ${reading}` : looks.length ? 'Add another repo, folder or file' : 'Drop a folder, or choose one'}</span>
        </button>
        <label>Name<input className="inp" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Instructions<textarea className="inp" rows={3} title="Claude and Codex read these in every chat of this project" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
        {tasks.length > 0 && <fieldset><legend>First tasks</legend>{tasks.map((t) => <label key={t} className="np-task"><input type="checkbox" checked={!skip.has(t)} onChange={() => setSkip((s) => { const n = new Set(s); if (!n.delete(t)) n.add(t); return n })} />{t}</label>)}</fieldset>}
        {!looks.length && <p>Without a folder, Thunder makes one in Documents.</p>}
        <div className="np-foot">
          <button type="button" className="btn gh" onClick={close}>Cancel</button>
          <button type="submit" className="btn pr" disabled={!name.trim() || busy || !!reading} title={picked.length ? 'The picked tasks start as threads, on your plan' : undefined}>{busy ? 'Creating…' : picked.length ? `Create and start ${picked.length}` : 'Create'}</button>
        </div>
      </form>
    </Modal>
  )
}
