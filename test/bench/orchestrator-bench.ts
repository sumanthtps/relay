import { mkdtempSync, mkdirSync, writeFileSync, cpSync, readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { Relay } from '../../src/core/relay'
import type { Plan } from '../../src/shared/types'

const label = process.argv[2] ?? 'run'
const only = process.argv[3]
const root = mkdtempSync(join(tmpdir(), `relay-bench-${label}-`))
const data = join(root, 'data')

function makeRepo(dir: string): void {
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'test'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'cartlib', type: 'module', scripts: { test: 'node --test test/' } }, null, 2))
  writeFileSync(join(dir, 'src/money.js'), `export function toCents(amount) {\n  return Math.round(amount * 10)\n}\n\nexport function fromCents(cents) {\n  return cents / 100\n}\n`)
  writeFileSync(join(dir, 'src/cart.js'), `import { toCents, fromCents } from './money.js'\n\nexport function total(items, discountPct = 0) {\n  const cents = items.reduce((sum, it) => sum + toCents(it.price) * it.qty, 0)\n  const discounted = cents - Math.floor(cents * discountPct)\n  return fromCents(discounted)\n}\n`)
  writeFileSync(join(dir, 'test/cart.test.js'), `import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from '../src/cart.js'\n\ntest('sums items', () => {\n  assert.equal(total([{ price: 1.25, qty: 2 }, { price: 3.1, qty: 1 }]), 5.6)\n})\n\ntest('applies a percent discount', () => {\n  assert.equal(total([{ price: 10, qty: 1 }], 0.15), 8.5)\n})\n`)
  writeFileSync(join(dir, 'NOTES.md'), '# Cart library\n\nPrices are dollars as floats. Totals are computed in cents to avoid float drift.\nDiscounts are fractions between 0 and 1.\n')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '-A'], { cwd: dir })
  execFileSync('git', ['-c', 'user.email=b@x', '-c', 'user.name=bench', 'commit', '-qm', 'init'], { cwd: dir })
}

const tasks = [
  { id: 'bugfix', prompt: 'The cart tests fail. Find the bug across src/ and fix it so `npm test` passes. Keep the change minimal.', check: (dir: string) => { try { execFileSync('npm', ['test'], { cwd: dir, stdio: 'pipe' }); return 'tests pass' } catch { return 'TESTS FAIL' } } },
  { id: 'feature', prompt: 'Add a `taxed(items, ratePct)` export to src/cart.js that returns the total plus tax rounded to cents, and add a test for it in test/cart.test.js. Make sure `npm test` passes.', check: (dir: string) => { try { execFileSync('npm', ['test'], { cwd: dir, stdio: 'pipe' }); return /taxed/.test(readFileSync(join(dir, 'src/cart.js'), 'utf8')) ? 'tests pass, taxed added' : 'tests pass, no taxed' } catch { return 'TESTS FAIL' } } },
  { id: 'research', prompt: 'Read NOTES.md and the source files and write SUMMARY.md (under 150 words) that explains how totals, cents and discounts work, and lists one risk.', check: (dir: string) => (existsSync(join(dir, 'SUMMARY.md')) ? `SUMMARY.md ${readFileSync(join(dir, 'SUMMARY.md'), 'utf8').split(/\s+/).length} words` : 'NO SUMMARY') }
].filter((t) => !only || t.id === only)

const relay = new Relay(data)
await relay.init()
relay.saveSettings({ onboarded: true, autoApprove: true, autoApproveDelaySec: 0, defaultPermMode: 'full', memorySearch: false, memoryGenerate: false } as any)
const results: any[] = []
for (const t of tasks) {
  const dir = join(root, t.id)
  makeRepo(dir)
  const project = relay.db.addProject(dir, t.id)
  const session = relay.createSession({ projectId: project.id, mode: 'on' })
  relay.updateSession(session.id, { permMode: 'full' })
  const started = Date.now()
  const errors: string[] = []
  relay.on('event', (e: any) => { if (e.sessionId === session.id && e.kind === 'error') errors.push(String(e.payload?.message ?? '').slice(0, 120)) })
  await relay.send(session.id, t.prompt, { forceMode: 'on' })
  const deadline = Date.now() + 15 * 60_000
  let plans: Plan[] = []
  while (Date.now() < deadline) {
    plans = relay.db.listPlans(session.id)
    const pending = plans.some((p) => p.status === 'running' || p.status === 'draft')
    if (plans.length && !pending && relay.db.getSession(session.id)?.status === 'idle') break
    for (const p of plans) if (p.status === 'draft') await relay.approvePlan(p.id).catch(() => {})
    await new Promise((r) => setTimeout(r, 2000))
  }
  const usage = relay.db.db.prepare('SELECT role, engine, model, input, output, cache_read, cache_write, heavy_eq FROM usage WHERE session_id = ?').all(session.id) as any[]
  const tok = (u: any) => u.input + u.output + u.cache_write
  const byRole: Record<string, number> = {}
  for (const u of usage) byRole[`${u.role}:${u.model}`] = (byRole[`${u.role}:${u.model}`] ?? 0) + tok(u)
  const steps = plans.flatMap((p) => p.rows.map((r) => ({ title: r.title, model: r.assignment.model, status: r.status, attempts: r.attempts })))
  results.push({ task: t.id, seconds: Math.round((Date.now() - started) / 1000), result: t.check(dir), status: plans.map((p) => p.status).join(','), steps, tokensNoCacheRead: usage.reduce((a, u) => a + tok(u), 0), cacheRead: usage.reduce((a, u) => a + u.cache_read, 0), heavyEq: Math.round(usage.reduce((a, u) => a + u.heavy_eq, 0)), byRole, errors: errors.slice(0, 5) })
  console.log(JSON.stringify(results[results.length - 1]))
}
writeFileSync(join(process.cwd(), `test/bench/result-${label}.json`), JSON.stringify(results, null, 2))
await relay.shutdown?.()
process.exit(0)
