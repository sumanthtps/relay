import { Fragment, type ReactNode } from 'react'
import { api } from './store'

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${key}-${i++}`
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>)
    else if (m[2]) out.push(<strong key={k}>{m[2].slice(2, -2)}</strong>)
    else if (m[3]) {
      const label = m[3].slice(1, m[3].indexOf(']'))
      const url = m[4]
      out.push(<a key={k} href={url} onClick={(e) => { e.preventDefault(); void api.call('openExternal', url) }}>{label}</a>)
    } else if (m[5]) {
      const url = m[5]
      out.push(<a key={k} href={url} onClick={(e) => { e.preventDefault(); void api.call('openExternal', url) }}>{url}</a>)
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const lines = text.replace(/\r/g, '').split('\n')
  let i = 0
  let n = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith('```')) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) body.push(lines[i++])
      i++
      blocks.push(<pre key={n++}><code>{body.join('\n')}</code></pre>)
      continue
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''))
      const L = ordered ? 'ol' : 'ul'
      blocks.push(<L key={n++}>{items.map((it, j) => <li key={j}>{inline(it, `${n}-${j}`)}</li>)}</L>)
      continue
    }
    const h = line.match(/^(#{1,3})\s+(.*)/)
    if (h) {
      blocks.push(<h3 key={n++}>{inline(h[2], `h${n}`)}</h3>)
      i++
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith('```') && !/^\s*([-*]|\d+\.)\s+/.test(lines[i]) && !/^#{1,3}\s/.test(lines[i])) para.push(lines[i++])
    blocks.push(<p key={n++}>{para.map((p, j) => <Fragment key={j}>{j > 0 && <br />}{inline(p, `${n}-${j}`)}</Fragment>)}</p>)
  }
  return <div className="md">{blocks}</div>
}
