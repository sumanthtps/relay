import { reviewLinks } from './reviewDiff'
import { ticketLink } from './tickets'

// Decides where a message typed on Home goes, from its words alone. No model is asked.
export type JobKind = 'chat' | 'project' | 'review' | 'ticket' | 'task' | 'mac' | 'find'
export interface Aim { kind: JobKind; place: string; at: number; word: string }
export interface Job { from: number; to: number; text: string; kind: JobKind; place: string; at: number; word: string }
export interface BoltProject { id: string; name: string }

// A project with an everyday name is only meant when the sentence says so: "in notes", "the notes project".
const PLAIN = new Set('app apps blog book books budget chat code client data demo design dev docs draft drafts files home learning main misc new notes personal plan plans play project projects prototype sandbox scratch server site stuff temp test tests tools travel ui web website work'.split(' '))
const COMMON = new Set('about above add adds after again also another answer asked before being below better bring build change changes chat check clean could create delete does doing done draft during every explain failed feature files find first fixed fixes from have help idea ideas into issue issues just know latest like list look make move need next other page pages plan please project question read ready review screen should show small some start still task tests text that their them then there these thing things this thread today under update updates using version want week what when where which will with without work working would write'.split(' '))
const FILES = /\b(?:files?|docs?|documents?|slides?|decks?|sheets?|spreadsheets?|pdfs?|images?|pictures?|photos?|screenshots?|presentations?|reports?)\b/i
const FIND = /^\s*(?:please\s+)?(find|where(?:'s|’s|\s+is|\s+are|\s+did))\b/i
const REMIND = /\b(remind me|don(?:'|’)?t let me forget)\b/i
const APPS = 'app store|calendar|chrome|figma|finder|keynote|mail|maps|messages|music|notes|notion|numbers|pages|photos|preview|reminders|safari|slack|spotify|system settings|terminal|xcode|zoom'
const MAC = new RegExp(`\\bon (?:my|this) mac\\b|^\\s*(?:please\\s+)?(?:open|launch|quit)\\s+(?:${APPS})\\b`, 'i')
const LINK = /(?:https:\/\/)?github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\S*/i

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const edge = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, 'iu')

function named(text: string, projects: BoltProject[]): Aim | null {
  let best: Aim | null = null
  for (const p of projects) {
    const parts = p.name.trim().split(/[\s_-]+/).filter(Boolean).map(escape)
    if (!parts.length || p.name.trim().length < 3) continue
    const name = parts.join('[\\s_-]+')
    const m = parts.length === 1 && PLAIN.has(p.name.trim().toLowerCase())
      ? edge(`(?<=\\b(?:in|on|for)\\s+(?:the\\s+|my\\s+)?)${name}(?=\\s*(?:$|[.,;:!?]|project\\b|and also\\b))|${name}(?=\\s+project\\b)`).exec(text)
      : edge(name).exec(text)
    if (m && (!best || m[0].length > best.word.length)) best = { kind: 'project', place: p.id, at: m.index, word: m[0] }
  }
  return best
}

// Words that keep coming up in one project's chats and nowhere else.
export function habits(titles: { projectId: string | null; title: string }[]): Map<string, string> {
  const seen = new Map<string, Map<string | null, number>>()
  for (const { projectId, title } of titles)
    for (const word of new Set(title.toLowerCase().match(/[\p{L}]{5,}/gu) ?? [])) {
      if (COMMON.has(word) || PLAIN.has(word)) continue
      const by = seen.get(word) ?? new Map<string | null, number>()
      by.set(projectId, (by.get(projectId) ?? 0) + 1)
      seen.set(word, by)
    }
  const out = new Map<string, string>()
  for (const [word, by] of seen) {
    const [only] = [...by]
    if (by.size === 1 && only![0] && only![1] >= 2) out.set(word, only![0])
  }
  return out
}

function habit(text: string, known: Map<string, string>): Aim | null {
  for (const m of text.matchAll(/[\p{L}]{5,}/gu)) {
    const place = known.get(m[0].toLowerCase())
    if (place) return { kind: 'project', place, at: m.index, word: m[0] }
  }
  return null
}

export function aim(text: string, projects: BoltProject[], known: Map<string, string>, teams: Record<string, string> = {}): Aim | null {
  const ticket = ticketLink(text)
  if (ticket) {
    // A named project, then the team's last one, then familiar words in the title, then the project used last.
    const rest = `${text.replace(ticket.word, ' ')} ${ticket.slug}`
    const team = projects.find((p) => p.id === teams[ticket.team])?.id
    const place = named(rest, projects)?.place ?? team ?? habit(rest, known)?.place ?? projects[0]?.id ?? 'open'
    return { kind: 'ticket', place, at: ticket.at, word: ticket.word }
  }
  const link = LINK.exec(text)
  if (link && !reviewLinks(text).error) return { kind: 'review', place: 'review', at: link.index, word: link[0] }
  const remind = REMIND.exec(text)
  if (remind) return { kind: 'task', place: 'dia', at: remind.index, word: remind[0] }
  const project = named(text, projects)
  if (project) return project
  const mac = MAC.exec(text)
  if (mac) return { kind: 'mac', place: 'dia', at: mac.index + mac[0].search(/\S/), word: mac[0].trim() }
  const find = FIND.exec(text)
  if (find && FILES.test(text)) return { kind: 'find', place: 'taxila', at: find.index + find[0].length - find[1]!.length, word: find[1]! }
  return habit(text, known)
}

const KIND: Record<string, JobKind> = { chat: 'chat', review: 'review', dia: 'mac', taxila: 'find' }

// One message is one job, unless its parts each name a different place.
export function route(text: string, projects: BoltProject[], known: Map<string, string>, picks: Record<number, string> = {}, teams: Record<string, string> = {}): Job[] {
  if (!text.trim()) return []
  const whole = { from: 0, to: text.length }
  const cut = (re: RegExp) => {
    const parts: { from: number; to: number }[] = []
    let from = 0
    for (const m of text.matchAll(re)) { parts.push({ from, to: m.index }); from = m.index + m[0].length }
    parts.push({ from, to: text.length })
    return parts.filter((p) => text.slice(p.from, p.to).trim())
  }
  const see = (p: { from: number; to: number }) => aim(text.slice(p.from, p.to), projects, known, teams)
  let parts = [whole]
  // Commands belong to a chat, whatever they mention.
  const command = /^\s*[/$][\w:.-]+/.test(text)
  if (!command) {
    const lines = text.includes('\n') ? cut(/\n+/g) : []
    if (lines.length > 1 && lines.length <= 4 && lines.every(see)) parts = lines
    else parts = cut(/[,;]?\s+and also\s+/gi)
    // A part that names nothing, or the same place, stays with the one before it.
    const joined: typeof parts = []
    let last: string | undefined
    for (const p of parts) {
      const next = see(p)
      const key = next && `${next.kind}:${next.place}`
      if (joined.length && (!key || key === last)) joined.at(-1)!.to = p.to
      else { joined.push({ ...p }); last = key ?? undefined }
    }
    parts = joined.length > 1 && joined.every(see) ? joined : [whole]
  }
  return parts.map((p, i): Job => {
    const slice = text.slice(p.from, p.to)
    const found = command ? null : aim(slice, projects, known, teams)
    const picked = picks[i]
    if (picked && found?.kind === 'ticket' && !KIND[picked]) return { ...p, text: slice.trim(), ...found, place: picked, at: p.from + found.at }
    if (picked && picked !== found?.place) return { ...p, text: slice.trim(), kind: KIND[picked] ?? 'project', place: picked, at: -1, word: '' }
    return found ? { ...p, text: slice.trim(), ...found, at: p.from + found.at } : { ...p, text: slice.trim(), kind: 'chat', place: 'chat', at: -1, word: '' }
  })
}

export const reminder = (text: string) => text.replace(/^[\s\S]*?\b(?:please\s+)?(?:remind me|don(?:'|’)?t let me forget)\s*(?:to\b|that\b|about\b)?\s*/i, (lead) => /^\s*(?:please\s+)?(?:remind|don)/i.test(lead) ? '' : lead).trim() || text.trim()

const NOISE = /^(?:please|find|where|where's|where’s|is|are|did|the|a|an|my|our|that|this|those|these|i|we|you|made|make|put|save|saved|with|for|about|from|of|in|on|to|me)$/i
export const searchWords = (text: string) => (text.match(/[\p{L}\p{N}'’._-]+/gu) ?? []).filter((w) => !NOISE.test(w) && !FILES.test(w)).join(' ').replace(/[.]+$/, '')
