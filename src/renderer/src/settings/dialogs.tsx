import { useState } from 'react'
import { Modal } from '../Modal'
import { I } from '../icons'
import { api, safe, set, toast, useStore } from '../store'

export function MemoryDialog({ onClose }: { onClose: () => void }) {
  const memories = useStore((st) => st.memories)
  const [add, setAdd] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [q, setQ] = useState('')
  const shown = memories.filter((m) => !q || m.text.toLowerCase().includes(q.toLowerCase()))
  return (
    <Modal close={onClose} label="What Thunder remembers">
    <div className="subdlg">
      <div className="subdlg-h"><span>What Thunder remembers · {memories.length}</span><button type="button" className="ib" aria-label="Close memory" onClick={onClose}><I n="close" s={16} /></button></div>
      <div style={{ display: 'flex', gap: 6, padding: '10px 16px' }}>
        <input className="inp" aria-label="Add something to remember" placeholder="Add something to remember" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && add.trim()) { void safe(api.call('addMemory', add)).then((m) => m && set({ memories: m })); setAdd('') } }} />
        <button type="button" className="btn" disabled={!add.trim()} onClick={() => { void safe(api.call('addMemory', add)).then((m) => m && set({ memories: m })); setAdd('') }}>Add</button>
      </div>
      {memories.length > 8 && <div style={{ padding: '0 16px 6px' }}><input className="inp" aria-label="Search memory" placeholder="Search memory" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
      <div className="scroll" style={{ flexGrow: 1, padding: '0 16px 12px' }}>
        {shown.length === 0 && <div className="empty">{memories.length ? 'No match.' : 'Nothing remembered yet.'}</div>}
        {shown.map((m) => (
          <div key={m.id} className="srow" style={{ padding: '8px 0' }}>
            {editId === m.id ? (
              <input className="inp" autoFocus aria-label="Edit memory text" value={editText} onChange={(e) => setEditText(e.target.value)} onBlur={() => { void safe(api.call('editMemory', m.id, editText)).then((r) => r && set({ memories: r })); setEditId(null) }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            ) : (
              <div style={{ flexGrow: 1, minWidth: 0 }}><div className="srow-t" style={{ fontSize: 13.5 }}>{m.text}</div><div className="srow-d">{m.source === 'you' ? 'Added by you' : m.source === 'chat' ? 'From a chat' : 'Imported'} · {new Date(m.createdAt).toLocaleDateString()}</div></div>
            )}
            <button type="button" className="ib" title="Edit" aria-label="Edit memory" onClick={() => { setEditId(m.id); setEditText(m.text) }}><I n="edit" s={15} /></button>
            <button type="button" className="ib" title="Delete" aria-label="Delete memory" onClick={() => void safe(api.call('deleteMemory', m.id)).then((r) => r && set({ memories: r }))}><I n="trash" s={15} /></button>
          </div>
        ))}
      </div>
    </div>
    </Modal>
  )
}

const IMPORT_PROMPT = 'List everything you remember about me, one fact per line, as short plain sentences. Include my preferences, projects, tools and how I like answers. Do not add anything else.'

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <Modal close={onClose} label="Import memory">
    <div className="subdlg">
      <div className="subdlg-h"><span>Import memory</span><button type="button" className="ib" aria-label="Close import" onClick={onClose}><I n="close" s={16} /></button></div>
      <div className="scroll" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="srow-d" style={{ margin: 0 }}>1. Copy this prompt and send it to your other assistant (ChatGPT, Gemini, claude.ai).</div>
        <div className="card" style={{ padding: '10px 12px', fontSize: 13, color: 'var(--tx2)', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ flexGrow: 1 }}>{IMPORT_PROMPT}</span>
          <button type="button" className="btn gh" onClick={() => { void navigator.clipboard.writeText(IMPORT_PROMPT); toast('Prompt copied') }}>Copy</button>
        </div>
        <div className="srow-d" style={{ margin: 0 }}>2. Paste its answer here. Each line becomes one memory.</div>
        <textarea className="inp" style={{ height: 140, padding: 10, resize: 'vertical' }} value={text} onChange={(e) => setText(e.target.value)} aria-label="Memories to import" placeholder="Paste here" />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
          <button type="button" className="btn gh" title="Adds lines from your ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md" onClick={() => void safe(api.call('importMemoryFromTools')).then((n) => { if (n !== null) { toast(`Imported ${n} from Claude Code and Codex`); void api.call('memories').then((m) => set({ memories: m })) } })}>Import from Claude Code and Codex</button>
          <button type="button" className="btn pr" disabled={!text.trim()} onClick={() => void safe(api.call('importMemory', text)).then((n) => { if (n !== null) { toast(`Imported ${n} items`); void api.call('memories').then((m) => set({ memories: m })); onClose() } })}>Import</button>
        </div>
      </div>
    </div>
    </Modal>
  )
}
