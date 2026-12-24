import { navigateGroup } from './navigation'
import { Fragment, memo, useMemo, useState } from 'react'
import type React from 'react'
import { I } from './icons'
import hljs from 'highlight.js/lib/common'
import { Comment } from './ReviewComment'
import { parseDiff, type DLine, type DiffAnchor } from '../../shared/reviewDiff'
import type { api } from './store'

type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>
type C = Review['comments'][number]

export interface DiffOptions { mode: 'unified' | 'split'; wrap: boolean; hideWs: boolean }

function dropWhitespace(h: DLine[]): DLine[] {
  // Compare in order so ignoring whitespace can never move a comment to another line.
  const out: DLine[] = []
  for (let i = 0; i < h.length;) {
    if (h[i]!.t !== '-') { out.push(h[i++]!); continue }
    const start = i
    while (h[i]?.t === '-') i++
    const middle = i
    while (h[i]?.t === '+') i++
    const length = middle - start
    if (length === i - middle && h.slice(start, middle).every((line, j) =>
      line.text.replace(/\s/g, '') === h[middle + j]!.text.replace(/\s/g, '')
    )) {
      for (let j = 0; j < length; j++) out.push({ ...h[middle + j]!, t: ' ', o: h[start + j]!.o })
    } else {
      for (let j = start; j < i; j++) out.push(h[j]!)
    }
  }
  return out
}

function pairRows(h: DLine[]): { left: DLine | null; right: DLine | null }[] {
  const rows: { left: DLine | null; right: DLine | null }[] = []
  let i = 0
  while (i < h.length) {
    const l = h[i]!
    if (l.t === ' ') { rows.push({ left: l, right: l }); i++; continue }
    const dels: DLine[] = []
    const adds: DLine[] = []
    while (i < h.length && h[i]!.t === '-') dels.push(h[i++]!)
    while (i < h.length && h[i]!.t === '+') adds.push(h[i++]!)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k] ?? null, right: adds[k] ?? null })
  }
  return rows
}

export const Code = memo(function Code({ text, language }: { text: string; language: string }) {
  if (!text || !language || text.length > 1500 || !hljs.getLanguage(language)) return <>{text}</>
  // Only highlight.js output is HTML. Plain file content always goes through React.
  return <span dangerouslySetInnerHTML={{ __html: hljs.highlight(text, { language, ignoreIllegals: true }).value }} />
})

export function FileDiffCard({ path, diff, review, comments, opts, open, toggle, added, removed, status, loadFile, selected, onSelect, viewed, onViewed, actions, onAnchor, anchor, moved, below }: {
  path: string; diff: string; review: Review | null; comments: C[]; opts: DiffOptions; open: boolean; toggle: () => void
  added: number; removed: number; status?: string; loadFile?: () => Promise<string[] | null>
  selected?: Set<string>; onSelect?: (id: string, v: boolean) => void
  viewed?: boolean; onViewed?: (v: boolean) => void; actions?: React.ReactNode
  onAnchor?: (side: DiffAnchor['side'], line: number, extend: boolean) => void
  anchor?: DiffAnchor; moved?: Set<string>
  // Something of the caller's own under a line.
  below?: (side: DiffAnchor['side'], line: number) => React.ReactNode
}) {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const language = ext === 'tsx' ? 'typescript' : ext === 'jsx' ? 'javascript' : ext
  const parsed = useMemo(() => parseDiff(open ? diff : ''), [diff, open])
  const raw = parsed.get(path) ?? [...parsed.values()][0] ?? []
  const hunks = useMemo(() => raw.map((h) => (opts.hideWs ? dropWhitespace(h) : h)), [raw, opts.hideWs])
  const [full, setFull] = useState<string[] | null>(null)
  const [expanded, setExpanded] = useState<Record<number, number>>({})
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const placed = new Set<string>()
  const commentRow = (c: C, span: number) => (
    <tr key={`c-${c.id}`} className="dv-crow rv-crow"><td colSpan={span}><Comment r={review!} c={c} inline selected={!!selected?.has(c.id)} onSelect={(v) => onSelect?.(c.id, v)} files={parsed} moved={moved?.has(c.id)} /></td></tr>
  )
  const commentsAt = (n: number | null, o: number | null) => {
    const here = comments.filter((c) => c.line != null && c.line === (c.anchor?.side === 'LEFT' ? o : n) && !placed.has(c.id))
    here.forEach((c) => placed.add(c.id))
    return here
  }
  const expand = async (gapIndex: number) => {
    if (!loadFile) return
    setLoading(true)
    const lines = full ?? await loadFile().catch(() => null)
    setLoading(false)
    setFailed(!lines)
    if (!lines) return
    setFull(lines)
    setExpanded((s) => ({ ...s, [gapIndex]: (s[gapIndex] ?? 0) + 80 }))
  }
  const gap = (hi: number) => {
    const first = hunks[hi]!.find((l) => l.n !== null)?.n ?? 1
    const prev = hunks[hi - 1]?.findLast((l) => l.n !== null)?.n ?? 0
    const size = first - prev - 1
    if (size <= 0) return null
    const count = Math.min(expanded[hi] ?? 0, size)
    const old = hunks[hi - 1]?.findLast((l) => l.o !== null)?.o ?? 0
    const lines: DLine[] = Array.from({ length: count }, (_, i) => {
      const n = first - count + i
      return { t: ' ', n, o: old + n - prev, text: full?.[n - 1] ?? '' }
    })
    return <>
      <tr className="dv-gap"><td colSpan={span}>
        {loadFile && count < size && <button type="button" disabled={loading} onClick={() => void expand(hi)}>
          <I n="send" />{loading ? 'Loading…' : failed ? 'Context unavailable · Retry' : `Expand context · ${size - count} lines`}
        </button>}
        {count > 0 && <button type="button" onClick={() => setExpanded((s) => ({ ...s, [hi]: 0 }))}>Collapse context</button>}
        {!loadFile && '⋯'}
      </td></tr>
      {ctxRows(lines, `g${hi}`)}
    </>
  }
  const span = opts.mode === 'split' ? 6 : 4
  const gutter = (side: DiffAnchor['side'], line: number | null, tone = '', selectable = true) => (
    <td className={`ln ${tone}${anchor && anchor.side === side && line != null && line >= anchor.start && line <= anchor.end ? ' dv-selected-line' : ''}`}
      data-old-line={side === 'LEFT' && line != null ? line : undefined} data-new-line={side === 'RIGHT' && line != null ? line : undefined}>
      {line != null && onAnchor && selectable ? <button type="button" className="dv-line-action" title="Add comment · Shift-click to extend selection"
        aria-label={`Comment on ${side === 'LEFT' ? 'old' : 'new'} line ${line}`} onClick={(e) => onAnchor(side, line, e.shiftKey)}>{line}</button> : line}
    </td>
  )
  const unifiedRow = (l: DLine, key: string, hi?: number) => (
    <tr key={key} data-hunk={hi} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}>{gutter('LEFT', l.o, '', hi != null && l.t === '-')}{gutter('RIGHT', l.n, '', hi != null)}<td className="sg">{l.t === ' ' ? '' : l.t}</td><td className="cd"><Code text={l.text} language={language} /></td></tr>
  )
  const splitRow = (r: { left: DLine | null; right: DLine | null }, key: string, hi?: number) => (
    <tr key={key} data-hunk={hi}>
      {gutter('LEFT', r.left?.o ?? null, r.left?.t === '-' ? 'del' : '', hi != null && r.left?.t === '-')}<td className={`sg ${r.left?.t === '-' ? 'del' : ''}`}>{r.left?.t === '-' ? '-' : ''}</td><td className={`cd half ${r.left ? (r.left.t === '-' ? 'del' : '') : 'empty'}`}><Code text={r.left?.text ?? ''} language={language} /></td>
      {gutter('RIGHT', r.right?.n ?? null, r.right?.t === '+' ? 'add' : '', hi != null)}<td className={`sg ${r.right?.t === '+' ? 'add' : ''}`}>{r.right?.t === '+' ? '+' : ''}</td><td className={`cd half ${r.right ? (r.right.t === '+' ? 'add' : '') : 'empty'}`}><Code text={r.right?.text ?? ''} language={language} /></td>
    </tr>
  )
  const under = (l: DLine | null, key: string) => {
    const side = l?.t === '-' ? 'LEFT' as const : 'RIGHT' as const
    const line = side === 'LEFT' ? l?.o : l?.n
    const node = below && line != null ? below(side, line) : null
    return node ? [<tr key={`b-${key}`} className="dv-crow"><td colSpan={span}>{node}</td></tr>] : []
  }
  const rowsFor = (h: DLine[], hi: number) => {
    if (opts.mode === 'unified') return h.flatMap((l, li) => [unifiedRow(l, `${hi}:${li}`, hi), ...under(l, `${hi}:${li}`), ...commentsAt(l.n, l.o).map((c) => commentRow(c, span))])
    return pairRows(h).flatMap((r, ri) => [splitRow(r, `${hi}:${ri}`, hi), ...commentsAt(r.right?.n ?? null, r.left?.o ?? null).map((c) => commentRow(c, span))])
  }
  const ctxRows = (lines: DLine[], key: string) => (opts.mode === 'unified' ? lines.map((l, i) => unifiedRow(l, `${key}:${i}`)) : lines.map((l, i) => splitRow({ left: l, right: l }, `${key}:${i}`)))
  const total = comments.length
  return (
    <section className={'dv-file rv-file' + (viewed ? ' viewed' : '')} data-path={path}>
      <div className="dv-headrow">
      <button type="button" className="dv-head rv-fhead" aria-expanded={open} onClick={toggle}>
        <I n={open ? 'chev' : 'chevr'} s={13} />
        <span className="dv-path mono" title={path}>{path}</span>
        {status && status !== 'modified' && <span className={`rv-st ${status}`}>{status === 'untracked' ? 'new' : status}</span>}
        {total > 0 && <span className="rv-cc" title={`${total} comment${total > 1 ? 's' : ''}`}><I n="quote" s={11} />{total}</span>}
        <span style={{ flex: 1 }} />
        <span className="rv-add">+{added}</span><span className="rv-del">-{removed}</span>
        <span className="dv-bar" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => { const t = added + removed || 1; const g = Math.round((added / t) * 5); return <i key={i} className={i < g ? 'a' : 'd'} /> })}</span>
      </button>
      {actions}
      {onViewed && <label className="dv-viewed" title="Mark as viewed"><input type="checkbox" checked={!!viewed} onChange={(e) => onViewed(e.target.checked)} />Viewed</label>}
      </div>
      {open && (
        <div className={`dv-body${opts.wrap ? ' wrap' : ''}`}>
          <table className={`cr-diff dv-table ${opts.mode}`}>
            <colgroup>
              {(opts.mode === 'split' ? [46, 18, null, 46, 18, null] : [46, 46, 18, null]).map((width, i) =>
                <col key={i} style={width ? { width } : undefined} />
              )}
            </colgroup>
            <tbody>
            {hunks.map((h, hi) => (
              <Fragment key={hi}>
                {gap(hi)}
                {rowsFor(h, hi)}
              </Fragment>
            ))}
            {comments.filter((c) => !placed.has(c.id)).map((c) => commentRow(c, span))}
            {!hunks.length && <tr><td colSpan={span} className="rv-none">Binary or empty change</td></tr>}
          </tbody></table>
        </div>
      )}
    </section>
  )
}

export function DiffToolbar({ opts, setOpts, right }: { opts: DiffOptions; setOpts: (o: DiffOptions) => void; right?: React.ReactNode }) {
  return (
    <div className="dv-tools">
      <div className="seg sm" role="radiogroup" onKeyDown={navigateGroup} aria-label="Diff layout">
        {(['unified', 'split'] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={opts.mode === m} tabIndex={opts.mode === m ? 0 : -1} className={opts.mode === m ? 'on' : ''} onClick={() => setOpts({ ...opts, mode: m })}>{m === 'unified' ? 'Unified' : 'Split'}</button>)}
      </div>
      <label className="dv-opt"><input type="checkbox" checked={opts.wrap} onChange={(e) => setOpts({ ...opts, wrap: e.target.checked })} />Wrap lines</label>
      <label className="dv-opt"><input type="checkbox" checked={opts.hideWs} onChange={(e) => setOpts({ ...opts, hideWs: e.target.checked })} />Hide whitespace</label>
      <span style={{ flex: 1 }} />
      {right}
    </div>
  )
}

export function useDiffOptions(): [DiffOptions, (o: DiffOptions) => void] {
  const [o, setO] = useState<DiffOptions>(() => { try { return { mode: 'unified', wrap: true, hideWs: false, ...JSON.parse(localStorage.getItem('relay:diff') ?? '{}') } } catch { return { mode: 'unified', wrap: true, hideWs: false } } })
  return [o, (n) => { setO(n); localStorage.setItem('relay:diff', JSON.stringify(n)) }]
}
