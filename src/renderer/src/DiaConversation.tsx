import { useEffect, useRef, useState } from 'react'
import { Copy, MessageSquare, RotateCcw, Square } from 'lucide-react'
import type { DiaAnswerTurn, DiaVisionModel } from '../../shared/dia-assistant'
import { Markdown } from './md'
import { api, safe, toast } from './store'

type Reply = DiaAnswerTurn & { engine: 'codex' | 'claude'; model: DiaVisionModel }
let currentConversation: Reply[] = []
const provider = { codex: 'Codex', claude: 'Claude Code' }

export function useDiaConversation() {
  const [turns, setTurns] = useState(currentConversation)
  const [pending, setPending] = useState('')
  const [failed, setFailed] = useState<{ prompt: string; error: string }>()
  const active = useRef<object | null>(null)

  function cancel() {
    if (!active.current) return
    active.current = null
    setPending('')
    void api.call('diaCancelAnswer').catch(() => {})
  }

  useEffect(() => () => {
    if (!active.current) return
    active.current = null
    void api.call('diaCancelAnswer').catch(() => {})
  }, [])

  async function ask(prompt: string, model: DiaVisionModel) {
    if (active.current) return
    const request = {}
    active.current = request
    setFailed(undefined)
    setPending(prompt)
    try {
      const history = currentConversation.slice(-6).map((turn) => ({
        prompt: turn.prompt, reply: turn.reply.slice(0, 4000)
      }))
      const result = await api.call('diaAnswer', prompt, history, model)
      if (active.current !== request || !result) return
      currentConversation = [...currentConversation, { ...result, prompt }].slice(-20)
      setTurns(currentConversation)
    } catch (err) {
      if (active.current === request) setFailed({ prompt, error: (err as Error).message })
    } finally {
      if (active.current === request) {
        active.current = null
        setPending('')
      }
    }
  }

  function clear() {
    cancel()
    currentConversation = []
    setTurns([])
    setFailed(undefined)
  }

  return { turns, pending, failed, ask, cancel, clear }
}

export function DiaConversation({ conversation, retry, floating, openAccounts }: {
  conversation: ReturnType<typeof useDiaConversation>
  retry: (prompt: string) => void
  floating: boolean
  openAccounts?: () => void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const [confirm, setConfirm] = useState(false)
  const { turns, pending, failed, cancel, clear } = conversation
  useEffect(() => { scroll.current?.scrollTo(0, scroll.current.scrollHeight) }, [turns, pending, failed])
  if (!turns.length && !pending && !failed) return null
  return (
    <section className="da-conversation nodrag" aria-label="Dia conversation">
      <div className="da-conversation-head">
        <h2><MessageSquare size={15} /> Conversation</h2>
        {!pending && turns.length > 0 && (confirm
          ? <div className="da-row">
              <button onClick={() => { clear(); setConfirm(false) }}>Clear conversation</button>
              <button onClick={() => setConfirm(false)}>Cancel</button>
            </div>
          : <button onClick={() => setConfirm(true)}>New conversation</button>)}
      </div>
      <div ref={scroll} className="da-replies" tabIndex={0} role="log" aria-label="Messages">
        {(floating ? turns.slice(-3) : turns).map((turn, index) => (
          <div className="da-turn" key={turns.length + ':' + index}>
            <p className="da-user">{turn.prompt}</p>
            <div className="da-answer">
              <div className="da-answer-head">
                <span>Dia <small>{provider[turn.engine]}</small></span>
                <button aria-label="Copy answer" title="Copy answer" onClick={async () => {
                  if (await safe(api.call('copyText', turn.reply)) !== null) toast('Answer copied')
                }}><Copy size={14} /></button>
              </div>
              <Markdown text={turn.reply} />
            </div>
          </div>
        ))}
        {(pending || failed) && <p className="da-user">{pending || failed?.prompt}</p>}
      </div>
      {pending && <div className="da-conversation-status" role="status">
        <span>Dia is answering…</span><button onClick={cancel}><Square size={13} /> Stop answer</button>
      </div>}
      {failed && <div className="da-conversation-status" role="alert">
        <span>{failed.error}</span><button onClick={() => retry(failed.prompt)}><RotateCcw size={14} /> Retry answer</button>
        {openAccounts && <button onClick={openAccounts}>Open account settings</button>}
      </div>}
    </section>
  )
}
