export type DLine = { t: ' ' | '+' | '-'; o: number | null; n: number | null; text: string }

export function splitDiffByFile(diff: string) {
  return diff.split(/(?=^diff --git )/m).filter((c) => c.startsWith('diff --git ')).map((chunk) => {
    const header = chunk.split(/^@@ /m, 1)[0]!
    const path = /^\+\+\+ b\/(.+)$/m.exec(header)?.[1] ?? /^diff --git a\/.+? b\/(.+)$/m.exec(header)?.[1] ?? 'unknown'
    const status = /^new file mode/m.test(header) ? 'added' : /^deleted file mode/m.test(header) ? 'deleted' : /^rename to /m.test(header) ? 'renamed' : 'modified'
    const body = chunk.slice(header.length)
    return { path: path.trimEnd(), status, diff: chunk, added: body.match(/^\+/gm)?.length ?? 0, removed: body.match(/^-/gm)?.length ?? 0 }
  })
}

export function parseDiff(diff: string): Map<string, DLine[][]> {
  const files = new Map<string, DLine[][]>()
  let path = ''
  let cur: DLine[] | null = null
  let o = 0
  let n = 0
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) { path = ''; cur = null; continue }
    if (!cur && l.startsWith('--- a/')) { path = l.slice(6).trimEnd(); continue }
    if (!cur && l.startsWith('+++ ')) {
      if (l !== '+++ /dev/null') path = l.slice(4).replace(/^b\//, '').trimEnd()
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

export function reviewLinks(input: string) {
  const urls = new Set<string>()
  const words: string[] = []
  for (const token of input.trim().split(/[\s,]+/).filter(Boolean)) {
    const m = /^(?:https:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)(?:[/?#].*)?$/i.exec(token)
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
