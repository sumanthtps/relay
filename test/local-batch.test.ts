import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localWorkspace } from '../src/core/localWorkspace'

let directory: string
let root: string
let workspace: ReturnType<typeof localWorkspace>

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'relay-batch-test-')))
  root = join(directory, 'project')
  await mkdir(root)
  workspace = localWorkspace()
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

async function attach(name: string, parent = root) {
  const path = join(parent, name)
  await writeFile(path, 'old ' + name)
  const source = await workspace.add(path)
  return { path, edit: { id: source.id, expected: source.source, replacement: 'new ' + name } }
}

describe('approved batch editing', () => {
  it('applies reviewed edits only and records an undo for each file', async () => {
    const a = await attach('a.ts')
    const b = await attach('b.ts')
    const untouched = await attach('c.ts')
    const result = await workspace.applyBatch(root, [a.edit, b.edit])
    expect(result.stopped).toBe(false)
    expect(result.applied.map((entry) => entry.canUndo)).toEqual([true,true])
    expect(await readFile(a.path,'utf8')).toBe(a.edit.replacement)
    expect(await readFile(b.path,'utf8')).toBe(b.edit.replacement)
    expect(await readFile(untouched.path,'utf8')).toBe(untouched.edit.expected)
    await workspace.undo(a.edit.id, a.edit.replacement)
    expect(await readFile(a.path,'utf8')).toBe(a.edit.expected)
    expect(await readFile(b.path,'utf8')).toBe(b.edit.replacement)
  })

  it('writes nothing when a later file went stale before approval', async () => {
    const a = await attach('a.ts')
    const b = await attach('b.ts')
    await writeFile(b.path, 'user change')
    await expect(workspace.applyBatch(root,[a.edit,b.edit])).rejects.toThrow('No edits were written')
    expect(await readFile(a.path,'utf8')).toBe(a.edit.expected)
    expect(await readFile(b.path,'utf8')).toBe('user change')
  })

  it('rejects duplicate paths, foreign handles, out-of-project files and no-op edits', async () => {
    const a = await attach('a.ts')
    const b = await attach('b.ts')
    const outside = await attach('outside.ts',directory)
    const alias = await workspace.add(a.path)
    await expect(workspace.applyBatch(root,[a.edit,{...a.edit,id:alias.id}])).rejects.toThrow('distinct edit')
    await expect(workspace.applyBatch(root,[a.edit,{...b.edit,id:'foreign'}])).rejects.toThrow('Choose the source file')
    await expect(workspace.applyBatch(root,[a.edit,outside.edit])).rejects.toThrow('selected project folder')
    await expect(workspace.applyBatch(root,[a.edit,{...b.edit,replacement:b.edit.expected}])).rejects.toThrow('distinct edit')
    expect(await readFile(a.path,'utf8')).toBe(a.edit.expected)
    expect(await readFile(b.path,'utf8')).toBe(b.edit.expected)
    expect(await readFile(outside.path,'utf8')).toBe(outside.edit.expected)
  })
})
