export function describeWebSearch(input: unknown, pending = false): { title: string; detail: string } {
  const data = (input ?? {}) as Record<string, unknown>
  const url = typeof data.url === 'string' ? data.url : ''
  if (data.action === 'openPage') {
    return { title: pending ? 'Opening a web page' : 'Opened a web page', detail: url }
  }
  if (data.action === 'findInPage') {
    const pattern = typeof data.pattern === 'string' ? data.pattern : ''
    return { title: pending ? 'Finding text on a web page' : 'Looked for text on a web page', detail: [pattern, url].filter(Boolean).join(' · ') }
  }
  const queries = Array.isArray(data.queries) ? data.queries.filter((query) => typeof query === 'string' && query.trim()) : []
  const detail = queries.join(' · ') || (typeof data.query === 'string' ? data.query.trim() : '')
  return { title: pending ? 'Searching the web' : detail ? 'Searched the web' : 'Web search', detail }
}
