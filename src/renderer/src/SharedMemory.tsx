import { useEffect, useRef, useState } from 'react'
import type { SharedNote } from '../../shared/types'
import { I } from './icons'
import { api, set, useStore } from './store'

export function openMemory(sessionId: string, text?: string) {
  set({ noteDialog: { sessionId, text } })
}

export function SharedMemory() {
  const dialog = useStore((s) => s.noteDialog)
  return dialog ? <Notes key={dialog.sessionId} {...dialog} /> : null
}

function Notes({ sessionId, text }: { sessionId: string; text?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const auto = useStore((s) => s.settings?.memoryGenerate)
  const [notes, setNotes] = useState<SharedNote[]>([])
  const [folder, setFolder] = useState<string | null>()
  const [id, select] = useState<string>()
  const [draft, edit] = useState(text ? { id: null as string | null, title: '', text } : null)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const current = notes.find((n) => n.id === id) ?? notes[0]
  const close = () => set({ noteDialog: undefined })
  useEffect(() => {
    dialog.current?.showModal()
    load()
  }, [sessionId])
  const load = () => { setError(''); void api.call('sharedNotes', sessionId).then(({ folder, notes }) => { setFolder(folder); setNotes(notes) }).catch((e) => setError(e.message)) }
  const save = async () => {
    if (!draft) return
    try {
      const list = await api.call('saveNote', sessionId, draft.id, draft.title, draft.text)
      setNotes(list)
      select(list[0].id)
      edit(null)
      setError('')
    } catch (e) { setError((e as Error).message) }
  }
  const remove = async () => {
    try {
      setNotes(await api.call('deleteNote', sessionId, current.id))
      setDeleting(false)
      setError('')
    } catch (e) { setError((e as Error).message) }
  }
  return <dialog ref={dialog} className="instructions-dialog shared-memory" aria-label="Memory" onClose={close} onKeyDown={(e) => e.stopPropagation()}>
    <div className="memory-head"><strong>Memory</strong><button className="ib" aria-label="Close memory" onClick={close}><I n="x" s={18} /></button></div>
    <div className="memory-meta">Shared with Claude Code and Codex in Thunder for {folder ? 'this folder' : 'this chat and its side chats'}.</div>
    {error && <div role="alert" style={{ color: 'var(--bd)' }}>{error} {folder === undefined && <button type="button" className="btn sm" onClick={load}>Try again</button>}</div>}
    <div className="memory-layout">
      <div className="memory-index">
        <button className="si" disabled={!!draft || folder === undefined} onClick={() => { setDeleting(false); edit({ id: null, title: '', text: '' }) }}><I n="plus" />New memory</button>
        <div className="scroll" style={{ flex: 1 }}>
          {(['you', 'claude', 'codex'] as const).map((source) => {
            const group = notes.filter((n) => n.source === source)
            return group.length > 0 && <div key={source}>
              <div className="ph">Saved by {source === 'claude' ? 'Claude' : source === 'codex' ? 'Codex' : 'you'}</div>
              {group.map((note) => <button key={note.id} disabled={!!draft} className={'si' + (current.id === note.id ? ' on' : '')} onClick={() => { select(note.id); setDeleting(false) }}><span className="tx">{note.title}</span></button>)}
            </div>
          })}
        </div>
        <div className="memory-meta">Auto memory is {auto ? 'on' : 'off'}. <button disabled={!!draft} onClick={() => set({ noteDialog: undefined, settingsOpen: true, settingsTab: 'personal' })}>Change in Settings</button></div>
      </div>
      <div className="memory-detail">
        {draft ? <>
          <input className="inp" placeholder="Title (optional)" aria-label="Memory title" maxLength={160} value={draft.title} onChange={(e) => edit({ ...draft, title: e.target.value })} />
          <textarea autoFocus className="inp" placeholder="What should both models remember?" aria-label="Memory text" maxLength={4000} value={draft.text} onChange={(e) => edit({ ...draft, text: e.target.value })} />
          <div className="memory-buttons"><button className="btn pr" disabled={!draft.text.trim() || folder === undefined} onClick={() => void save()}>Save</button><button className="btn" onClick={() => edit(null)}>Cancel</button>{!draft.text.trim() ? <span className="why-off">Write something to save it.</span> : draft.text.length >= 4000 && <span className="why-off">Full: a memory holds 4,000 characters.</span>}</div>
        </> : current ? <>
          <strong>{current.title}</strong>
          <div className="memory-meta mono" title={folder ?? undefined}>{folder?.replace(/^\/Users\/[^/]+/, '~') ?? 'This chat'}</div>
          <div className="memory-meta">Saved {new Date(current.updatedAt).toLocaleString()}</div>
          <div className="memory-buttons">{deleting ? <>
            <button className="btn dn" onClick={() => void remove()}>Confirm delete</button><button className="btn" onClick={() => setDeleting(false)}>Cancel</button>
          </> : <>
            <button className="btn" onClick={() => edit(current)}>Edit</button><button className="btn" onClick={() => setDeleting(true)}>Delete</button>
          </>}</div>
          <div className="memory-body scroll">{current.text}</div>
        </> : <div className="empty">{folder === undefined ? '' : 'No memories yet. Add a note or select a passage in chat to remember it.'}</div>}
      </div>
    </div>
  </dialog>
}
