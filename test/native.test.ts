import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// macOS draws these its own way. Use Dropdown, Suggest, DateField, TimeField or pageMenu instead.
const native = /<select\b|<datalist\b|<input[^>]*\blist=|type=["'{]+(?:date|time|datetime-local|month|week|color)\b|showPicker\(|\.popup\(/

test('no dropdown is drawn by macOS', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
  expect(files.length).toBeGreaterThan(100)
  expect(files.flatMap((f) => readFileSync(join('src', f), 'utf8').split('\n').flatMap((l, i) => (native.test(l) ? [`${f}:${i + 1} ${l.trim().slice(0, 80)}`] : [])))).toEqual([])
})
