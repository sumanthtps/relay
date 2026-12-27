import { describeView, type DiaView } from '../../shared/dia-guard'
import { sameWords, type Hearing } from '../../shared/dia-ready'
import type { Hand } from './hand'
import type { Pilot } from './pilot'

export const signature = (v: DiaView) => JSON.stringify([v.app, v.title, v.controls.map((c) => [c.role, c.name, c.value, c.selected, c.focused]), v.text])
export const bare = (v: DiaView) => v.controls.filter((c) => !/^(Close|Minimise|Zoom) window$|^Full screen$/.test(c.name)).length + v.text.length < 4
export const opening = (task: string, view: DiaView, picture: boolean, past = '') => `${past}Task: ${task}\nThe window now:\n${describeView(view, picture)}`
export const FORGET = 'The last message was a sentence the user had not finished. Nothing was done about it. Forget it and your answer to it.\n'

// Used once, for the first answer of a task. Undefined means: ask the model as usual.
export interface Head { reply(view: DiaView, signal: AbortSignal): Promise<string | undefined>; forget(): boolean }

interface Draft { words: string; pilot: Pilot; stop: AbortController; view?: DiaView; raw?: Promise<string>; begun: Promise<void>; whole: Promise<boolean>; settle: (whole: boolean) => void }

// Looks at the screen and works out the first steps while the user is still talking. It only reads and thinks: nothing here can act.
export class Readying {
  private draft?: Draft
  // The model has seen a sentence that came to nothing, and has to be told so.
  private loose = false

  constructor(private wait = 1500) {}

  get active(): boolean { return !!this.draft }

  prepare(words: string, hand: Hand, pilot: Pilot, past = ''): void {
    this.drop()
    let settle!: (whole: boolean) => void
    const whole = new Promise<boolean>((r) => { settle = r })
    const d: Draft = { words, pilot, stop: new AbortController(), whole, settle, begun: Promise.resolve() }
    this.draft = d
    d.begun = (async () => {
      // An app that is off limits refuses here, so nothing of it is read or sent.
      const view = await hand.look()
      // Stopping Claude halfway ends its session, and a window without a list needs a picture first. Then looking early is all.
      if (d.stop.signal.aborted || pilot.engine !== 'codex' || bare(view)) return
      const text = (this.loose ? FORGET : '') + opening(words, view, false, past)
      this.loose = true
      d.view = view
      d.raw = pilot.turn({ text, signal: AbortSignal.any([d.stop.signal, AbortSignal.timeout(20_000)]) })
      d.raw.catch(() => undefined)
    })().catch(() => undefined)
  }

  hear(words: string, how: Exclude<Hearing, 'pause'>): void {
    this.draft?.settle(how === 'done' && sameWords(words, this.draft.words))
    if (how === 'changed') this.drop()
  }

  drop(): void {
    this.draft?.settle(false)
    this.draft?.stop.abort()
    this.draft = undefined
  }

  // The conversation starts over with a new session.
  reset(): void { this.drop(); this.loose = false }

  take(task: string, pilot: Pilot): Head {
    const d = this.draft
    const fits = !!d && d.pilot === pilot && sameWords(task, d.words)
    // Kept until it is used, so the end of the sentence still reaches it.
    if (!fits) this.drop()
    const over = () => { if (this.draft === d) this.draft = undefined }
    return {
      reply: async (view, signal) => {
        if (!fits) return
        const stop = () => { d.settle(false); d.stop.abort() }
        signal.addEventListener('abort', stop, { once: true })
        const late = setTimeout(() => d.settle(false), this.wait)
        try {
          await d.begun
          // The window must still be the one she thought about, and the sentence must have ended as she heard it.
          if (d.raw && d.view && d.view.pid === view.pid && signature(d.view) === signature(view) && await d.whole) {
            const raw = await d.raw
            this.loose = false
            return raw
          }
        } catch { signal.throwIfAborted() } finally { over(); clearTimeout(late); signal.removeEventListener('abort', stop) }
        stop()
      },
      forget: () => { if (fits) { over(); d.settle(false); d.stop.abort() } const was = this.loose; this.loose = false; return was }
    }
  }
}
