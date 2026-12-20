import { useEffect, useRef, useState } from 'react'
import type { ManualReviewComment } from '../../shared/reviewNotes'
import { I } from './icons'

export function ManualReviewComments({ entries, onChange, close }: {
  entries: ManualReviewComment[]; onChange: (entries: ManualReviewComment[]) => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [body, setBody] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  const reset = () => { setBody(''); setEditing(null) }
  return <dialog ref={dialog} className="cr-preview cr-manual-dialog" aria-label="Manual review comments" onClose={close} onKeyDown={(e) => e.stopPropagation()}>
    <header className="cr-pr-title"><h2>Manual review comments</h2><button className="ib" type="button" aria-label="Close manual comments" onClick={() => dialog.current?.close()}><I n="x" /></button></header>
    <form className="cr-manual-form" onSubmit={(e) => {
      e.preventDefault()
      if (!body.trim()) return
      const entry = { id: editing ?? crypto.randomUUID(), body }
      onChange(editing ? entries.map((item) => item.id === editing ? entry : item) : [...entries, entry])
      reset()
      input.current?.focus()
    }}>
      <div className="cr-manual-content scroll">
        <p className="crs-hint">Thunder drafts inline comments where your notes match the code. Unmatched notes become general comments.</p>
        <label>Your comment<textarea ref={input} autoFocus className="inp" rows={4} aria-label="Manual comment text" value={body} onChange={(e) => setBody(e.target.value)} maxLength={65536}
          placeholder="What would you like the reviewers to consider?" /></label>
        {!!entries.length && <ul className="cr-manual-list" aria-label="Comments to include">{entries.map((entry) => <li key={entry.id} className={editing === entry.id ? 'editing' : undefined}>
          <span>{entry.body.trim()}</span>
          <button className="btn gh sm" type="button" aria-label="Edit manual comment" onClick={() => {
            setEditing(entry.id); setBody(entry.body); input.current?.focus()
          }}>Edit</button>
          <button className="ib" type="button" aria-label="Remove manual comment" onClick={() => {
            onChange(entries.filter((item) => item.id !== entry.id))
            if (editing === entry.id) reset()
          }}><I n="trash" s={14} /></button>
        </li>)}</ul>}
      </div>
      <div className="cr-manual-footer">
        <button type="button" className="btn gh" onClick={() => editing ? reset() : dialog.current?.close()}>{editing ? 'Cancel edit' : 'Done'}</button>
        <button type="submit" className="btn pr" disabled={!body.trim()}>{editing ? 'Save comment' : 'Add comment'}</button>
      </div>
    </form>
  </dialog>
}
