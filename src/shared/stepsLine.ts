import type { RelayEvent } from './types'
import { unwrapShell } from './shell'

const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export const inWords = (n: number) => words[n] ?? String(n)
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

const READS = /^(cat|head|tail|less|sed -n|nl|wc|ls|tree|stat|file)\b/
const FINDS = /^(rg|grep|find|fd|ag)\b/

// What a finished reply did, in one line: "Read 4 files and ran 2 commands, 8 seconds".
export function stepsLine(steps: Pick<RelayEvent, 'kind' | 'payload'>[], seconds: number, failed: number): string {
  const n = { read: 0, find: 0, web: 0, run: 0, change: 0, picture: 0, other: 0 }
  const changed = new Set<string>()
  let edits = 0
  for (const { kind, payload: p } of steps) {
    const tool = String(p.tool ?? '')
    const input = (p.input ?? {}) as { command?: string; file_path?: string }
    const command = typeof input.command === 'string' ? unwrapShell(input.command) : ''
    if (kind === 'error') continue
    if (tool === 'ImageGeneration') n.picture++
    else if (kind === 'diff' && p.picture) continue
    else if (kind === 'diff') for (const f of (p.files as { path: string }[] | undefined) ?? []) changed.add(f.path)
    else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) { edits++; if (input.file_path) changed.add(input.file_path) }
    else if (['WebSearch', 'WebFetch'].includes(tool) || p.state === 'web') n.web++
    else if (tool === 'Read' || READS.test(command)) n.read++
    else if (['Grep', 'Glob'].includes(tool) || FINDS.test(command)) n.find++
    else if (command || tool === 'Bash') n.run++
    else n.other++
  }
  n.change = changed.size || edits
  const parts = [
    n.read && `read ${many(n.read, 'file')}`,
    n.find && `searched ${n.find === 1 ? 'once' : `${n.find} times`}`,
    n.web && `looked at ${many(n.web, 'web page')}`,
    n.run && `ran ${many(n.run, 'command')}`,
    n.change && `changed ${many(n.change, 'file')}`,
    n.picture && `made ${n.picture === 1 ? 'a picture' : `${n.picture} pictures`}`,
    n.other && (n.other === steps.length ? `took ${many(n.other, 'step')}` : `used ${many(n.other, 'other tool')}`)
  ].filter(Boolean) as string[]
  const did = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? `took ${many(steps.length, 'step')}`
  const time = seconds <= 0 ? '' : seconds < 60 ? `, ${many(seconds, 'second')}` : `, ${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${did[0]!.toUpperCase()}${did.slice(1)}${time}${failed ? ` · ${failed} failed` : ''}`
}
