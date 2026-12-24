// What was said, without capitals and punctuation. "Open Notes." and "open notes" are the same request.
const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''
export const sameWords = (a: string, b: string): boolean => !!plain(a) && plain(a) === plain(b)

export type Hearing = 'pause' | 'changed' | 'done'

// Watches a sentence while it is being said. A pause is a good moment to get ready. More words after it make that useless.
export class Ear {
  private timer?: ReturnType<typeof setTimeout>
  private sent = ''
  private tries = 0
  constructor(private tell: (words: string, how: Hearing) => void) {}

  // She is already busy: only say when the sentence went on after all.
  changed(text: string): void {
    clearTimeout(this.timer)
    if (this.sent && !sameWords(this.sent, text)) { this.tell(text, 'changed'); this.sent = '' }
  }

  words(text: string): void {
    this.changed(text)
    // Each try may cost one answer from the plan, so a slow speaker gets two at most.
    if (this.sent || this.tries >= 2 || plain(text).split(' ').length < 2) return
    this.timer = setTimeout(() => { this.sent = text; this.tries++; this.tell(text, 'pause') }, /[.?!]["”’]?$/.test(text.trim()) ? 150 : 800)
  }

  done(text: string): void {
    clearTimeout(this.timer)
    if (this.sent) this.tell(text, 'done')
    this.sent = ''
    this.tries = 0
  }
}
