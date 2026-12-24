import type { EngineId, EngineStatus } from '../shared/types'

interface Allowance { until: number; cap: number; spent: number; from?: number }

// Credits are only spent after a yes, up to an amount, until the plan resets.
export class Credits {
  private given: Partial<Record<EngineId, Allowance>>

  constructor(private status: (e: EngineId) => EngineStatus, private store: { read: () => Partial<Record<EngineId, Allowance>> | null; write: (v: object) => void }) {
    this.given = store.read() ?? {}
  }

  spendable(e: EngineId): boolean {
    const st = this.status(e)
    return st.state === 'exhausted' && !!st.credits?.spendable
  }

  agreed(e: EngineId, now = Date.now()): boolean {
    const a = this.given[e]
    return this.spendable(e) && !!a && a.until > now && this.spent(e) < a.cap
  }

  spent(e: EngineId): number {
    const a = this.given[e], left = this.status(e).credits?.left
    if (!a) return 0
    return e === 'codex' && a.from !== undefined && left !== undefined ? Math.max(a.spent, a.from - left) : a.spent
  }

  agree(e: EngineId, cap: number, now = Date.now()): void {
    const { resetsAt, credits } = this.status(e)
    this.given[e] = { until: resetsAt && resetsAt > now ? resetsAt : now + 30 * 60_000, cap, spent: 0, from: credits?.left }
    this.store.write(this.given)
  }

  // Claude Code reports what a reply cost. Codex reports the balance instead.
  count(e: EngineId, dollars: number): void {
    const a = this.given[e]
    if (!a || !(dollars > 0)) return
    a.spent += dollars
    this.store.write(this.given)
  }
}

export const creditText = (e: EngineId, amount: number) => (e === 'claude' ? `$${amount}` : `${amount} credits`)
