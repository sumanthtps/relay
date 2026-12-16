/// <reference lib="dom" />
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { RelayDb } from '../../src/core/db'

const home = mkdtempSync(join(tmpdir(), 'review-workspace-'))
console.log('Test artifacts', home)
const db = new RelayDb(join(home, 'relay.db'))
db.saveSettings({ onboarded: true, theme: process.env.LIGHT ? 'light' : 'dark', claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs') })
const pr = { owner: 'orbit', repo: 'checkout', number: 128, url: 'https://github.com/orbit/checkout/pull/128', title: 'Support discounts at checkout', author: 'maya', head: 'feat/discounts', base: 'main', changedFiles: 3, additions: 5, deletions: 2 }
const run = { model: 'sonnet', status: 'done', effort: 'medium', found: 2, seconds: 12 }
const issue = { id: 'a', file: 'src/checkout.ts', line: 10, priority: 'P1', title: 'Discount applied to the wrong subtotal', severity: 'high', detail: 'The new calculation includes shipping. A 10% discount on a $50 order with $10 shipping saves $6 instead of $5.', suggestion: 'Apply the discount to `subtotal` before adding the shipping charge.', reviewers: ['Sonnet', 'GPT-6 Luna'], confidence: 0.78, published: null }
const review = { id: 'test', pr,
  contextUsed: { instructions: true, memories: 2, truncated: false },
  history: { lookups: [{ repo: 'orbit/checkout', checked: [120, 119], scanned: 6, area: 'matching files', partial: false }],
    sources: [{ repo: 'orbit/checkout', source: 'GitHub', number: 120, path: 'src/coupons.ts', url: 'https://github.com/orbit/checkout/pull/120' }] },
  status: 'done', reviewers: [run, { ...run, model: 'gpt-6-luna' }], consolidator: run, createdAt: Date.now(), summary: 'The checkout flow now accepts percentage discounts. The calculation includes shipping and the coupon validator accepts negative rates.', comments: [
  issue, { ...issue, id: 'b', file: 'src/coupons.ts', line: 2, title: 'Negative rates increase the price', severity: 'medium', priority: 'P2', detail: 'Reject negative rates.', suggestion: null },
  { ...issue, id: 'c', file: 'README.md', line: null, title: 'Missing example', severity: 'low', priority: 'P3', resolved: true }
] }
db.kvSet('cr:index', ['test', 'local'])
db.kvSet('cr:test', review)
db.kvSet('cr:local', { ...review, id: 'local', local: { cwd: home }, pr: { ...pr, title: 'Local changes' }, comments: [] })
const diff = `diff --git a/src/checkout.ts b/src/checkout.ts
--- a/src/checkout.ts
+++ b/src/checkout.ts
@@ -8,4 +8,5 @@
 export function total(subtotal: number, shipping: number, rate: number) {
-  return subtotal + shipping
+  const amount = subtotal + shipping
+  return amount * (1 - rate)
 }
 
diff --git a/src/coupons.ts b/src/coupons.ts
--- a/src/coupons.ts
+++ b/src/coupons.ts
@@ -1,3 +1,3 @@
 function valid(rate: number) {
-  return rate >= 0 && rate <= 1
+  return rate <= 1
 }
diff --git a/test.ts b/test.ts
--- /dev/null
+++ b/test.ts
@@ -0,0 +1 @@
+console.log("test")
`
for (const id of ['test', 'local']) db.kvSet('cr:diff:' + id, diff)
db.close()
const app = await electron.launch({ args: ['.'], env: { ...process.env, HOME: home, RELAY_DATA_DIR: home, RELAY_USER_DATA: join(home, 'profile') } })
try {
  const w = await app.firstWindow()
  w.setDefaultTimeout(6000)
  const mock = (name: string, value: unknown) => app.evaluate(({ ipcMain }, { name, value }) => {
    ipcMain.removeHandler('relay:' + name)
    ipcMain.handle('relay:' + name, () => ({ ok: true, value }))
  }, { name, value })
  await mock('crPrs', ['Fix rounding in currency conversion', 'Add gift cards to checkout'].map((title, i) => ({ title, author: i ? 'alex' : 'theo', number: 137 + i, repo: 'orbit/checkout', url: 'https://github.com/orbit/checkout/pull/' + (137 + i), kind: i ? 'mine' : 'requested', updatedAt: new Date().toISOString() })))
  await mock('crFile', Array(7).fill('// context'))
  for (const key of ['crPublishOne', 'crPublishAll', 'crShareSlack', 'crStart', 'crStartMany']) await mock(key, null)
  const errors: string[] = []
  w.on('pageerror', (e) => errors.push(e.message))
  const click = (name: string) => w.getByRole('button', { name, exact: true }).first().click()
  const shot = (name: string) => w.screenshot({ path: join(process.env.SHOTS ?? home, name + '.png'), animations: 'disabled' })
  await w.setViewportSize({ width: 1440, height: 900 })
  await w.getByRole('button', { name: /Code review/ }).first().click()
  await w.getByText(pr.title, { exact: true }).waitFor()
  await shot('inbox')
  await click('Save preset')
  await w.getByLabel('Preset name').fill('Default team')
  await click('Save')
  await click('High only')
  await click('Edge cases')
  await w.getByLabel('Review preset').selectOption({ label: 'Default team' })
  assert.equal(await w.getByText('All levels', { exact: true }).getAttribute('aria-pressed'), 'true')
  await click('Instructions')
  await w.getByLabel('Review instructions').fill('Check backwards compatibility.')
  await click('Memory')
  assert(await w.getByLabel('Use review history').isChecked())
  await click('Add memory')
  await w.getByLabel('Memory scope').fill('orbit/checkout')
  await w.getByLabel('Memory text').fill('Discounts never apply to shipping.')
  await click('Save memory')
  await shot('memory')
  await click('Close review settings')
  await click('Review settings')
  await click('Instructions')
  assert.equal(await w.getByLabel('Review instructions').inputValue(), 'Check backwards compatibility.')
  await click('Memory')
  await w.getByText('Discounts never apply to shipping.').waitFor()
  assert.equal(await w.evaluate(async () => (await (window as any).relay.call('crConfig')).memories[0].scope), 'orbit/checkout')
  await click('Setup')
  await click('Add Fix rounding in currency conversion to new review')
  await click('Add Add gift cards to checkout to new review')
  assert.match(await w.getByLabel('Pull request link').inputValue(), /137\n.*138/)
  await click('History')
  await w.getByText(pr.title, { exact: true }).click()
  await w.locator('.cr-thread').first().waitFor()
  await shot('workspace')
  assert(await w.locator(".dv-table .cd").first().evaluate((e) => e.clientWidth > 500))
  await w.locator('.cr-history summary').click()
  await w.getByText(/GitHub · orbit\/checkout#120/).waitFor()
  await w.locator('.cr-history summary').click()
  assert.equal(await w.locator('.dv-file').count(), 2)
  await click('Collapse all files')
  await w.keyboard.press('j')
  await w.locator('[data-finding=a].target').waitFor()
  await w.keyboard.press('j')
  await w.locator('[data-finding=b].target').waitFor()
  await click('1 high')
  assert.equal(await w.locator('.cr-jump').count(), 1)
  await w.locator('.cr-jump').click()
  await w.getByRole('radio', { name: 'Split' }).click()
  await w.getByRole('button', { name: /Expand context/ }).first().click()
  await w.getByRole('button', { name: 'Collapse context' }).click()
  await shot('split')
  await w.locator('[data-finding=a]').getByLabel('Resolve conversation').click()
  await click('Preview review (1)')
  assert.equal(await w.locator('dialog details').count(), 1)
  await w.getByRole('radio', { name: 'Request changes' }).click()
  await shot('preview')
  await w.keyboard.press('Escape')
  await w.locator('[data-finding=a]').getByText('Unresolve').click()
  await w.locator('[data-finding=a]').getByLabel('Reply').fill('Follow up')
  await w.keyboard.press('Enter')
  await w.getByText('Follow up').first().waitFor()
  await click('Files 3')
  await w.locator('.cr-jump').last().click()
  assert.equal(await w.locator('.dv-file').count(), 3)
  await w.setViewportSize({ width: 960, height: 680 })
  await shot('compact')
  assert(await w.locator('.cr-reading').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await click('New review')
  await click('Review settings')
  await w.getByLabel('New checklist').click()
  await w.getByLabel('Checklist name').fill('Custom checks')
  await w.keyboard.press('Enter')
  await w.getByText('Custom checks').waitFor()
  await click('Close review settings')
  await w.getByText('Local changes', { exact: true }).click()
  await w.getByText('No problems found.').waitFor()
  assert.equal(await w.getByText(/Preview review/).count(), 0)
  assert.deepEqual(errors, [])
  console.log('Review workspace passed')
} finally {
  await app.close()
}
