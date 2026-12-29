import type { Plan } from './types'

export interface BriefNote { decided: string[]; open: string[]; example?: string; asks?: string[] }
export interface BriefEntry extends BriefNote {
  planId: string
  sessionId: string
  title: string
  files: string[]
  state: 'done' | 'ready' | 'merged'
  at: number
}

export const ASKED = 'Needs an answer: '

export const BRIEF_ASK = `After your answer, add one last block for the other threads in this project, exactly in this form:
<brief>
decided: one short decision or finding they need, if any
open: one short thing still open, if any
you: one question only the person can answer, with the choices, or one step only they can do, if you need it to go on or to finish
example: if your changes in this thread make something behave differently, one worked example with real values: what happens now, then what happened before
</brief>
Use at most three "decided:" lines and two "open:" lines and two "you:" lines, each under 25 words, and one "example:" line under 45 words, in plain words for someone who does not read code. Take its values from a run where you can, and never guess them. Leave out lines with nothing to say. Never put secrets in it.`

const lines = (body: string, key: string, max: number, room = 240) => [...body.matchAll(new RegExp(`^\\s*[-*]?\\s*${key}:\\s*(.+)$`, 'gim'))]
  .map((m) => m[1].trim().slice(0, room)).filter((x) => !/^(none|nothing|n\/?a|-)\.?$/i.test(x)).slice(0, max)

export function takeBrief(text: string): { text: string; note: BriefNote | null } {
  const at = text.lastIndexOf('<brief>')
  if (at < 0) return { text, note: null }
  const end = text.indexOf('</brief>', at)
  const body = text.slice(at + 7, end < 0 ? undefined : end)
  const rest = (text.slice(0, at) + (end < 0 ? '' : text.slice(end + 8))).trimEnd()
  const example = lines(body, 'example', 1, 480)[0]
  const asks = lines(body, 'you', 2)
  return { text: rest, note: { decided: lines(body, 'decided', 3), open: lines(body, 'open', 2), ...(example ? { example } : {}), ...(asks.length ? { asks } : {}) } }
}

// Hide the block while it is still being written.
const TAGS = ['<brief>', '<goal>']
export const hideBrief = (text: string): string => {
  const at = Math.min(...TAGS.map((t) => text.lastIndexOf(t)).filter((n) => n >= 0), text.length)
  if (at < text.length) return text.slice(0, at).trimEnd()
  const open = text.lastIndexOf('<')
  return open >= 0 && TAGS.some((t) => t.startsWith(text.slice(open))) ? text.slice(0, open).trimEnd() : text
}

export function briefText(entries: BriefEntry[], except?: string, room = 4000): string {
  const out: string[] = []
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    if (e.planId === except) continue
    const files = e.files.length ? ` Changed ${e.files.slice(0, 6).join(', ')}${e.files.length > 6 ? ` and ${e.files.length - 6} more` : ''}${e.state === 'ready' ? ' (not merged into the project yet)' : ''}.` : ''
    const item = `- ${e.title}:${e.decided.length ? ' ' + e.decided.join(' ') : ''}${files}${e.open.length ? ` Still open: ${e.open.join(' ')}` : ''}`
    if (item.length > room) break
    room -= item.length
    out.push(item)
  }
  return out.join('\n')
}

export const threadFiles = (p: Plan): string[] => p.diff?.files.map((f) => f.path) ??
  [...new Set(p.rows.flatMap((r) => r.evidence?.files ?? []))].map((f) => projectFile(p, f) ?? f)

// A file the way the project names it, wherever the thread's copies are.
export function projectFile(p: Plan, file: string): string | null {
  for (const t of p.trees ?? []) {
    const at = file.startsWith('/') ? relativeTo(file, t.path) : null
    if (at !== null) return `${t.name}/${at}`
  }
  return relativeTo(file, p.tree?.path) ?? relativeTo(file, p.workspace)
}

// Where a changed file is on disk once it is merged.
export function mergedFile(p: Plan, path: string): string {
  const t = p.trees?.find((x) => path.startsWith(`${x.name}/`))
  return t ? `${t.root}/${path.slice(t.name!.length + 1)}` : `${p.workspace}/${path}`
}

export function relativeTo(file: string, root: string | undefined): string | null {
  if (!root) return null
  if (!file.startsWith('/')) return file
  const base = root.replace(/\/$/, '') + '/'
  // macOS reports /tmp and /var folders with and without /private.
  for (const [f, b] of [[file, base], [file.replace(/^\/private/, ''), base.replace(/^\/private/, '')]]) if (f.startsWith(b)) return f.slice(b.length)
  return null
}
