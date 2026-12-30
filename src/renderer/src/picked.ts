const words = new Intl.Segmenter(undefined, { granularity: 'word' })

// The part of a word on one side of a place in the text, when that place is inside the word.
function rest(node: Node, at: number, side: 'before' | 'after'): string {
  if (node.nodeType !== Node.TEXT_NODE || at <= 0) return ''
  const text = node.textContent ?? '', word = words.segment(text).containing(at)
  if (!word?.isWordLike || word.index === at) return ''
  return side === 'before' ? text.slice(word.index, at) : text.slice(at, word.index + word.segment.length)
}

// What is selected inside `el`: exactly as highlighted, and with the words at each end made whole.
export function picked(el: HTMLElement): { range: Range; exact: string; text: string } | null {
  const sel = window.getSelection()
  if (!sel?.rangeCount || !el.contains(sel.anchorNode)) return null
  const range = sel.getRangeAt(0).cloneRange()
  // Dragged out past the chat: keep to the part inside it.
  const from = el.contains(range.startContainer), to = el.contains(range.endContainer)
  if (!from) range.setStart(el, 0)
  if (!to) range.setEnd(el, el.childNodes.length)
  if (!from || !to) { sel.removeAllRanges(); sel.addRange(range) }
  const raw = sel.toString()
  if (!raw.trim()) return null
  const whole = rest(range.startContainer, range.startOffset, 'before') + raw + rest(range.endContainer, range.endOffset, 'after')
  // A comma or full stop left over from the words before it is not part of the passage.
  return { range, exact: raw.trim(), text: whole.trim().replace(/^[,;:.!?)]+\s+/, '').slice(0, 4000) }
}
