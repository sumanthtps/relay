import { useMemo, useRef, useState } from 'react'
import { Code } from './DiffView'
import { Markdown } from './md'
import { openThread, safe } from './store'
import type { FileLines } from '../../shared/lines'
import './written-lines.css'

const STEP = 1500
const when = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

// A file whose lines say which chat wrote them, and why.
export function WrittenLines({ text, language, lines, name }: { text: string; language: string; lines: FileLines; name: string }) {
  const rows = useMemo(() => text.split(/\r?\n/), [text])
  const [at, setAt] = useState<number | null>(null)
  const [shown, setShown] = useState(STEP)
  const box = useRef<HTMLDivElement>(null)
  const who = at === null ? null : lines.of[at] ?? null
  const chat = who === null ? null : lines.chats[who]!
  const move = (to: number) => {
    if (to < 0 || to >= Math.min(shown, rows.length)) return
    setAt(to)
    box.current?.querySelector<HTMLElement>(`[data-line="${to}"]`)?.focus()
  }
  return <div className="wl" ref={box} role="group" aria-label={`Lines of ${name}. Choose one to see who wrote it.`}
    onKeyDown={(e) => {
      if (at === null) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(at + (e.key === 'ArrowDown' ? 1 : -1)) }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAt(null) }
    }}>
    {rows.slice(0, shown).map((l, i) => {
      const mine = lines.of[i] ?? null
      return <div key={i} className={`wl-row${mine !== null ? ' by' : ''}${mine !== null && mine === who ? ' same' : ''}${i === at ? ' on' : ''}`}
        onClick={() => { if (!window.getSelection()?.toString()) setAt(i === at ? null : i) }}>
        <button type="button" data-line={i} tabIndex={i === (at ?? 0) ? 0 : -1} aria-expanded={i === at} aria-label={`Line ${i + 1}, who wrote it`}>{i + 1}</button>
        <code><Code text={l} language={language} /></code>
        {i === at && <div className="wl-why" role="status" onClick={(e) => e.stopPropagation()}>
          {!chat ? <p>No thread wrote this line. It was here before, or changed by hand.</p> : <>
            <div className="wl-head"><b>{chat.title}</b><small>{[chat.model, when(chat.at)].filter(Boolean).join(' · ')}</small></div>
            {chat.asked && <><small>Asked</small><p>{chat.asked}</p></>}
            {chat.said && <><small>Done</small><Markdown text={chat.said} /></>}
            {!chat.gone && <button type="button" className="btn sm" onClick={() => void safe(openThread(chat.sessionId, chat.planId))}>Open chat</button>}
          </>}
        </div>}
      </div>
    })}
    {rows.length > shown && <button type="button" className="btn gh" onClick={() => setShown(shown + STEP)}>Show more lines</button>}
  </div>
}
