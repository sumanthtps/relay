export function sniffDelimiter(text: string): string {
  const head = text.split('\n').slice(0, 5).join('\n')
  const counts = [',', ';', '\t', '|'].map((d) => [d, head.split(d).length] as const)
  return counts.sort((a, b) => b[1] - a[1])[0]![0]
}

export function parseDelimited(text: string, delim = ',', maxRows = 5000): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
      continue
    }
    if (c === '"' && cell === '') quoted = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
      if (rows.length >= maxRows) return rows
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}
