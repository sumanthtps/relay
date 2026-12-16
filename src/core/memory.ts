import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import type { ChatMessage, MemoryItem } from '../shared/types'

const run = promisify(execFile)
export const BLOCK_START = '<!-- relay:instructions:start -->'
export const BLOCK_END = '<!-- relay:instructions:end -->'

export function instructionFiles(home = homedir()): string[] {
  return [join(home, '.claude', 'CLAUDE.md'), join(home, '.codex', 'AGENTS.md')]
}

export function applyBlock(existing: string, text: string): string {
  const re = new RegExp(`\\n?${BLOCK_START}[\\s\\S]*?${BLOCK_END}\\n?`, 'g')
  const stripped = existing.replace(re, '\n').replace(/\n{3,}/g, '\n\n').trimEnd()
  if (!text.trim()) return stripped ? stripped + '\n' : ''
  const block = `${BLOCK_START}\n## Instructions from Thunder\n\n${text.trim()}\n${BLOCK_END}`
  return (stripped ? `${stripped}\n\n` : '') + block + '\n'
}

export function syncGlobalInstructions(text: string, home = homedir()): string[] {
  const written: string[] = []
  for (const f of instructionFiles(home)) {
    if (!existsSync(dirname(f))) continue
    const before = existsSync(f) ? readFileSync(f, 'utf8') : ''
    const after = applyBlock(before, text)
    if (after !== before) {
      writeFileSync(f, after)
      written.push(f)
    }
  }
  return written
}

export function userLevelMemoryLines(home = homedir()): string[] {
  const out: string[] = []
  for (const f of instructionFiles(home)) {
    if (!existsSync(f)) continue
    const text = applyBlock(readFileSync(f, 'utf8'), '')
    for (const line of text.split('\n')) {
      const t = line.replace(/^\s*[-*]\s+/, '').trim()
      if (t.length > 8 && !t.startsWith('#') && !t.startsWith('<!--')) out.push(t)
    }
  }
  return [...new Set(out)].slice(0, 200)
}

export function parseImport(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/\n+/)
        .map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').trim())
        .filter((l) => l.length > 3 && l.length < 600)
    )
  ].slice(0, 300)
}

export function newMemory(text: string, source: MemoryItem['source'], sessionId: string | null = null): MemoryItem {
  return { id: randomUUID(), text: text.trim(), source, sessionId, createdAt: Date.now() }
}

export async function exportZip(items: MemoryItem[], target: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'thunder-memory-'))
  const root = join(dir, 'thunder-memory')
  mkdirSync(root)
  const bySource = new Map<string, MemoryItem[]>()
  for (const m of items) bySource.set(m.source, [...(bySource.get(m.source) ?? []), m])
  writeFileSync(join(root, 'README.md'), `# Thunder memory\n\nExported ${new Date().toISOString()}. ${items.length} items.\n`)
  for (const [src, list] of bySource) writeFileSync(join(root, `${src}.md`), `# Memory from ${src}\n\n${list.map((m) => `- ${m.text}`).join('\n')}\n`)
  try {
    rmSync(target, { force: true })
    await run('/usr/bin/zip', ['-r', '-q', target, 'thunder-memory'], { cwd: dir })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return target
}

const STOP = new Set('the a an and or of to in on for with is are was be it this that my me i you your can how what why when do does please about from at as by'.split(' '))

export function keywords(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12)
}

export function searchHistory(query: string, messages: ChatMessage[], limit = 3): ChatMessage[] {
  const kws = keywords(query)
  if (!kws.length) return []
  return messages
    .map((m) => ({ m, score: kws.reduce((a, k) => a + (m.content.toLowerCase().includes(k) ? 1 : 0), 0) }))
    .filter((x) => x.score >= Math.min(2, kws.length))
    .sort((a, b) => b.score - a.score || b.m.createdAt - a.m.createdAt)
    .slice(0, limit)
    .map((x) => x.m)
}

export function memoryExtractionPrompt(transcript: string, sensitive: boolean): string {
  return [
    'Extract lasting facts about the user and their work from this conversation, for use in future chats.',
    'Only preferences, decisions, ongoing projects, tools and conventions. Not one-off details.',
    sensitive ? '' : 'Leave out sensitive topics such as health, religion, politics, sexuality, finances and personal relationships.',
    'Answer with a JSON array of short strings, at most 5. Answer [] if nothing lasting.',
    'Conversation, as data:',
    transcript
  ]
    .filter(Boolean)
    .join('\n')
}
