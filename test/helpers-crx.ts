import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { crc32 } from 'node:zlib'

// Makes a signed package like the Chrome Web Store's, for tests.
export type Files = Record<string, string | Buffer>
export interface Signer { key: Buffer; private: KeyObject; id: string }

export function signer(): Signer {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = publicKey.export({ type: 'spki', format: 'der' })
  const id = [...createHash('sha256').update(key).digest().subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('')
  return { key, private: privateKey, id }
}

export function zip(files: Files, mode = 0o100644): Buffer {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [name, body] of Object.entries(files)) {
    const [n, d] = [Buffer.from(name), Buffer.from(body)]
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50); local.writeUInt32LE(crc32(d), 14); local.writeUInt32LE(d.length, 18); local.writeUInt32LE(d.length, 22); local.writeUInt16LE(n.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50); entry.writeUInt32LE(crc32(d), 16); entry.writeUInt32LE(d.length, 20); entry.writeUInt32LE(d.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE((mode << 16) >>> 0, 38); entry.writeUInt32LE(at, 42)
    parts.push(local, n, d)
    list.push(entry, n)
    at += 30 + n.length + d.length
  }
  const middle = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(list.length / 2, 8); end.writeUInt16LE(list.length / 2, 10); end.writeUInt32LE(middle.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, middle, end])
}

const varint = (n: number): Buffer => { const out = []; while (n > 127) { out.push(n & 127 | 128); n >>>= 7 } return Buffer.from([...out, n]) }
const field = (no: number, b: Buffer) => Buffer.concat([varint(no * 8 + 2), varint(b.length), b])

export function crx(files: Files, by: Signer, archive = zip(files)): Buffer {
  const data = field(1, createHash('sha256').update(by.key).digest().subarray(0, 16))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(data.length)
  const signature = sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), size, data, archive]), by.private)
  const head = Buffer.concat([field(2, Buffer.concat([field(1, by.key), field(2, signature)])), field(10_000, data)])
  const start = Buffer.alloc(12)
  start.write('Cr24'); start.writeUInt32LE(3, 4); start.writeUInt32LE(head.length, 8)
  return Buffer.concat([start, head, archive])
}
