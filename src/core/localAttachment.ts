import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, extname } from 'node:path'

const LIMIT = 12000
const TYPES = new Set('ts tsx js jsx mjs cjs py java kt go rs swift rb c cpp h cs css html sql md'.split(' '))

async function readSource(path: string) {
  if (await realpath(path) !== path) throw new Error('The selected file moved. Reattach it before continuing.')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = await file.stat()
    if (!st.isFile() || st.size > LIMIT) throw new Error('Choose a regular UTF-8 source file under 12 KB.')
    const buffer = Buffer.alloc(LIMIT + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > LIMIT) throw new Error('Choose a source file under 12 KB.')
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length))
    if (source.includes('\u0000')) throw new Error('Choose a UTF-8 text file.')
    return source
  } finally { await file.close() }
}

export async function readLocalAttachment(selected: string) {
  const path = await realpath(selected)
  if (!TYPES.has(extname(path).slice(1).toLowerCase()) && !/\.(txt|json|ya?ml|toml|csv)$/i.test(path)) {
    throw new Error(`Choose a UTF-8 text or source file for Ollama: ${basename(selected)}`)
  }
  return { name: basename(selected), text: await readSource(path) }
}
