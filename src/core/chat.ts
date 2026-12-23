import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { TurnImage } from './workers'
import type { ChatMessage, EngineId } from '../shared/types'

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

export function loadImages(paths: string[]): TurnImage[] {
  return paths.map((path) => {
    const mediaType = MIME[extname(path).toLowerCase()]
    if (!mediaType || !statSync(path).isFile()) throw new Error(`Cannot attach ${path}`)
    if (statSync(path).size > 20_000_000) throw new Error('Images must be 20 MB or smaller.')
    return { path, mediaType, base64: readFileSync(path).toString('base64') }
  })
}

export function withContext(text: string, quote?: string | null, files: string[] = []): string {
  if (files.length) text = `${text}\n\nAttached files and folders (read them as needed):\n${files.map((f) => `- ${f}`).join('\n')}`
  if (quote) text = `About this excerpt (quoted from the conversation):\n${quote.split('\n').map((l) => `> ${l}`).join('\n')}\n\n${text}`
  return text
}

// One saved wording of a message, with everything that followed it.
export interface Version {
  messages: ChatMessage[]
  native: { engine: EngineId; id: string | null; at: string | null }
}

export interface Versions { current: number; items: Version[] }

const spoken = (m: ChatMessage) => (m.role === 'user' || m.role === 'assistant') && !!m.content.trim() && !m.meta?.streaming

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

// What a new model needs to carry on. Built here, so it costs nothing to write.
export function shortBrief(messages: ChatMessage[], files: string[] = []): string {
  const said = messages.filter(spoken)
  const asks = said.filter((m) => m.role === 'user')
  if (!asks.length) return ''
  const answer = said.findLast((m) => m.role === 'assistant' && !m.meta?.error)
  const parts = [`Started with: ${clip(asks[0]!.content, 400)}`]
  const later = asks.slice(1).slice(-6)
  if (later.length) parts.push(`Then asked:\n${later.map((m) => `- ${clip(m.content, 180)}`).join('\n')}`)
  if (answer) parts.push(`Last answer:\n${answer.content.trim().slice(0, 1600)}`)
  if (files.length) parts.push(`Files made:\n${files.slice(0, 12).map((f) => `- ${f}`).join('\n')}`)
  return parts.join('\n\n')
}

export function wholeChat(messages: ChatMessage[]): string {
  return messages.filter(spoken).map((m) => `## ${m.role === 'user' ? 'User' : 'Assistant'}\n\n${m.content.trim()}`).join('\n\n')
}

export function saveWholeChat(dataDir: string, sessionId: string, messages: ChatMessage[]): string {
  const dir = join(dataDir, 'handover')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, `${sessionId}.md`)
  writeFileSync(path, wholeChat(messages), { mode: 0o600 })
  return path
}
