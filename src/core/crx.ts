import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'

// Reads a Chrome Web Store package: who signed it, and the files in it.

export const EXTENSION_ID = /^[a-p]{32}$/
// The key Google signs every package in the store with (Chromium, crx_verifier.cc).
const GOOGLE = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf'
const MAX_FILES = 20_000
const MAX_BYTES = 400 * 1024 * 1024

export const idOf = (key: Buffer): string => [...createHash('sha256').update(key).digest().subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('')

type Field = { no: number; bytes: Buffer }
function fields(b: Buffer): Field[] {
  const out: Field[] = []
  let at = 0
  const varint = () => {
    let n = 0
    for (let shift = 0; ; shift += 7) {
      const byte = b[at++]
      if (byte === undefined || shift > 35) throw new Error('This package is damaged.')
      n += (byte & 127) * 2 ** shift
      if (byte < 128) return n
    }
  }
  while (at < b.length) {
    const tag = varint()
    if ((tag & 7) !== 2) throw new Error('This package is damaged.')
    const size = varint()
    if (at + size > b.length) throw new Error('This package is damaged.')
    out.push({ no: Math.floor(tag / 8), bytes: b.subarray(at, at + size) })
    at += size
  }
  return out
}

// Checks every signature, and that the package is the one that was asked for. Returns the files' archive and the key that gives it its id.
export function openCrx(crx: Buffer, id: string, fromGoogle = true): { zip: Buffer; key: string } {
  if (crx.length < 16 || crx.toString('latin1', 0, 4) !== 'Cr24' || crx.readUInt32LE(4) !== 3) throw new Error('This is not a Chrome extension.')
  const size = crx.readUInt32LE(8)
  if (12 + size > crx.length) throw new Error('This package is damaged.')
  const head = fields(crx.subarray(12, 12 + size))
  const zip = crx.subarray(12 + size)
  const data = head.find((f) => f.no === 10_000)?.bytes ?? Buffer.alloc(0)
  const length = Buffer.alloc(4)
  length.writeUInt32LE(data.length)
  const signed = Buffer.concat([Buffer.from('CRX3 SignedData\0', 'latin1'), length, data, zip])
  let own: Buffer | null = null
  let google = false
  for (const proof of head.filter((f) => f.no === 2 || f.no === 3)) {
    const parts = fields(proof.bytes)
    const key = parts.find((f) => f.no === 1)?.bytes
    const signature = parts.find((f) => f.no === 2)?.bytes
    if (!key || !signature || !verify('sha256', signed, createPublicKey({ key, format: 'der', type: 'spki' }), signature)) throw new Error('This package’s signature is wrong, so it was not added.')
    if (idOf(key) === id) own = key
    if (createHash('sha256').update(key).digest('hex') === GOOGLE) google = true
  }
  if (!own) throw new Error('This package is not the extension you asked for.')
  if (fromGoogle && !google) throw new Error('This package was not signed by the Chrome Web Store.')
  return { zip, key: own.toString('base64') }
}

export function unzip(zip: Buffer): { name: string; data: Buffer }[] {
  const bad = () => new Error('This package is damaged.')
  let end = zip.length - 22
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw bad()
  const count = zip.readUInt16LE(end + 10)
  if (count > MAX_FILES) throw new Error('This extension has too many files.')
  let at = zip.readUInt32LE(end + 16)
  let total = 0
  const out: { name: string; data: Buffer }[] = []
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw bad()
    const how = zip.readUInt16LE(at + 10)
    const packed = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameSize = zip.readUInt16LE(at + 28)
    const mode = zip.readUInt32LE(at + 38) >>> 16
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameSize)
    at += 46 + nameSize + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    if (name.endsWith('/')) continue
    if (!name || /^[/\\]|\\|\0|^[a-z]:/i.test(name) || name.split('/').some((p) => p === '..' || p === '.' || !p) || (mode & 0o170000) === 0o120000) throw new Error('This package has a file that would land outside its folder.')
    total += size
    if (total > MAX_BYTES) throw new Error('This extension is too large.')
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) throw bad()
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    if (from + packed > zip.length) throw bad()
    const raw = zip.subarray(from, from + packed)
    const data = how === 0 ? raw : how === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : null
    if (!data || data.length !== size) throw bad()
    out.push({ name, data })
  }
  return out
}

// Writes the files, with the key in the manifest so the extension keeps its id.
export function unpack(crx: Buffer, id: string, folder: string, fromGoogle = true): void {
  const { zip, key } = openCrx(crx, id, fromGoogle)
  const files = unzip(zip)
  if (!files.some((f) => f.name === 'manifest.json')) throw new Error('This is not a Chrome extension.')
  for (const f of files) {
    if (f.name.startsWith('_metadata/')) continue
    const path = join(folder, f.name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, f.name === 'manifest.json' ? JSON.stringify({ ...JSON.parse(f.data.toString('utf8').replace(/^\uFEFF/, '')), key }, null, 2) : f.data)
  }
}
