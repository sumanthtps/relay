import { afterEach, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkTask, makeRepo } from './bench/cart'

let dir: string
function fixture() {
  dir = mkdtempSync(join(tmpdir(), 'relay-cart-'))
  return dir
}
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('isolates the cents bug and detects a fake pass after tests are removed', () => {
  makeRepo(fixture(), 'bugfix')
  expect(checkTask(dir, 'bugfix').detail).toContain('sums items')
  writeFileSync(join(dir, 'test/cart.test.js'), '')
  expect(checkTask(dir, 'bugfix').ok).toBe(false)
  writeFileSync(join(dir, 'src/money.js'), 'export const toCents = n => Math.round(n * 100); export const fromCents = n => n / 100')
  expect(checkTask(dir, 'bugfix').ok).toBe(true)
}, 45_000)

it('requires a tax implementation and a test on an otherwise working fixture', () => {
  makeRepo(fixture(), 'feature')
  expect(checkTask(dir, 'feature').detail).toContain('Missing test')
  appendFileSync(join(dir, 'src/cart.js'), '\nexport const taxed = (items, rate) => Math.round(total(items) * (1 + rate) * 100) / 100')
  appendFileSync(join(dir, 'test/cart.test.js'), "\nimport { taxed } from '../src/cart.js'\nassert.equal(taxed([], 0), 0)")
  expect(checkTask(dir, 'feature').ok).toBe(true)
}, 45_000)

it('requires a summary in the project and enforces the requested word limit', () => {
  makeRepo(fixture(), 'research')
  expect(checkTask(dir, 'research').ok).toBe(false)
  for (const count of [0, 149, 150]) {
    writeFileSync(join(dir, 'SUMMARY.md'), 'word '.repeat(count))
    expect(checkTask(dir, 'research').ok).toBe(count === 149)
  }
})
