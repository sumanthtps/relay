import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export type Task = 'bugfix' | 'feature' | 'research'

export function makeRepo(dir: string, task: Task): void {
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'test'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'cartlib', type: 'module', scripts: { test: 'node --test' } }, null, 2))
  writeFileSync(join(dir, 'src/money.js'), `export function toCents(amount) {\n  return Math.round(amount * ${task === 'bugfix' ? 10 : 100})\n}\n\nexport function fromCents(cents) {\n  return cents / 100\n}\n`)
  writeFileSync(join(dir, 'src/cart.js'), `import { toCents, fromCents } from './money.js'\n\nexport function total(items, discountPct = 0) {\n  const cents = items.reduce((sum, it) => sum + toCents(it.price) * it.qty, 0)\n  const discounted = cents - Math.floor(cents * discountPct)\n  return fromCents(discounted)\n}\n`)
  writeFileSync(join(dir, 'test/cart.test.js'), `import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { total } from '../src/cart.js'\n\ntest('sums items', () => {\n  assert.equal(total([{ price: 1.25, qty: 2 }, { price: 3.1, qty: 1 }]), 5.6)\n})\n\ntest('applies a percent discount', () => {\n  assert.equal(total([{ price: 10, qty: 1 }], 0.15), 8.5)\n})\n`)
  writeFileSync(join(dir, 'NOTES.md'), '# Cart library\n\nPrices are dollars as floats. Totals are computed in cents to avoid float drift.\nDiscounts are fractions between 0 and 1.\n')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '-A'], { cwd: dir })
  execFileSync('git', ['-c', 'user.email=b@x', '-c', 'user.name=bench', 'commit', '-qm', 'init'], { cwd: dir })
}

// Evaluate the deliverable independently of Relay's plan status and any
// changes the worker made to package.json or the fixture's own assertions.
export function checkTask(dir: string, task: Task): { ok: boolean; detail: string } {
  try {
    if (task === 'research') {
      const summary = readFileSync(join(dir, 'SUMMARY.md'), 'utf8').trim()
      const words = summary.split(/\s+/).length
      if (!summary || words >= 150) return { ok: false, detail: 'Expected a nonempty SUMMARY.md under 150 words' }
      return { ok: true, detail: `SUMMARY.md ${words} words` }
    }
    const opts = { cwd: dir, timeout: 30_000, stdio: 'pipe' as const, encoding: 'utf8' as const }
    // Invoke the known synthetic fixture directly, not an agent-editable npm script.
    execFileSync(process.execPath, ['--test'], opts)
    if (task === 'feature' && !/\btaxed\s*\(/.test(readFileSync(join(dir, 'test/cart.test.js'), 'utf8'))) {
      return { ok: false, detail: 'Missing test of taxed()' }
    }
    const checks = [
      "import { strict as assert } from 'node:assert'",
      "import * as cart from './src/cart.js'",
      'const items = [{ price: 1.25, qty: 2 }, { price: 3.1, qty: 1 }]',
      'assert.equal(cart.total(items), 5.6)',
      'assert.equal(cart.total(items, 0.25), 4.2)'
    ]
    if (task === 'feature') checks.push('assert.equal(cart.taxed(items, 0.0825), 6.06)', 'assert.equal(cart.taxed([], 0.1), 0)')
    execFileSync(process.execPath, ['--input-type=module', '-e', checks.join('\n')], opts)
    return { ok: true, detail: 'Tests and independent cart checks passed' }
  } catch (error) {
    const e = error as Error & { stdout?: string; stderr?: string }
    return { ok: false, detail: (e.stderr || e.stdout || e.message).slice(0, 600) }
  }
}
