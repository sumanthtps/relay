import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSheet } from '../src/main/sheets'

describe('readSheet', () => {
  it('opens a CSV with hundreds of thousands of rows', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'relay-sheet-')), 'big.csv')
    writeFileSync(path, 'a,b,c\n' + '1,2\n'.repeat(250_000))
    const sheet = readSheet(path, 0)
    expect(sheet.rows).toBe(250_001)
    expect(sheet.cols).toBe(3)
  })
})
