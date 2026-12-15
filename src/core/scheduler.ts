import { realpathSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import type { EngineId } from '../shared/types'

type WaitReason = 'workspace' | 'provider'
function root(path: string): string {
  try { return realpathSync(path) } catch { return resolve(path) }
}
function overlaps(a: string, b: string): boolean {
  const prefix = (s: string) => s.endsWith(sep) ? s : s + sep
  return prefix(a).startsWith(prefix(b)) || prefix(b).startsWith(prefix(a))
}

type Ticket = {
  waiting?: (reason: WaitReason) => void
  reason?: WaitReason
  engine: EngineId
  writerRoot: string | null
  signal: AbortSignal
  resolve: (release: (() => void) | null) => void
  cancel: () => void
}

// Reserve the provider and workspace together. Waiting for a writer must
// never occupy a provider slot that could be running independent reads.
export class WorkerQueue {
  private pending: Ticket[] = []
  private active = new Set<Ticket>()

  constructor(private limit: () => number) {}

  acquire(engine: EngineId, writerRoot: string | null, signal: AbortSignal, waiting?: Ticket['waiting']): Promise<(() => void) | null> {
    if (signal.aborted) return Promise.resolve(null)
    return new Promise((resolve) => {
      const ticket: Ticket = { engine, writerRoot: writerRoot && root(writerRoot), waiting, signal, resolve, cancel: () => {
        this.pending = this.pending.filter((t) => t !== ticket)
        resolve(null)
      } }
      signal.addEventListener('abort', ticket.cancel, { once: true })
      this.pending.push(ticket)
      this.pump()
    })
  }

  pump(): void {
    const max = Math.min(4, Math.max(1, Math.floor(this.limit()) || 1))
    for (const t of [...this.pending]) {
      const active = [...this.active]
      if (t.signal.aborted) continue
      const writer = t.writerRoot
      const reason = writer && active.some((a) => a.writerRoot && overlaps(a.writerRoot, writer)) ? 'workspace'
        : active.filter((a) => a.engine === t.engine).length >= max ? 'provider' : null
      if (reason) {
        if (reason !== t.reason) {
          t.reason = reason
          t.waiting?.(reason)
        }
        continue
      }
      this.pending.splice(this.pending.indexOf(t), 1)
      t.signal.removeEventListener('abort', t.cancel)
      this.active.add(t)
      t.resolve(() => {
        this.active.delete(t)
        this.pump()
      })
    }
  }
}
