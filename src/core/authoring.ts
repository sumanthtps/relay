import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { EngineId } from '../shared/types'

export interface ExtensionDraft {
  kind: 'skill' | 'command'
  engine: EngineId
  name: string
  description: string
  body: string
}

export function createExtension(draft: ExtensionDraft, home = homedir()) {
  const { kind, engine } = draft
  if (!['skill', 'command'].includes(kind) || !['claude', 'codex'].includes(engine)) throw new Error('Choose a type and provider.')
  const name = draft.name.trim()
  const description = draft.description.trim()
  const body = draft.body.trim()
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 63) throw new Error('Use up to 63 lowercase letters, digits and single hyphens.')
  if (!description || description.length > 500 || /[<>\r\n]/.test(description)) throw new Error('Enter a one-line description without angle brackets.')
  if (!body || body.length > 50000) throw new Error('Enter instructions under 50,001 characters.')
  const root = join(home, '.' + engine)
  const skill = join(root, 'skills', name, 'SKILL.md')
  const command = join(root, engine === 'claude' ? 'commands' : 'prompts', name + '.md')
  const file = kind === 'skill' ? skill : command
  if (existsSync(file) || (engine === 'claude' && (existsSync(command) || existsSync(skill)))) throw new Error('This name is already in use. Choose another name.')
  const front = kind === 'skill' ? `name: ${JSON.stringify(name)}\n` : ''
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `---\n${front}description: ${JSON.stringify(description)}\n---\n\n${body}\n`, { flag: 'wx', mode: 0o600 })
  return { file, invoke: (engine === 'claude' ? '/' : kind === 'skill' ? '$' : '/prompts:') + name }
}
