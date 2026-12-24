export type SourceKind = 'repo' | 'notion' | 'slack' | 'linear'
export interface AppSource { id: string; kind: SourceKind; url: string; name: string; on: boolean; syncedAt?: number; stamp?: string; error?: string }
export interface AppNote { id: string; text: string; source: string; kind: SourceKind | 'you' }
export interface AppContext { repo: string; sources: AppSource[]; notes: AppNote[]; forgotten?: string[] }

export const MAX_SOURCES = 6
export const SOURCE_NAMES: Record<SourceKind, string> = { repo: 'Code', notion: 'Notion', slack: 'Slack', linear: 'Linear' }

const words = (text: string) => text.replace(/-?[0-9a-f]{12,32}$/i, '').replace(/[-_]+/g, ' ').trim()

export function readSource(input: string): Omit<AppSource, 'id' | 'on'> | null {
  let url: URL
  try { url = new URL(/^https?:/i.test(input.trim()) ? input.trim() : 'https://' + input.trim()) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.replace(/^www\./, '').toLowerCase()
  const parts = url.pathname.split('/').filter(Boolean)
  const on = (domain: string) => host === domain || host.endsWith('.' + domain)
  let last = parts.at(-1) ?? ''
  try { last = decodeURIComponent(last) } catch { }
  if (host === 'github.com' && parts[1] && /^[\w.-]+$/.test(parts[0]!)) {
    const repo = parts[1].replace(/\.git$/, '')
    return /^[\w.-]+$/.test(repo) ? { kind: 'repo', url: `https://github.com/${parts[0]}/${repo}`, name: `${parts[0]}/${repo}` } : null
  }
  if (!parts.length) return null
  if (on('notion.so') || on('notion.site') || on('notion.com')) return { kind: 'notion', url: url.href, name: words(last) || 'Notion page' }
  if (on('slack.com')) return { kind: 'slack', url: url.href, name: 'Slack channel' }
  if (host === 'linear.app') return { kind: 'linear', url: url.href, name: words(parts[1] === 'issue' ? parts[2] ?? '' : parts[2] ?? last) || 'Linear' }
  return null
}

const COMMON = new Set('the and for with that this from into when then than have has had are was were been will would should could must can not only every each after before about over under more most some any all new use uses used never always keep make makes made file files code'.split(' '))
const terms = (text: string) => new Set((text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.replace(/(?:ies|es|s|ing|ed)$/, '')))

// Reviewers get only the notes that share words with the change. What the person wrote always goes.
export function notesFor(app: AppContext | undefined, change: string, max = 10): AppNote[] {
  if (!app) return []
  const seen = terms(change.slice(0, 200_000))
  const live = new Set(app.sources.filter((source) => source.on).map((source) => source.name))
  return app.notes.filter((note) => note.kind === 'you' || live.has(note.source))
    .map((note) => ({ note, hits: note.kind === 'you' ? 99 : [...terms(note.text)].filter((w) => seen.has(w)).length }))
    .filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits).slice(0, max).map((x) => x.note)
}

const plain = (text: string) => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []

export function repeatsNote(text: string, notes: Pick<AppNote, 'text' | 'kind'>[], run = 7): boolean {
  const said = ' ' + plain(text).join(' ') + ' '
  return notes.some((note) => {
    if (note.kind === 'repo' || note.kind === 'you') return false
    const w = plain(note.text)
    if (w.length < run) return w.length > 3 && said.includes(' ' + w.join(' ') + ' ')
    return w.some((_, i) => i + run <= w.length && said.includes(' ' + w.slice(i, i + run).join(' ') + ' '))
  })
}

export const issueKeys = (text: string) => [...new Set([...text.matchAll(/\b([A-Z][A-Z\d]{1,9}-\d{1,6})\b/g)].map((m) => m[1]!).filter((key) => !/^(UTF|ISO|SHA|RFC|CVE|HTTP|TLS|AES|RSA|WCAG|ES|IPV|GPT)-/.test(key)))].slice(0, 3)
