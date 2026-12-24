import { I } from './icons'
import { api, loadChat, safe, toast, useStore } from './store'

// Under a chat that is archived, or that could not be read.
export function ChatNotice({ id, archived }: { id: string; archived: boolean }) {
  const error = useStore((s) => s.chatError?.id === id ? s.chatError.message : '')
  if (error) return <div className="chat-notice" role="alert"><I n="warn" s={15} /><span>Could not read this chat. {error}</span><button type="button" className="btn sm" onClick={() => void loadChat(id)}>Try again</button></div>
  if (!archived) return null
  return <div className="chat-notice"><I n="archive" s={15} /><span>Archived</span><button type="button" className="btn sm" onClick={() => void safe(api.call('updateSession', id, { archived: false })).then((s) => { if (s) toast('Back in your chats') })}>Put back</button></div>
}
