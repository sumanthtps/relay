import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import type { Writable } from 'node:stream'
import { cleanEnv } from './env'
import type { TermInfo } from '../shared/types'

const KEEP = 400_000
// Past this much unread output the shell waits, so a runaway program cannot fill memory.
const AHEAD = 1_000_000
const MOST = 8

interface Term { info: TermInfo; proc: ChildProcess; text: string; shown: boolean; unread: number; out: string; timer?: NodeJS.Timeout }

// Real shells beside a chat. They keep running while you look at something else, and end with Thunder.
export class Terms {
  private all = new Map<string, Term>()
  constructor(private bin: string, private emit: (type: 'term' | 'terms', data: unknown) => void) {}

  list(sessionId: string): TermInfo[] {
    return [...this.all.values()].filter((t) => t.info.sessionId === sessionId).map((t) => ({ ...t.info }))
  }

  open(sessionId: string, folder: string, cols: number, rows: number): string {
    if (this.list(sessionId).length >= MOST) throw new Error('Close a terminal first.')
    const id = randomUUID()
    const shell = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh'
    const lang = process.env.LANG || 'en_US.UTF-8'
    const proc = spawn(this.bin, [shell, String(size(cols, 80)), String(size(rows, 24))], {
      cwd: existsSync(folder) ? folder : homedir(),
      env: cleanEnv(process.env, { TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Thunder', LANG: lang }),
      stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe']
    })
    const n = Math.max(0, ...this.list(sessionId).map((t) => t.n)) + 1
    const t: Term = { info: { id, sessionId, n, busy: false }, proc, text: '', shown: false, unread: 0, out: '' }
    this.all.set(id, t)
    const read = new StringDecoder('utf8')
    proc.stdout!.on('data', (b: Buffer) => this.add(t, read.write(b)))
    proc.stdio[4]!.on('data', (b: Buffer) => { t.info.busy = b.toString().trim().endsWith('1'); this.changed(sessionId) })
    for (const s of [proc.stdin, proc.stdio[3], proc.stdio[4]]) s?.on('error', () => undefined)
    proc.on('error', () => this.gone(t))
    proc.on('close', () => this.gone(t))
    this.changed(sessionId)
    return id
  }

  // What is on it so far. New output follows as events until it is hidden.
  show(id: string): string {
    const t = this.need(id)
    t.shown = true
    t.out = ''
    this.read(t)
    return t.text
  }

  hide(id: string): void {
    const t = this.all.get(id)
    if (!t) return
    t.shown = false
    this.read(t)
  }

  type(id: string, text: string): void { this.need(id).proc.stdin!.write(text) }

  resize(id: string, cols: number, rows: number): void {
    (this.all.get(id)?.proc.stdio[3] as Writable | undefined)?.write(`${size(cols, 80)} ${size(rows, 24)}\n`)
  }

  seen(id: string, n: number): void {
    const t = this.all.get(id)
    if (!t) return
    t.unread = Math.max(0, t.unread - n)
    if (t.unread < AHEAD / 2) t.proc.stdout!.resume()
  }

  clear(id: string): void {
    const t = this.all.get(id)
    if (t) t.text = ''
  }

  close(id: string): void {
    const t = this.all.get(id)
    if (!t) return
    t.proc.stdin!.end()
    this.gone(t)
  }

  forget(sessionId: string): void { for (const t of this.list(sessionId)) this.close(t.id) }
  closeAll(): void { for (const id of [...this.all.keys()]) this.close(id) }

  private need(id: string): Term {
    const t = this.all.get(id)
    if (!t) throw new Error('This terminal has closed.')
    return t
  }

  private read(t: Term): void { t.unread = 0; t.proc.stdout!.resume() }

  private add(t: Term, s: string): void {
    t.text += s
    if (t.text.length > KEEP * 1.5) {
      const cut = t.text.slice(-KEEP)
      t.text = cut.slice(cut.indexOf('\n') + 1)
    }
    if (!t.shown) return
    t.out += s
    t.unread += s.length
    if (t.unread > AHEAD) t.proc.stdout!.pause()
    t.timer ??= setTimeout(() => {
      t.timer = undefined
      if (t.out && t.shown) this.emit('term', { id: t.info.id, text: t.out })
      t.out = ''
    }, 8)
  }

  private gone(t: Term): void {
    if (!this.all.delete(t.info.id)) return
    clearTimeout(t.timer)
    this.changed(t.info.sessionId)
  }

  private changed(sessionId: string): void { this.emit('terms', { sessionId, terms: this.list(sessionId) }) }
}

const size = (n: number, or: number) => Number.isFinite(n) && n >= 2 && n < 2000 ? Math.floor(n) : or
