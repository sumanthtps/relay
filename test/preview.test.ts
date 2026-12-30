import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'

const tries = vi.hoisted(() => ({ left: [] as ('stall' | 'fail' | 'ok')[], waits: [] as number[] }))
vi.mock('electron', () => ({ protocol: {} }))
vi.mock('node:child_process', () => ({
  execFile: (_bin: string, args: string[], opts: { timeout: number }, done: (e: unknown) => void) => {
    tries.waits.push(opts.timeout)
    const how = tries.left.shift()
    if (how === 'ok') {
      const at = join(args[2]!, 'deck.pptx.qlpreview')
      mkdirSync(at, { recursive: true }); writeFileSync(join(at, 'Preview.html'), 'slides')
    }
    done(how === 'ok' ? null : { killed: how === 'stall' })
  }
}))
import { quickLook, setPreviewCache } from '../src/main/preview'

let file = ''
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-'))
  setPreviewCache(join(dir, 'cache'))
  file = join(dir, 'deck.pptx'); writeFileSync(file, 'x')
  tries.waits = []
})

it('tries again when macOS stalls on a preview', async () => {
  tries.left = ['stall', 'ok']
  expect(await quickLook(file)).toMatch(/Preview\.html$/)
  expect(tries.waits).toEqual([20_000, 70_000])
})

it('does not repeat a preview macOS cannot make', async () => {
  tries.left = ['fail', 'ok']
  expect(await quickLook(file)).toBeNull()
  expect(tries.waits).toHaveLength(1)
})
