import { protocol } from 'electron'
import { createReadStream, readFileSync, existsSync, mkdirSync, rmSync, statSync, realpathSync } from 'node:fs'
import { join, basename, extname, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'

export const SCHEME = 'relayfile'

const QUICKLOOK = new Set(['.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls', '.key', '.numbers', '.pages', '.rtf', '.odt', '.ods', '.odp'])
export const VIDEO: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.ogv': 'video/ogg' }
export const AUDIO: Record<string, string> = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.flac': 'audio/flac', '.opus': 'audio/ogg' }
const TYPES: Record<string, string> = {
  ...VIDEO, ...AUDIO,
  '.pdf': 'application/pdf', '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.tiff': 'image/tiff', '.tif': 'image/tiff'
}
const FRAME_CSP = "default-src 'none'; frame-src relayfile:; img-src relayfile: data:; media-src relayfile:; style-src relayfile: 'unsafe-inline'; script-src relayfile: 'unsafe-inline'; font-src relayfile: data:"

const PREVIEW_CSS = 'div.slide,div.loading-slide{margin-left:auto!important;margin-right:auto!important;margin-top:14px!important}body{padding-bottom:14px}@media (min-width:900px){body:has(div.slide){zoom:1.2}}@media (min-width:1040px){body:has(div.slide){zoom:1.38}}'
const SHEET_CSS = 'body{margin:12px}table{border-collapse:collapse}td,th{font-family:-apple-system,BlinkMacSystemFont,Helvetica,sans-serif!important;font-size:13px!important;padding:4px 10px!important;border-color:#d6d6d6!important}'
const ESCAPE_JS = "addEventListener('keydown',function(e){if(e.key==='Escape')top.postMessage({relay:'escape'},'*')})"

export function isQuickLook(ext: string): boolean {
  return QUICKLOOK.has(ext)
}

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }])
}

const grants = new Map<string, { path: string; dir: boolean }>()

export function grant(path: string, dir = false): string {
  for (const [k, v] of grants) if (v.path === path && v.dir === dir) return k
  const key = randomBytes(12).toString('hex')
  grants.set(key, { path, dir })
  return key
}

export function fileUrl(path: string): string {
  return `${SCHEME}://f/${grant(path)}/${encodeURIComponent(basename(path))}`
}

function resolveRequest(url: URL): string | null {
  const [, key, ...rest] = url.pathname.split('/')
  const g = grants.get(key ?? '')
  if (!g) return null
  if (!g.dir) return g.path
  const rel = rest.map(decodeURIComponent).join('/')
  const full = resolve(g.path, rel)
  if (full !== g.path && !full.startsWith(g.path + sep)) return null
  return full
}

export function handleScheme(): void {
  protocol.handle(SCHEME, (req) => {
    const p = resolveRequest(new URL(req.url))
    if (!p || !existsSync(p) || statSync(p).isDirectory()) return new Response('Not found', { status: 404 })
    const size = statSync(p).size
    const type = TYPES[extname(p).toLowerCase()] ?? 'application/octet-stream'
    const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Security-Policy': FRAME_CSP, 'X-Content-Type-Options': 'nosniff' }
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '')
    if (range && size > 0) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      const body = Readable.toWeb(createReadStream(p, { start, end })) as ReadableStream
      return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } })
    }
    const ext = extname(p).toLowerCase()
    if (cacheRoot && p.startsWith(cacheRoot + sep) && (ext === '.html' || ext === '.css')) {
      let text = readFileSync(p, 'utf8').replace(/url\(\s*['"]?cid:[^)]*\)/gi, 'none').replace(/(src|href)=(["'])cid:[^"']*\2/gi, '$1=$2$2')
      if (ext === '.html') text = text.replace(/<\/head>/i, `<style>${basename(p) === 'Preview.html' ? PREVIEW_CSS : SHEET_CSS}</style><script>${ESCAPE_JS}</script></head>`)
      return new Response(text, { status: 200, headers })
    }
    const body = Readable.toWeb(createReadStream(p)) as ReadableStream
    return new Response(body, { status: 200, headers: { ...headers, 'Content-Length': String(size) } })
  })
}

let cacheRoot = ''
export function setPreviewCache(dir: string): void {
  cacheRoot = dir
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}

const pending = new Map<string, Promise<string | null>>()

export function quickLook(path: string): Promise<string | null> {
  const st = statSync(path)
  const id = createHash('sha1').update(`${realpathSync(path)}:${st.mtimeMs}:${st.size}`).digest('hex').slice(0, 16)
  const out = join(cacheRoot, id)
  const html = join(out, `${basename(path)}.qlpreview`, 'Preview.html')
  if (existsSync(html)) return Promise.resolve(html)
  const running = pending.get(id)
  if (running) return running
  mkdirSync(out, { recursive: true })
  const make = (timeout: number) => new Promise<boolean>((done) => {
    execFile('/usr/bin/qlmanage', ['-p', '-o', out, path], { timeout, killSignal: 'SIGKILL' }, (e) => done(!!e?.killed))
  })
  // It takes a second or less, but now and then macOS stalls. A second try gets through, and has time for a very large file.
  const job = make(20_000).then((stalled) => stalled && !existsSync(html) ? make(70_000) : false)
    .then(() => existsSync(html) ? html : null).finally(() => pending.delete(id))
  pending.set(id, job)
  return job
}

export function previewUrl(html: string): string {
  const dir = resolve(html, '..')
  return `${SCHEME}://f/${grant(dir, true)}/Preview.html`
}
