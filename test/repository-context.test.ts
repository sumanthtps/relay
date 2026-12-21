import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { repositoryContext } from '../src/core/repositoryContext'

describe('repository preview', () => {
  it('lists ordinary source and blocks hidden, dependency and linked paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'relay-repo-'))
    try {
      await mkdir(join(dir, 'src'))
      await mkdir(join(dir, 'node_modules'))
      await writeFile(join(dir, 'src', 'hello.ts'), 'export const hello = true')
      await writeFile(join(dir, '.env'), 'do not include')
      await writeFile(join(dir, 'node_modules', 'dependency.js'), 'do not include')
      await writeFile(join(dir, 'credentials.ts'), 'do not include')
      await symlink(join(dir, '.env'), join(dir, 'leak.ts'))
      const context = await repositoryContext(dir)
      expect(context.files).toEqual(['src/hello.ts'])
      const preview = await context.preview(['src/hello.ts'])
      expect(preview.files).toEqual([{name:'src/hello.ts',text:'export const hello = true'}])
      await expect(context.preview(['../outside.ts'])).rejects.toThrow('Select')
      await expect(context.preview(['src/hello.ts', 'src/hello.ts'])).rejects.toThrow('Select')
    } finally { await rm(dir, {recursive:true,force:true}) }
  })

  it('rejects likely credentials, files replaced with links, binary and oversized context', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'relay-repo-'))
    try {
      await writeFile(join(dir, 'sample.ts'), 'const access_token = "fake-synthetic-example";')
      await writeFile(join(dir, 'replace.ts'), 'initial')
      await writeFile(join(dir, 'large.md'), 'X'.repeat(4097))
      await writeFile(join(dir, 'binary.ts'), Buffer.from([255,0]))
      const context = await repositoryContext(dir)
      await rm(join(dir, 'replace.ts'))
      await symlink(join(dir, 'sample.ts'), join(dir, 'replace.ts'))
      const result = await context.preview(['sample.ts','replace.ts','large.md','binary.ts'])
      expect(result.files).toEqual([])
      expect(result.skipped).toHaveLength(4)
      expect(JSON.stringify(result)).not.toContain('fake-synthetic-example')
    } finally { await rm(dir, {recursive:true,force:true}) }
  })

  it('caps aggregate preview size rather than reading full files into context', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'relay-repo-'))
    try {
      for (const name of ['one.md','two.md','three.md']) await writeFile(join(dir, name), 'X'.repeat(4000))
      const context = await repositoryContext(dir)
      const result = await context.preview(['one.md','two.md','three.md'])
      expect(result.files.map((f) => f.name)).toEqual(['one.md','two.md'])
      expect(result.skipped.map((f) => f.name)).toEqual(['three.md'])
    } finally { await rm(dir, {recursive:true,force:true}) }
  })
})
