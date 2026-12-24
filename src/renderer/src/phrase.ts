// Finds words inside an element, across bold and links, whatever the spacing.
export function phraseRange(root: Element, text: string): Range | null {
  const want = text.replace(/\s+/g, '').toLowerCase()
  if (want.length < 2) return null
  const at: [Text, number][] = []
  let plain = ''
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const node = walk.currentNode as Text
    for (let i = 0; i < node.data.length; i++) {
      if (/\s/.test(node.data[i]!)) continue
      // One place for each character, so letters that grow in lower case don't shift the rest.
      plain += node.data[i]!.toLowerCase()[0]
      at.push([node, i])
    }
  }
  const from = plain.indexOf(want)
  if (from < 0) return null
  const range = document.createRange()
  range.setStart(...at[from]!)
  const [last, i] = at[from + want.length - 1]!
  range.setEnd(last, i + 1)
  return range
}

const lit: Record<string, Map<string, Range[]>> = {}
// Colours words without touching the page's own elements.
export function lightUp(name: string, key: string, ranges: Range[]): void {
  const all = lit[name] ??= new Map()
  if (ranges.length) all.set(key, ranges)
  else all.delete(key)
  const flat = [...all.values()].flat()
  if (flat.length) CSS.highlights.set(name, new Highlight(...flat))
  else CSS.highlights.delete(name)
}
