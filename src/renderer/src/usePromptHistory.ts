import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

interface History {
  entries: string[]
  index: number
  draft: string
  draftCaret: number
}

function spansMultipleLines(input: HTMLTextAreaElement): boolean {
  if (input.value.includes('\n')) return true
  const style = getComputedStyle(input)
  const lineHeight = parseFloat(style.lineHeight)
  const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
  return input.scrollHeight > lineHeight + padding + 1
}

export function usePromptHistory(draft: string, updateDraft: (text: string) => void, getEntries: () => string[]) {
  const [history, setHistory] = useState<History | null>(null)
  const active = history?.draft === draft ? history : null
  const selection = useRef<{ input: HTMLTextAreaElement; caret: number } | null>(null)

  useLayoutEffect(() => {
    const next = selection.current
    if (!next) return
    selection.current = null
    next.input.setSelectionRange(next.caret, next.caret)
  }, [history])

  const setText = (text: string) => {
    setHistory(null)
    updateDraft(text)
  }

  const navigateHistory = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const older = event.key === 'ArrowUp'
    if (!older && event.key !== 'ArrowDown') return false
    if (event.nativeEvent.isComposing || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false
    const input = event.currentTarget
    const { selectionStart: caret, selectionEnd, value } = input
    if (caret !== selectionEnd) return false
    if (active) {
      // Recall puts the caret at the end. A caret moved inside multiline text edits normally.
      if (caret !== value.length && !(older && caret === 0) && spansMultipleLines(input)) return false
    } else if (!older || (caret !== 0 && spansMultipleLines(input))) {
      return false
    }

    const entries = active?.entries ?? getEntries()
    if (!entries.length) return false
    event.preventDefault()
    const index = (active?.index ?? entries.length) + (older ? -1 : 1)
    if (index < 0) return true
    if (index === entries.length && active) {
      selection.current = { input, caret: active.draftCaret }
      setHistory(null)
    } else {
      selection.current = { input, caret: entries[index].length }
      setHistory({ entries, index, draft, draftCaret: active?.draftCaret ?? caret })
    }
    return true
  }

  return {
    text: active?.entries[active.index] ?? draft,
    recalling: active !== null,
    finishRecall: () => setHistory((current) => current === active ? null : current),
    setText,
    navigateHistory
  }
}
