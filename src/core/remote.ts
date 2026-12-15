import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { cleanEnv } from './env'

export interface RemoteState {
  key: string
  running: boolean
  url: string | null
  output: string
  error: string | null
  question: string | null
  connected: boolean
}

export class RemoteControl extends EventEmitter {
  private procs = new Map<string, { proc: ChildProcessWithoutNullStreams; state: RemoteState }>()

  state(key: string): RemoteState {
    return this.procs.get(key)?.state ?? { key, running: false, url: null, output: '', error: null, question: null, connected: false }
  }

  start(key: string, bin: string, cwd: string, name: string, permissionMode = 'default'): RemoteState {
    if (this.procs.get(key)?.state.running) return this.state(key)
    const proc = spawn(bin, ['remote-control', '--name', name, '--permission-mode', permissionMode], { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
    const state: RemoteState = { key, running: true, url: null, output: '', error: null, question: null, connected: false }
    this.procs.set(key, { proc, state })
    const onData = (d: Buffer) => {
      const t = d.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      state.output = (state.output + t).slice(-4000)
      const url = t.match(/https:\/\/claude\.ai\/[^\s"']+/)
      if (url && !state.url) state.url = url[0]
      if (/Connected/.test(t)) state.connected = true
      const q = state.output.match(/([^\n]*\?)\s*\(y\/n\)\s*$/)
      state.question = q ? q[1].trim() : null
      this.emit('state', { ...state })
    }
    proc.stdout.on('data', onData)
    proc.stderr.on('data', onData)
    proc.on('exit', (code) => {
      state.running = false
      if (code && code !== 0 && !state.error) state.error = state.output.trim().split('\n').slice(-2).join(' ').slice(0, 300) || `exited with ${code}`
      this.emit('state', { ...state })
    })
    proc.on('error', (e) => {
      state.running = false
      state.error = e.message
      this.emit('state', { ...state })
    })
    this.emit('state', { ...state })
    return { ...state }
  }

  answer(key: string, yes: boolean): RemoteState {
    const p = this.procs.get(key)
    if (p && p.state.running && p.state.question) {
      p.proc.stdin.write(yes ? 'y\n' : 'n\n')
      p.state.question = null
      p.state.output += yes ? 'y\n' : 'n\n'
      this.emit('state', { ...p.state })
    }
    return this.state(key)
  }

  stop(key: string): RemoteState {
    const p = this.procs.get(key)
    if (p && p.state.running) p.proc.kill('SIGTERM')
    return this.state(key)
  }

  stopAll(): void {
    for (const k of this.procs.keys()) this.stop(k)
  }
}
