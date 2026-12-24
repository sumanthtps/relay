// Quotes travel as one string. Each may carry its own question after the arrow.
const GAP = '\n\n…\n\n'
const ASK = '\n⟶ '

export interface Quote { text: string; ask: string }

export const splitQuote = (q: string): Quote => {
  const at = q.lastIndexOf(ASK)
  return at < 0 ? { text: q, ask: '' } : { text: q.slice(0, at), ask: q.slice(at + ASK.length) }
}
export const joinQuote = ({ text, ask }: Quote): string => ask ? `${text}${ASK}${ask.replace(/\n/g, ' ')}` : text
export const splitQuotes = (s: string): Quote[] => s.split(GAP).map(splitQuote)
export const joinQuotes = (list?: string[]): string | null => list?.map((q) => { const v = splitQuote(q); return joinQuote({ ...v, ask: v.ask.trim() }) }).join(GAP) || null

const lines = (t: string) => t.split('\n').map((l) => `> ${l}`).join('\n')

export function aboutQuotes(s: string): string {
  const list = splitQuotes(s)
  if (list.length === 1 && !list[0]!.ask) return `About this excerpt (quoted from the conversation):\n${lines(list[0]!.text)}`
  const asked = list.some((q) => q.ask)
  return `About these excerpts (quoted from the conversation):\n\n${list.map((q, i) => `${i + 1}.\n${lines(q.text)}${q.ask ? `\nQuestion ${i + 1}: ${q.ask}` : ''}`).join('\n\n')}${asked ? '\n\nAnswer each question separately, in this order, under its number and a few words of its excerpt.' : ''}`
}
