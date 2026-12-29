// "Remember to…" in a message is a request to Thunder, so it is kept without asking a model.
const START = /^(?:(?:hey|hi|ok|okay|please|pls|also|and|so|btw|by the way|from now on)[\s,]+)*(?:(?:can|could|will|would) you\s+)?(?:please\s+)?(?:always\s+)?(?:remember|keep in mind|make a note|note down|memori[sz]e|(?:do not|don['’]?t|never) forget|(?:save|add|put) (?:this |it )?(?:to|in|into) (?:your |my |the |thunder['’]?s )?(?:main |chat |shared )?memory)(?![\w-])[\s,:]*/i
const ABOUT = /[\s,]*\b(?:in|for) (?:this|the current) (?:chat|conversation|thread|project|repo|repository|folder)( only)?\b[\s,:]*/i
// "Use tabs. Remember this." keeps what came before it.
const END = /(?:^|[\s.,;:!])(?:and\s+|please\s+|always\s+)*(?:remember|memori[sz]e|save|keep) (?:this|that|it)(?: (?:to|in) (?:your |the )?memory)?(?: for (?:next time|later|good|all chats))?(?: please)?[.!]*$/i
// Talk about the past, or a question, asks for an answer and not for a note.
const RECALL = /^(?:when|what|how|who|where|why|which|if|whether|the time|last time|our|we |you |earlier|yesterday)\b/i

export interface ToKeep { text: string; here: boolean }

export function toRemember(message: string, quote?: string | null): ToKeep | null {
  const said = message.trim()
  if (!said || said.startsWith('/')) return null
  const here = ABOUT.test(said)
  const clean = (t: string) => {
    const s = t.replace(ABOUT, ' ').trim().replace(/^(?:that|to)\s+(?=\S)/i, '').replace(/\s+/g, ' ').trim()
    return s ? (s[0]!.toUpperCase() + s.slice(1)).slice(0, 600) : ''
  }
  const start = START.exec(said)
  if (start) {
    const polite = /\b(?:can|could|will|would) you\b/i.test(start[0])
    // One thing at a time: what follows on a new line or in a new sentence is the rest of the request.
    const rest = said.slice(start[0].length).split(/\n|(?<=[a-z0-9)”"'’]{2}[.!?])\s+(?=\S)/i)[0]!.trim()
    if (/^(?:this|that|it)?(?: please)?[.!?]*$/i.test(rest.replace(ABOUT, '').trim())) return quote?.trim() ? { text: clean(quote), here } : null
    if (rest.endsWith('?') && !polite || RECALL.test(rest)) return null
    const text = clean(rest.replace(/\?$/, ''))
    return text.length > 2 ? { text, here } : null
  }
  const end = END.exec(said)
  if (!end) return null
  const text = clean(said.slice(0, end.index).replace(/[\s,;:]+$/, '')) || (quote ? clean(quote) : '')
  return text.length > 2 && !text.endsWith('?') ? { text, here } : null
}

// Worth telling the model that nothing was kept, so it does not say otherwise.
export const speaksOfMemory = (message: string) => /\b(?:remember|memori[sz]e|keep in mind|don['’]?t forget|(?:to|in) (?:your |my |the )?memory)\b/i.test(message)
