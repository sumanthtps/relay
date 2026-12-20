export type DLine = { t: ' ' | '+' | '-'; o: number | null; n: number | null; text: string }
export type DiffAnchor = { side: 'LEFT' | 'RIGHT'; start: number; end: number }

export function anchorRows(hunks: DLine[][], anchor: DiffAnchor): DLine[] | null {
  if (!Number.isInteger(anchor.start) || !Number.isInteger(anchor.end) || anchor.start < 1 || anchor.end < anchor.start) return null
  if (anchor.side !== 'LEFT' && anchor.side !== 'RIGHT') return null
  const side = anchor.side === 'LEFT' ? 'o' : 'n'
  for (const hunk of hunks) {
    const rows = hunk.filter((row) => row[side] != null && row[side]! >= anchor.start && row[side]! <= anchor.end)
    if (rows.length === anchor.end - anchor.start + 1) return rows
  }
  return null
}

export function diffOutline(diff: string) {
  const rows = [...parseDiff(diff).values()][0] ?? []
  const declarations = /^\s*(?:(?:export|default|public|private|protected|static|abstract|async)\s+)*(?:class|function|def|fn|func|struct|interface|enum|trait)\s+([\w$]+)/u
  return [...diff.matchAll(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@([^\r\n]*)/gm)].flatMap((m, hunk) => {
    const label = m[3]?.trim()
    if (label) return [{ label, hunk, oldLine: Number(m[1]), newLine: Number(m[2]) }]
    return (rows[hunk] ?? []).filter((row) => row.n !== null && declarations.test(row.text))
      .map((row) => ({ label: row.text.trim(), hunk, oldLine: row.o ?? Number(m[1]), newLine: row.n! }))
  })
}

const quotedPath = /^"((?:\\.|[^"\\])*)"/
const pathEscapes: Record<string, string> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' }

function readPath(field: string | undefined) {
  if (!field) return ''
  const quoted = quotedPath.exec(field)
  if (!quoted) return field.replace(/\t.*$/, '')
  const encoder = new TextEncoder()
  const bytes: number[] = []
  for (const part of quoted[1]!.matchAll(/\\([0-7]{3}|.)|[^\\]+/gs)) {
    const escape = part[1]
    if (escape && /^[0-7]{3}$/.test(escape)) bytes.push(parseInt(escape, 8))
    else bytes.push(...encoder.encode(escape ? pathEscapes[escape] ?? escape : part[0]))
  }
  return new TextDecoder().decode(Uint8Array.from(bytes))
}

function filePaths(header: string) {
  const field = /^diff --git (.*)$/m.exec(header)?.[1] ?? ''
  // Unquoted names can contain " b/". Equal halves identify the common non-rename case.
  const separator = field.length % 2 ? (field.length - 1) / 2 : -1
  const paired = separator >= 0 && field.startsWith(' b/', separator) && field.slice(2, separator) === field.slice(separator + 3)
  const fields = paired ? [field.slice(0, separator), field.slice(separator + 1)] : /^(?:"(?:\\.|[^"\\])*"|a\/.*?) (?=b\/|"b\/)/.exec(field)
  const from = readPath(/^--- (.*)$/m.exec(header)?.[1])
  const to = readPath(/^\+\+\+ (.*)$/m.exec(header)?.[1])
  const before = readPath(/^(?:rename|copy) from (.*)$/m.exec(header)?.[1]) || (from.startsWith('a/') ? from.slice(2) : '') ||
    readPath(paired ? fields?.[0] : fields?.[0]?.slice(0, -1)).replace(/^a\//, '')
  const after = readPath(/^(?:rename|copy) to (.*)$/m.exec(header)?.[1]) || (to.startsWith('b/') ? to.slice(2) : '') ||
    readPath(paired ? fields?.[1] : field.slice(fields?.[0]?.length ?? field.length)).replace(/^b\//, '')
  return { before, after, path: after || before || 'unknown' }
}

export function splitDiffByFile(diff: string) {
  return diff.split(/(?=^diff --git )/m).filter((c) => c.startsWith('diff --git ')).map((chunk) => {
    const header = chunk.split(/^@@ /m, 1)[0]!
    const { path } = filePaths(header)
    const status: 'added' | 'deleted' | 'renamed' | 'modified' = /^new file mode/m.test(header) ? 'added' : /^deleted file mode/m.test(header) ? 'deleted' : /^rename to /m.test(header) ? 'renamed' : 'modified'
    const body = chunk.slice(header.length)
    return { path, status, diff: chunk, added: body.match(/^\+/gm)?.length ?? 0, removed: body.match(/^-/gm)?.length ?? 0 }
  })
}

export function prefixDiffPaths(diff: string, prefix: string) {
  const format = (path: string) => /[\r\n\t"\\]/.test(path) ? JSON.stringify(path) : path
  return splitDiffByFile(diff).map((file) => {
    const header = file.diff.split(/^@@ /m, 1)[0]!
    const { before, after } = filePaths(header)
    const tagged = header.replace(/^diff --git .*$/m, `diff --git ${format('a/' + prefix + '/' + (before || file.path))} ${format('b/' + prefix + '/' + (after || file.path))}`)
      .replace(/^(--- |\+\+\+ )(.*)$/gm, (line, mark: string, field: string) => {
        const path = readPath(field)
        return path === '/dev/null' ? line : mark + format(path.slice(0, 2) + prefix + '/' + path.slice(2))
      })
      .replace(/^((?:rename|copy) (?:from|to) )(.*)$/gm, (_line, mark: string, field: string) => mark + format(prefix + '/' + readPath(field)))
    return tagged + file.diff.slice(header.length)
  }).join('')
}

export function parseDiff(diff: string): Map<string, DLine[][]> {
  const files = new Map<string, DLine[][]>()
  let before = ''
  let path = ''
  let cur: DLine[] | null = null
  let o = 0
  let n = 0
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) { before = ''; path = ''; cur = null; continue }
    if (!cur && l.startsWith('--- ')) { before = readPath(l.slice(4)).replace(/^a\//, ''); continue }
    if (!cur && l.startsWith('+++ ')) {
      const after = readPath(l.slice(4))
      path = after === '/dev/null' ? before : after.replace(/^b\//, '')
      files.set(path, [])
      continue
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l)
    if (h && files.has(path)) { o = Number(h[1]); n = Number(h[2]); cur = []; files.get(path)!.push(cur); continue }
    if (!cur) continue
    if (l.startsWith('+')) cur.push({ t: '+', o: null, n: n++, text: l.slice(1) })
    else if (l.startsWith('-')) cur.push({ t: '-', o: o++, n: null, text: l.slice(1) })
    else if (l.startsWith(' ')) cur.push({ t: ' ', o: o++, n: n++, text: l.slice(1) })
  }
  return files
}

// An abbreviated path is useful only when it identifies a single file.
export function matchPath(paths: string[], name: string) {
  if (paths.includes(name)) return name
  const candidates = paths.filter((p) => p.endsWith('/' + name) || name.endsWith('/' + p))
  return candidates.length === 1 ? candidates[0] : undefined
}

const prLink = /^(?:https:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)(?:[/?#].*)?$/i

export function removeReviewLink(input: string, url: string) {
  return input.split(/([\s,]+)/).filter((token) => {
    const match = prLink.exec(token)
    return !match || `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}` !== url
  }).join('').replace(/^[\s,]+|[\s,]+$/g, '').replace(/,\s*,/g, ',')
}

export function reviewLinks(input: string) {
  const urls = new Set<string>()
  const words: string[] = []
  for (const token of input.trim().split(/[\s,]+/).filter(Boolean)) {
    const m = prLink.exec(token)
    if (!m) {
      if (/^(https?:\/\/|github\.com\/)/i.test(token)) return { urls: [], focus: '', error: 'Use a GitHub pull request link for each change.' }
      words.push(token)
      continue
    }
    urls.add(`https://github.com/${m[1]}/${m[2]}/pull/${m[3]}`)
  }
  const focus = words.join(' ').replace(/^(review\s+)?(for|on|about|focus(ing)? on)\s+/i, '').slice(0, 300)
  if (!urls.size && words.length) return { urls: [], focus, error: 'Add a GitHub pull request link. Text after it sets what to focus on.' }
  const tags = [...urls].map((u) => u.toLowerCase().split('/').slice(-3).join('/'))
  if (tags.length > 6) return { urls: [], focus, error: 'Choose up to six pull requests.' }
  if (new Set(tags).size !== tags.length) return { urls: [], focus, error: 'Review matching repository names and PR numbers separately.' }
  return { urls: [...urls], focus, error: '' }
}
