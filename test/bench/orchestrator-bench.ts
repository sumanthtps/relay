import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeRepo, checkTask, type Task } from './cart'
import { Relay } from '../../src/core/relay'
import type { Plan, RelayEvent } from '../../src/shared/types'

const label = process.argv[2] ?? 'run'
const only = process.argv[3]
const root = mkdtempSync(join(tmpdir(), `relay-bench-${label}-`))
const data = join(root, 'data')

const tasks: { id: Task; prompt: string }[] = [
  { id: 'bugfix', prompt: 'The cart tests fail. Find the bug across src/ and fix it so `npm test` passes. Keep the change minimal.' },
  { id: 'feature', prompt: 'Add a `taxed(items, ratePct)` export to src/cart.js that returns the total plus tax rounded to cents (0.1 means 10%), and add a test for it in test/cart.test.js. Make sure `npm test` passes.' },
  { id: 'research', prompt: 'Read NOTES.md and the source files and write SUMMARY.md in the project root (under 150 words) that explains how totals, cents and discounts work, and lists one risk.' }
]
if (only && !tasks.some((t) => t.id === only)) throw new Error(`Unknown task: ${only}`)

const relay = new Relay(data)
await relay.init()
relay.saveSettings({ onboarded: true, autoApprove: false, defaultPermMode: 'full', memorySearch: false, memoryGenerate: false })
async function runTask(t: typeof tasks[number]) {
  const dir = join(root, t.id)
  makeRepo(dir, t.id)
  const project = relay.db.addProject(dir, t.id)
  const session = relay.createSession({ projectId: project.id, mode: 'on' })
  relay.updateSession(session.id, { permMode: 'full' })
  const started = Date.now()
  const errors: string[] = []
  const onEvent = (e: RelayEvent) => {
    if (e.sessionId === session.id && e.kind === 'error') errors.push(String(e.payload.message ?? '').slice(0, 120))
  }
  relay.on('event', onEvent)
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    relay.stop(session.id)
  }, 15 * 60_000)
  let plans: Plan[]
  try {
    await relay.send(session.id, t.prompt, { forceMode: 'on' })
    for (const plan of relay.db.listPlans(session.id)) {
      if (!timedOut && plan.status === 'draft') await relay.approvePlan(plan.id)
    }
    plans = relay.db.listPlans(session.id)
  } finally {
    relay.off('event', onEvent)
    clearTimeout(timer)
  }
  const check = checkTask(dir, t.id)
  const passed = !timedOut && check.ok && plans.length > 0 && plans.every((p) => p.status === 'done')
  if (!passed) process.exitCode = 1
  const usage = relay.db.db.prepare('SELECT role, engine, model, input, output, cache_read, cache_write, heavy_eq FROM usage WHERE session_id = ?').all(session.id) as any[]
  const tok = (u: any) => u.input + u.output + u.cache_write
  const byRole: Record<string, number> = {}
  for (const u of usage) byRole[`${u.role}:${u.model}`] = (byRole[`${u.role}:${u.model}`] ?? 0) + tok(u)
  const steps = plans.flatMap((p) => p.rows.map((r) => ({ title: r.title, model: r.assignment.model, status: r.status, attempts: r.attempts })))
  const result = { task: t.id, seconds: Math.round((Date.now() - started) / 1000), result: check.detail, passed, timedOut, status: plans.map((p) => p.status).join(','), steps, tokensNoCacheRead: usage.reduce((a, u) => a + tok(u), 0), cacheRead: usage.reduce((a, u) => a + u.cache_read, 0), heavyEq: Math.round(usage.reduce((a, u) => a + u.heavy_eq, 0)), byRole, errors: errors.slice(0, 5) }
  console.log(JSON.stringify(result))
  return result
}
try {
  const results = []
  for (const t of tasks) if (!only || t.id === only) results.push(await runTask(t))
  writeFileSync(join(process.cwd(), `test/bench/result-${label}.json`), JSON.stringify(results, null, 2))
} finally {
  await relay.shutdown()
}
