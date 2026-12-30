import { useEffect, useState } from 'react'
import { KINDS, nameOf, type ShelfFile, type ShelfState } from '../../shared/shelf'
import { FilePeek, formatSize, openFile } from './files'
import { I, ProviderLogo } from './icons'
import { Markdown } from './md'
import { Modal } from './Modal'
import { askAbout, dayLabel, when } from './Shelf'
import { api, openSession, safe, toast } from './store'

// One file, large, with what can be done to it and every chat that worked on it.
export function ShelfPeek({ file, now, shelves, keep, place, close, step, first, last }: {
  file: ShelfFile
  now: number
  shelves: ShelfState
  keep: (paths: string[], on: boolean) => void
  place: (id: string, paths: string[], on: boolean) => void
  close: () => void
  step: (by: number) => void
  first: boolean
  last: boolean
}) {
  const [diff, setDiff] = useState(false)
  useEffect(() => { setDiff(false) }, [file.path])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || (e.target instanceof Element && e.target.closest('input,textarea,[role=radio],[role=tab],[role=grid],video,audio'))) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1) }
    }
    // A framed file keeps the keyboard to itself, and passes Escape on.
    const onMsg = (e: MessageEvent) => { if (e.data?.relay === 'escape' && (e.origin === 'null' || String(e.origin).startsWith('relayfile:'))) close() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('message', onMsg)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('message', onMsg) }
  })
  const name = nameOf(file.path), kept = shelves.kept.includes(file.path)
  const leave = (then: () => void) => () => { close(); then() }
  return <Modal label={name} close={close}>
    <div className="peek">
      <div className="peek-view">
        {file.gone ? <div className="empty">This file was moved or deleted.</div>
          : diff && file.diff ? <div className="scroll peek-diff"><Markdown text={'```diff\n' + file.diff.slice(0, 20000).replace(/```/g, '`\u200b``') + '\n```'} /></div>
          : <FilePeek key={file.path} path={file.path} />}
      </div>
      <aside className="scroll">
        <div className="peek-top">
          <button type="button" className="ib" title="Previous (←)" aria-label="Previous file" disabled={first} onClick={() => step(-1)}><I n="back" s={17} /></button>
          <button type="button" className="ib" title="Next (→)" aria-label="Next file" disabled={last} onClick={() => step(1)}><I n="chevr" s={17} /></button>
          <span />
          <button type="button" className={`ib shelf-star${kept ? ' on' : ''}`} title={kept ? 'Stop keeping at the top' : 'Keep at the top'} aria-label="Keep at the top" aria-pressed={kept} onClick={() => keep([file.path], !kept)}><I n="pin" /></button>
          <button type="button" className="ib" title="Close (Esc)" aria-label="Close" onClick={close}><I n="x" s={17} /></button>
        </div>
        <h2>{name}</h2>
        <p title={file.path}>{[KINDS[file.kind2].one, file.size !== undefined && formatSize(file.size)].filter(Boolean).join(' · ')}<br />{file.path.split('/').slice(0, -1).join('/').replace(/^\/Users\/[^/]+/, '~')}</p>
        {!file.gone && <div className="peek-do">
          <button type="button" className="btn pr" autoFocus onClick={leave(() => askAbout([file.path]))}><I n="chat" />Ask about this</button>
          <button type="button" className="ib" title="Open beside" aria-label="Open beside" onClick={leave(() => openFile(file.path))}><I n="pane" s={16} /></button>
          <button type="button" className="ib" title="Open in its app" aria-label="Open in its app" onClick={() => void safe(api.call('openInApp', file.path))}><I n="external" s={16} /></button>
          <button type="button" className="ib" title="Reveal in Finder" aria-label="Reveal in Finder" onClick={() => void safe(api.call('reveal', file.path))}><I n="folder" s={16} /></button>
          <button type="button" className="ib" title="Copy path" aria-label="Copy path" onClick={() => void safe(api.call('copyText', file.path)).then((r) => { if (r !== null) toast('Path copied') })}><I n="copy" s={16} /></button>
        </div>}
        {shelves.shelves.length > 0 && <><h3>Shelves</h3>
          {shelves.shelves.map((s) => <label key={s.id} className="peek-shelf"><input type="checkbox" checked={s.paths.includes(file.path)} onChange={(e) => place(s.id, [file.path], e.target.checked)} />{s.name}</label>)}</>}
        <h3>History</h3>
        <ol className="peek-story">{file.story.map((t) => {
          const at = `${dayLabel(t.at, now)}, ${when(t.at, now)}`
          const own = !t.native && !!t.sessionId
          const body = <><ProviderLogo engine={t.engine} size={15} /><span>{t.title}<small>{at}</small></span></>
          return <li key={`${t.engine}:${t.sessionId}`}>{own ? <button type="button" title="Open this chat" onClick={leave(() => void openSession(t.sessionId))}>{body}<I n="chevr" s={14} /></button> : <div title="Made outside Thunder">{body}</div>}</li>
        })}</ol>
        {file.diff && <button type="button" className="btn" aria-pressed={diff} onClick={() => setDiff(!diff)}><I n="edit" />{diff ? 'Show the file' : 'Show last change'}</button>}
      </aside>
    </div>
  </Modal>
}
