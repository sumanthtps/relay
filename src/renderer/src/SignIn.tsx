import { useEffect, useState } from 'react'
import { api, safe, set, useStore } from './store'
import type { ChatMessage, EngineId, Session } from '../../shared/types'

// What a provider says when its sign-in has run out in the middle of a turn.
export const authError = (error: unknown) => /oauth|failed to authenticate|not logged in|please run \/login|sign in again/i.test(String(error ?? ''))

const name = (e: string) => e === 'codex' ? 'Codex' : 'Claude Code'

export function SignInButton({ engine, className = 'btn sm' }: { engine: string; className?: string }) {
  const missing = useStore((s) => s.engines.find((e) => e.engine === engine)?.state === 'missing')
  return <button type="button" className={className} onClick={() => set({ settingsOpen: true, settingsTab: 'accounts' })}>{missing ? 'Set up' : 'Sign in'}</button>
}

// Sends the question above this line again, in its place.
export function AgainButton({ m, session }: { m: ChatMessage; session: Session }) {
  const list = useStore((s) => s.messages[session.id]) ?? []
  const at = list.findIndex((x) => x.id === m.id), asked = list.slice(0, at).findLast((x) => x.role === 'user')
  if (!asked || session.projectId && !session.parentId || session.status !== 'idle' || list.slice(at + 1).some((x) => x.role === 'user')) return null
  return <button type="button" className="btn sm" onClick={() => void safe(api.call('editMessage', session.id, asked.id, asked.content))}>Try again</button>
}

// Under the message box: the plan this chat would use is signed out, and nothing else can answer.
export function useSignedOut(engine: EngineId | null): EngineId | null {
  const out = useStore((s) => {
    const st = s.engines.find((e) => e.engine === engine)
    if (!st || st.state !== 'signed_out' && st.state !== 'missing') return false
    return !(s.settings?.failover && s.engines.some((e) => e.engine !== engine && ['available', 'near_limit'].includes(e.state)))
  })
  // Sign-in is still being read just after launch.
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!out) return setShown(false)
    const t = setTimeout(() => setShown(true), 1200)
    return () => clearTimeout(t)
  }, [out])
  return out && shown ? engine : null
}

export function SignedOut({ engine }: { engine: EngineId }) {
  const missing = useStore((s) => s.engines.find((e) => e.engine === engine)?.state === 'missing')
  const locals = useStore((s) => s.localModels.length)
  return <span className="lm-hint" role="status">{name(engine)} is {missing ? 'not installed' : 'signed out'}. <SignInButton engine={engine} className="" />{!locals && <> or <button type="button" onClick={() => set({ settingsOpen: true, settingsTab: 'local-models' })}>use a model on this Mac</button></>}</span>
}
