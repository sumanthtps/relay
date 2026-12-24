import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

const helper = () => (app.isPackaged ? join(process.resourcesPath, 'paste-files') : join(import.meta.dirname, '../native/paste-files'))

// Files copied in Finder, straight from macOS.
export function copiedFiles(): Promise<string[]> {
  const bin = helper()
  if (process.platform !== 'darwin' || !existsSync(bin)) return Promise.resolve([])
  const board = process.env.RELAY_DATA_DIR && process.env.RELAY_PASTEBOARD
  return new Promise((resolve) => execFile(bin, board ? [board] : [], { timeout: 2000, maxBuffer: 4 * 1024 * 1024 }, (error, out) => {
    if (error) return resolve([])
    try { resolve((JSON.parse(out) as unknown[]).filter((p): p is string => typeof p === 'string')) } catch { resolve([]) }
  }))
}
