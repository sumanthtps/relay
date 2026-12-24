import { useEffect, useRef, useState } from 'react'
import type { ExtensionDraft } from '../../core/authoring'
import { api, getState, newChat, set, toast, useStore } from './store'
import { I } from './icons'

export function SkillCreator() {
  const creator = useStore((s) => s.creator)
  return creator ? <Editor mode={creator} /> : null
}

function Editor({ mode }: { mode: 'skill' | 'command' | 'record' }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [stage, setStage] = useState(mode === 'record' ? 'intro' : 'edit')
  const [sessionId, setSessionId] = useState('')
  const current = useStore((s) => s.currentSessionId)
  const session = useStore((s) => s.sessions.find((x) => x.id === (sessionId || current)))
  const [steps, setSteps] = useState<string[]>([])
  const [draft, update] = useState<ExtensionDraft>({ kind: mode === 'command' ? 'command' : 'skill', engine: session?.engine ?? 'claude', name: '', description: '', body: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => set({ creator: undefined })
  useEffect(() => {
    if (stage !== 'recording') { dialog.current?.showModal(); return }
    const seen = new Set<string>()
    return api.on(({ type, data }) => {
      if (data?.sessionId !== sessionId || seen.has(data.id)) return
      if (type === 'message' && data.role === 'user' && data.content.trim()) {
        seen.add(data.id)
        setSteps((list) => [...list, data.content.trim()])
      } else if (type === 'event' && data.kind === 'tool_call' && data.payload.tool) {
        seen.add(data.id)
        setSteps((list) => [...list, 'Tool used: ' + data.payload.tool])
      }
    })
  }, [stage, sessionId])
  const start = async () => {
    if (!current) await newChat()
    const id = getState().currentSessionId
    if (!id) return
    setSessionId(id)
    set({ page: 'chat', settingsOpen: false })
    setStage('recording')
  }
  const submit = async () => {
    setBusy(true)
    try {
      const saved = await api.call('createExtension', draft)
      close()
      toast(`Saved ${saved.invoke} in ${saved.file}`)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  if (stage === 'recording') return <div className="skill-recording" role="status">
    <span className="dot pulse" style={{ background: 'var(--bd)' }} />
    <span className="tx">Recording · {session?.title} · {steps.length} steps</span>
    <button className="btn" disabled={!steps.length} title={steps.length ? undefined : 'Send a message in this chat first. Each one becomes a step.'} onClick={() => {
      update({ ...draft, body: steps.map((step, i) => `${i + 1}. ${step}`).join('\n\n') })
      setStage('edit')
    }}>Stop and review</button>
    <button className="ib" aria-label="Discard recording" title="Discard recording" onClick={close}><I n="x" /></button>
  </div>
  const skill = draft.kind === 'skill'
  const claude = draft.engine === 'claude'
  const title = stage === 'intro' ? 'Record skill' : mode === 'record' ? 'Review recording' : skill ? 'New skill' : 'New command'
  return <dialog className="instructions-dialog" ref={dialog} aria-label={title} onCancel={close} onKeyDown={(e) => e.stopPropagation()}>
    <div className="skill-form">
      <div className="memory-head"><strong>{title}</strong><button className="ib" aria-label="Close editor" onClick={close}><I n="x" /></button></div>
      {stage === 'intro' ? <>
        <div>Record the messages you send and tool names used in {session ? `“${session.title}”` : 'a new Thunder chat'}. Other chats, tool arguments and screen activity are excluded.</div>
        <div className="memory-meta">Chat history works as usual. Review the steps and remove private details before saving a skill or command.</div>
        <button className="btn pr" style={{ alignSelf: 'end' }} onClick={() => void start()}>Start recording</button>
      </> : <>
        <div className="skill-choices">
          <div className="seg">{(['skill', 'command'] as const).map((kind) => <button key={kind} aria-pressed={kind === draft.kind} className={kind === draft.kind ? 'on' : ''} onClick={() => update({ ...draft, kind })}>{kind === 'skill' ? 'Skill' : 'Command'}</button>)}</div>
          <div className="seg">{(['claude', 'codex'] as const).map((engine) => <button key={engine} aria-pressed={engine === draft.engine} className={engine === draft.engine ? 'on' : ''} onClick={() => update({ ...draft, engine })}>{engine === 'claude' ? 'Claude Code' : 'Codex'}</button>)}</div>
        </div>
        <input className="inp" autoFocus maxLength={63} value={draft.name} onChange={(e) => update({ ...draft, name: e.target.value })} placeholder="Name, e.g. review-notes" aria-label="Name" />
        <input className="inp" maxLength={500} value={draft.description} onChange={(e) => update({ ...draft, description: e.target.value })} placeholder="Describe when to use it" aria-label="Description" />
        {mode === 'record' && <div className="memory-meta">Replace private details and one-time values with reusable inputs. Remove unnecessary steps.</div>}
        <textarea className="inp" value={draft.body} onChange={(e) => update({ ...draft, body: e.target.value })} placeholder="Write the steps, expected result and how to check it." aria-label="Instructions" />
        <div className="memory-meta">Available across projects · {claude ? '/' : skill ? '$' : '/prompts:'}{draft.name || 'name'} · ~/.{draft.engine}/{skill ? 'skills' : claude ? 'commands' : 'prompts'}/</div>
        {error && <div role="alert" style={{ color: 'var(--bd)' }}>{error}</div>}
        <div className="memory-buttons" style={{ justifyContent: 'end' }}><button className="btn gh" onClick={close}>Cancel</button><button className="btn pr" disabled={busy || !draft.name.trim() || !draft.description.trim() || !draft.body.trim()} onClick={() => void submit()}>Save {draft.kind}</button></div>
      </>}
    </div>
  </dialog>
}
