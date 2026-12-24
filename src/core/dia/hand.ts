import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { cleanEnv } from '../env'
import type { DiaView } from '../../shared/dia-guard'

export type HandCode = 'access' | 'front' | 'target' | 'moved' | 'gone' | 'covered' | 'off' | 'disabled' | 'menu' | 'key' | 'password' | 'lines' | 'taken' | 'stopped' | 'look' | 'kind' | 'blocked' | 'error'
export class HandError extends Error {
  constructor(readonly code: HandCode, message: string) { super(message) }
}
export interface HandAction { kind: string; target?: number; x?: number; y?: number; x2?: number; y2?: number; text?: string; replace?: boolean; real?: boolean }
export interface Named { role?: string; name?: string }
export interface Hand {
  look(pid?: number): Promise<DiaView>
  act(action: HandAction): Promise<{ how?: string; value?: string }>
  locate(action: Pick<HandAction, 'target' | 'x' | 'y'>): Promise<{ x?: number; y?: number; at?: Named; target?: Named; focus?: Named }>
  behind(): Promise<{ app?: string }>
  front(): Promise<{ app: string; window: number; w: number; h: number }>
  pointer(): Promise<{ x: number; y: number }>
  stop(): void
  close(): void
}

// `avoid` is read for every request, so a change to the list counts at once, even in the middle of a task.
export function openHand(bin: string, avoid: () => string[] = () => []): Hand {
  let proc: ChildProcessWithoutNullStreams | undefined
  let next = 0
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()
  const drop = (p: ChildProcessWithoutNullStreams, message: string) => {
    if (proc !== p) return
    proc = undefined
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new HandError('error', message)) }
    waiting.clear()
  }
  const start = () => {
    if (proc) return proc
    const p = (proc = spawn(bin, [], { env: cleanEnv() }))
    createInterface({ input: p.stdout }).on('line', (line) => {
      let m: any
      try { m = JSON.parse(line) } catch { return }
      const w = waiting.get(m.id)
      if (!w) return
      waiting.delete(m.id)
      clearTimeout(w.timer)
      if (m.ok) w.resolve(m)
      else w.reject(new HandError(m.code, m.error))
    })
    p.stdin.on('error', () => undefined)
    p.on('error', () => drop(p, 'Dia’s helper is missing. Rebuild Thunder.'))
    p.on('close', () => drop(p, 'Dia’s helper stopped. Try again.'))
    return p
  }
  const call = <T>(op: string, body: object = {}, ms = 15_000) =>
    new Promise<T>((resolve, reject) => {
      const p = start()
      const id = ++next
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new HandError('error', 'That app is not responding.'))
        p.kill()
      }, ms)
      waiting.set(id, { resolve, reject, timer })
      p.stdin.write(JSON.stringify({ ...body, avoid: avoid(), id, op }) + '\n')
    })
  return {
    look: (pid) => call<DiaView>('look', { pid }),
    act: (action) => call('act', action, 15_000 + (action.text?.length ?? 0) * 12),
    locate: (action) => call('act', { ...action, kind: 'name' }),
    behind: () => call('behind'),
    front: () => call('front'),
    pointer: () => call('pointer'),
    stop: () => { if (proc) void call('stop').catch(() => undefined) },
    close: () => { proc?.stdin.end() }
  }
}
