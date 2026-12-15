import type { EngineId } from '../shared/types'

type Ticket = {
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

  acquire(engine: EngineId, writerRoot: string | null, signal: AbortSignal): Promise<(() => void) | null> {
    if (signal.aborted) return Promise.resolve(null)
    return new Promise((resolve) => {
      const ticket: Ticket = { engine, writerRoot, signal, resolve, cancel: () => {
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
      if (active.filter((a) => a.engine === t.engine).length >= max) continue
      if (t.writerRoot && active.some((a) => a.writerRoot === t.writerRoot)) continue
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
