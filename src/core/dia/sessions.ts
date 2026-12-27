import type { Pilot } from './pilot'

export interface Past { task: string; say: string; ok: boolean }

const short = (s: string, n: number) => { const line = s.replace(/\s+/g, ' ').trim(); return line.length > n ? line.slice(0, n) + '…' : line }

// What a new session has to know about the tasks before it, so "close it again" still makes sense.
export const recap = (past: Past[]) => !past.length ? '' : `Earlier tasks, oldest first, only so you know what words like it or that one mean. They are over: do nothing about them. What they say about the screen is out of date: read it again from the window now, and if it is not there, look for it.\n${past.slice(-4).map((p) => `- ${JSON.stringify(short(p.task, 200))}: ${p.ok ? '' : 'not finished. '}${short(p.say, 300)}`).join('\n')}\n`

// Everything a session has read stays in it and is sent again with every answer, so one session for the whole day gets slow and mixes tasks up.
// Each task gets a new one, opened in the background while the old one can still be used.
export class Sessions {
  private now?: Promise<Pilot>
  private spare?: Promise<Pilot>
  private ready = false
  private key = ''
  private open?: () => Promise<Pilot>
  private turns = 0

  // Idle means nobody is using the current session, so it can be swapped.
  constructor(private idle: () => boolean, private swapped: () => void) {}

  get current(): Promise<Pilot> | undefined { return this.now }
  get used(): number { return this.turns }

  get(key: string, open: () => Promise<Pilot>): Promise<Pilot> {
    if (this.now && this.key === key) return this.now
    this.close()
    this.key = key
    this.open = open
    return this.use(open())
  }

  // The current session has done its work. A broken one is not used again, not even for a moment.
  renew(broken = false): void {
    if (!this.now || !this.open) return
    if (broken) { const { key, open } = this; this.close(); this.key = key; this.open = open; void this.use(open()); return }
    if (this.spare) { this.swap(); return }
    const spare = (this.spare = this.open())
    this.ready = false
    spare.then(() => { if (this.spare === spare) { this.ready = true; this.swap() } }, () => { if (this.spare === spare) this.spare = undefined })
  }

  close(): void {
    for (const p of [this.now, this.spare]) void p?.then((x) => x.close(), () => undefined)
    this.now = this.spare = this.open = undefined
    this.ready = false
    this.key = ''
    this.swapped()
  }

  private swap(): void {
    if (!this.spare || !this.ready || !this.idle()) return
    const old = this.now, next = this.spare
    this.spare = undefined
    this.ready = false
    this.swapped()
    void old?.then((p) => p.close(), () => undefined)
    void this.use(next)
  }

  private use(opening: Promise<Pilot>): Promise<Pilot> {
    this.turns = 0
    const counted: Promise<Pilot> = opening.then((p) => ({ ...p, turn: (input) => { if (this.now === counted) this.turns++; return p.turn(input) } }))
    this.now = counted
    counted.catch(() => { if (this.now === counted) this.now = undefined })
    return counted
  }
}
