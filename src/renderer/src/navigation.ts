// Tabs and radio groups contribute one Tab stop. Arrow keys move within it.
export function navigateGroup(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:is([role=tab],[role=radio]):enabled')]
  const index = items.findIndex(item => item === event.target)
  if (index < 0) return
  const next = navigationIndex(event.key, index, items.length)
  if (next === null) return
  event.preventDefault()
  event.stopPropagation()
  items[next].focus()
  items[next].click()
}

export function navigationIndex(key: string, index: number, count: number) {
  if (!count) return null
  switch (key) {
    case 'Home': return 0
    case 'End': return count - 1
    case 'ArrowRight':
    case 'ArrowDown': return (index + 1) % count
    case 'ArrowLeft':
    case 'ArrowUp': return (index - 1 + count) % count
    default: return null
  }
}
