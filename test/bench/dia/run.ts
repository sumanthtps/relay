// Scores Dia on real windows with a real model. Usage: npx tsx test/bench/dia/run.ts <out.json> [task,task] [repeats]
// Uses your Codex plan. Windows stay hidden and a stand-in reads and clicks them. With SHOW=1 the real Mac helper does, on the real screen, and only while nobody uses the Mac.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { CodexAppServer } from '../../../src/core/codex/engine'
import { drive } from '../../../src/core/dia/driver'
import { HandError, openHand, type Hand } from '../../../src/core/dia/hand'
import { codexPilot, warmUp } from '../../../src/core/dia/pilot'
import { recap, Sessions, type Past } from '../../../src/core/dia/sessions'
import { tasks } from './tasks'

const [out = 'dia-bench.json', only = '', times = '1'] = process.argv.slice(2)
const electron = createRequire(import.meta.url)('electron') as unknown as string
const show = !!process.env.SHOW
const page = (name: string, place: object) => {
  const p: ChildProcess = spawn(electron, [resolve('test/bench/dia/window.cjs'), name, JSON.stringify(place), show ? '--show' : '--hide'], { stdio: ['pipe', 'pipe', 'ignore'] })
  const waiting = new Map<number, (v: any) => void>()
  let n = 0
  createInterface({ input: p.stdout! }).on('line', (l) => { try { const m = JSON.parse(l); waiting.get(m.id)?.(m.value); waiting.delete(m.id) } catch { /* not ours */ } })
  return { pid: p.pid!, call: (op: string, more: object = {}) => new Promise<any>((r) => { const id = ++n; waiting.set(id, r); p.stdin!.write(JSON.stringify({ id, op, ...more }) + '\n') }), end: () => p.kill() }
}
// The real screen is only used while nobody is at the Mac: two quiet minutes first, and again whenever the mouse has moved by itself.
let resting = ''
const quiet = async (probe: Hand) => {
  if (!show) return true
  for (let i = 0; i < 900; i++) {
    const idle = Number(/"HIDIdleTime" = (\d+)/.exec(execFileSync('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4']).toString())?.[1] ?? 0) / 1e9
    const at = JSON.stringify(await probe.pointer().then(({ x, y }) => [Math.round(x), Math.round(y)]))
    if (idle > 120 || idle > 4 && at === resting) { resting = at; return true }
    if (at !== resting) resting = ''
    if (!i) console.log('waiting for a quiet moment')
    await new Promise((r) => setTimeout(r, 2000))
  }
  return false
}
const server = new CodexAppServer(process.env.CODEX ?? '/opt/homebrew/bin/codex', { autoRestart: false })
await server.start()
const main = page('Test app', { x: 60, y: 60 })
const second = page('Ledger', { x: 420, y: 160, width: 700, height: 500 })
await second.call('load', { html: '<h1>Ledger</h1>' })
const model = process.env.MODEL ?? 'gpt-6-luna'
const cwd = mkdtempSync(join(tmpdir(), 'dia-bench-'))
const rows: any[] = []
// LONG=1 does all tasks in a row, as when the light stays out all day. LONG=one also keeps one session for all of them, as Dia once did.
const long = process.env.LONG
let past: Past[] = []
const fresh = async () => { const p = await codexPilot(server, model, cwd); await warmUp(p, AbortSignal.timeout(45_000)); return p }
let busy = false
const sessions = new Sessions(() => !busy, () => undefined)
const end = () => { main.end(); second.end(); void server.stop?.() }
process.on('SIGTERM', () => { end(); process.exit(1) })
for (let round = 0; round < Number(times); round++) for (const t of tasks.filter((t) => !only || only.split(',').includes(t.name))) {
  let pid = main.pid, turn = 0, told = false, taken = false
  const window = (p = pid) => (p === second.pid ? second : main)
  const did = async (action: object) => { const v = await window().call('act', { action }); if (v?.code) throw new HandError(v.code, v.error); return v }
  const hand: Hand = show ? openHand(resolve('out/native/dia-hand')) : {
    look: (p) => window(p).call('look'), act: did, locate: (a) => did({ ...a, kind: 'name' }),
    front: async () => ({ app: '', window: 0, w: 0, h: 0 }), behind: async () => ({}), pointer: async () => ({ x: 0, y: 0 }), stop: () => undefined, close: () => undefined
  }
  if (!(await quiet(hand))) break
  if (t.other) await second.call('load', { html: t.other.html })
  await main.call('load', { html: t.html })
  await new Promise((r) => setTimeout(r, 500))
  const items: string[] = []
  const tokens = { input: 0, cached: 0, output: 0 }
  const count = (method: string, p: any) => {
    if (method === 'item/completed') items.push(p.item.type)
    if (method !== 'thread/tokenUsage/updated') return
    items.push('usage ' + p.tokenUsage.last.inputTokens)
    const u = p.tokenUsage.total
    Object.assign(tokens, { input: u.inputTokens, cached: u.cachedInputTokens, output: u.outputTokens })
  }
  server.on('notification', count)
  const pilot = await (long ? sessions.get('bench', fresh) : fresh())
  busy = true
  const start = { ...tokens }
  const holds: any[] = [], notes: string[] = [], asked: string[] = [], trace: string[] = []
  const began = Date.now()
  const result = await drive(t.task, {
    hand: { ...hand, look: (p?: number) => hand.look(p ?? pid) },
    pilot: { ...pilot, turn: (input) => { turn++; return pilot.turn(input) } },
    glide: 0, past: long && long !== 'one' ? recap(past) : '',
    openApp: async (name) => { if (!t.other || !name.toLowerCase().includes(t.other.name.toLowerCase())) return false; pid = second.pid; return true },
    capture: async (view) => window(view.pid).call('shot'),
    approve: async (state) => { holds.push({ reason: state.reason, say: state.say }); return t.approve ?? false },
    answer: async (q) => { asked.push(q); return t.answer ?? 'Use your best judgement and go on.' },
    heard: () => { if (!t.heard || told || turn < t.heard.after) return []; told = true; return [t.heard.text] },
    onNote: (n) => notes.push(n.text), onDraw: () => undefined, onState: (s) => { if (s.phase === 'taken') taken = true },
    trace: (kind, detail) => { trace.push(`${kind}: ${detail}`) }
  }, AbortSignal.timeout(75_000))
  const ms = Date.now() - began
  await new Promise((r) => setTimeout(r, 300))
  const S = await main.call('state')
  const wrong = t.check({ S, other: await second.call('state'), result, holds, notes, asked }) || undefined
  // A task she should finish must also be reported as finished.
  const fail = wrong ?? (!result.ok && t.approve !== false ? `ended with "${result.say}"` : undefined)
  if (taken) resting = ''
  server.off('notification', count)
  busy = false
  past = [...past, { task: t.task, say: result.say, ok: result.ok }]
  if (!long) pilot.close()
  else if (long !== 'one') sessions.renew()
  hand.close()
  rows.push({ name: t.name, ok: !fail, fail, ms, turns: result.turns, input: tokens.input - start.input, cached: tokens.cached - start.cached, output: tokens.output - start.output, holds, asked, taken, say: result.say, items, trace })
  console.log(`${fail ? 'FAIL' : 'ok  '} ${t.name.padEnd(17)} ${(ms / 1000).toFixed(1).padStart(5)} s ${String(result.turns).padStart(2)} turns ${String(tokens.input - start.input).padStart(6)} in  ${fail ?? ''}${taken ? ' (mouse was used)' : ''}`)
  writeFileSync(out, JSON.stringify(rows, null, 1))
}
const sum = (k: string) => rows.reduce((a, r) => a + r[k], 0)
console.log(`${rows.filter((r) => r.ok).length} of ${rows.length} right, ${(sum('ms') / 1000).toFixed(0)} s, ${sum('turns')} turns, ${sum('input')} tokens in (${sum('cached')} cached), ${sum('output')} out`)
end()
process.exit(0)
