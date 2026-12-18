import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { parseDelimited, sniffDelimiter } from '../core/delimited'

export interface SheetData {
  name: string
  rows: number
  cols: number
  text: string[][]
  raw: (string | number | boolean | null)[][]
  formulas: Record<string, string>
  truncated: boolean
}

const MAX_CELLS = 1_500_000

export function sheetNames(path: string): string[] {
  if (/\.(csv|tsv)$/i.test(path)) return [path.split('/').pop()!.replace(/\.(csv|tsv)$/i, '')]
  const wb = XLSX.read(readFileSync(path), { type: 'buffer', bookSheets: true })
  return wb.SheetNames
}

function fromRows(name: string, rows: string[][]): SheetData {
  // A loop, not Math.max(...rows), which overflows the call stack past roughly 100,000 rows.
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0)
  const raw = rows.map((r) => r.map((t) => (t !== '' && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(t.trim()) ? Number(t) : t)))
  return { name, rows: rows.length, cols, text: rows, raw, formulas: {}, truncated: false }
}

export function readSheet(path: string, index: number): SheetData {
  if (/\.(csv|tsv)$/i.test(path)) {
    const text = readFileSync(path, 'utf8').replace(/^﻿/, '')
    const rows = parseDelimited(text, /\.tsv$/i.test(path) ? '\t' : sniffDelimiter(text), 1_000_000)
    return fromRows(sheetNames(path)[0]!, rows)
  }
  const wb = XLSX.read(readFileSync(path), { type: 'buffer', cellFormula: true, cellNF: true, cellDates: true, sheets: index })
  const name = wb.SheetNames[index]!
  const ws = wb.Sheets[name]
  if (!ws || !ws['!ref']) return { name, rows: 0, cols: 0, text: [], raw: [], formulas: {}, truncated: false }
  const range = XLSX.utils.decode_range(ws['!ref'])
  const cols = range.e.c + 1
  let rows = range.e.r + 1
  const truncated = rows * cols > MAX_CELLS
  if (truncated) rows = Math.max(1, Math.floor(MAX_CELLS / cols))
  const text: string[][] = []
  const raw: (string | number | boolean | null)[][] = []
  const formulas: Record<string, string> = {}
  for (let r = 0; r < rows; r++) {
    const tr: string[] = []
    const rr: (string | number | boolean | null)[] = []
    for (let c = 0; c < cols; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined
      if (!cell) { tr.push(''); rr.push(null); continue }
      tr.push(cell.w ?? (cell.v instanceof Date ? cell.v.toISOString().slice(0, 10) : cell.v == null ? '' : String(cell.v)))
      rr.push(cell.v instanceof Date ? cell.v.getTime() : (cell.v as string | number | boolean | undefined) ?? null)
      if (cell.f) formulas[`${r},${c}`] = cell.f
    }
    text.push(tr)
    raw.push(rr)
  }
  return { name, rows, cols, text, raw, formulas, truncated }
}
