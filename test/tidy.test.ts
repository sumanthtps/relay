import { afterEach, beforeEach, expect, test } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyMoves, findFiles, listFolder, planMoves, undoMoves } from '../src/core/tidy'

let root = ''
const put = (p: string, text = p) => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), text) }
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tidy-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('a plan touches nothing until it is applied, and undo puts it all back', () => {
  put('bill dec.pdf'); put('scan_0041.pdf'); put('Bills/old.pdf')
  const plan = planMoves(root, [{ from: 'bill dec.pdf', to: 'Bills/bill dec.pdf' }, { from: 'scan_0041.pdf', to: 'Bills/Water bill, March.pdf' }, { from: 'Bills/old.pdf', to: 'Archive/2025/old.pdf' }])
  expect(existsSync(join(root, 'bill dec.pdf'))).toBe(true)
  const done = applyMoves(plan)
  expect(done).toMatchObject({ state: 'moved', error: null, made: ['Archive', 'Archive/2025'] })
  expect(readFileSync(join(root, 'Bills/Water bill, March.pdf'), 'utf8')).toBe('scan_0041.pdf')
  expect(undoMoves(done)).toEqual({ back: 3, stuck: [] })
  expect(readFileSync(join(root, 'scan_0041.pdf'), 'utf8')).toBe('scan_0041.pdf')
  expect(existsSync(join(root, 'Archive'))).toBe(false)
  expect(existsSync(join(root, 'Bills/old.pdf'))).toBe(true)
})

test('files can swap places, and names can change only in case', () => {
  put('a.txt', 'A'); put('b.txt', 'B'); put('c/x.txt', 'X')
  applyMoves(planMoves(root, [{ from: 'a.txt', to: 'b.txt' }, { from: 'b.txt', to: 'c/b.txt' }]))
  expect(readFileSync(join(root, 'b.txt'), 'utf8')).toBe('A')
  expect(readFileSync(join(root, 'c/b.txt'), 'utf8')).toBe('B')
  expect(applyMoves(planMoves(root, [{ from: 'b.txt', to: 'B.txt' }])).error).toBeNull()
})

test('refuses what could lose a file or leave the folder', () => {
  put('a.txt'); put('b.txt'); put('.env'); put('d/e.txt')
  const bad = (from: string, to: string) => expect(() => planMoves(root, [{ from, to }]))
  bad('a.txt', '../a.txt').toThrow('inside this chat')
  bad('/etc/hosts', 'hosts').toThrow('inside this chat')
  bad('.env', 'env/.env').toThrow('hidden')
  bad('a.txt', 'b.txt').toThrow('already exists')
  bad('a.txt', 'a.pdf').toThrow('ending')
  bad('gone.txt', 'x/gone.txt').toThrow('does not exist')
  expect(() => planMoves(homedir(), [{ from: 'Documents', to: 'Old/Documents' }])).toThrow('macOS uses')
  expect(() => planMoves(homedir(), [{ from: 'Library/Mail', to: 'Mail' }])).toThrow('macOS uses')
  bad('d', 'd/in/d').toThrow('inside itself')
  expect(() => planMoves(root, [{ from: 'a.txt', to: 'z/n.txt' }, { from: 'b.txt', to: 'z/N.txt' }])).toThrow('both become')
})

test('a place taken since the plan was made is never written over, and undo leaves newer files alone', () => {
  put('a.txt', 'mine')
  const plan = planMoves(root, [{ from: 'a.txt', to: 'x/a.txt' }])
  put('x/a.txt', 'theirs')
  expect(() => applyMoves(plan)).toThrow('already exists')
  rmSync(join(root, 'x'), { recursive: true })
  const done = applyMoves(plan)
  put('a.txt', 'newer')
  expect(undoMoves(done)).toEqual({ back: 0, stuck: ['x/a.txt'] })
  expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('newer')
})

test('lists and finds without hidden files', () => {
  put('Home papers/water bill.pdf'); put('.secret'); put('node_modules/bill.js'); put('notes 10.txt'); put('notes 9.txt')
  expect(listFolder(root).map((f) => f.name)).toEqual(['Home papers', 'node_modules', 'notes 9.txt', 'notes 10.txt'])
  expect(findFiles(root, 'BILL water').map((f) => f.name)).toEqual(['water bill.pdf'])
  expect(findFiles(root, 'bill').map((f) => f.name)).toEqual(['water bill.pdf'])
})
