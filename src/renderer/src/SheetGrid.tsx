import { navigateGroup } from './navigation'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownAZ, ArrowUpZA, ChevronDown, ChevronUp, Filter, Search, X } from 'lucide-react'
import { api, toast } from './store'

type SheetData = Awaited<ReturnType<typeof api.call<'readSheet'>>>
type Sel = { r0: number; c0: number; r1: number; c1: number }

const RH = 24
const RN = 52
const MIN_W = 44

export function colName(c: number): string {
  let s = ''
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

function guessWidths(d: SheetData): number[] {
  const w = Array.from({ length: d.cols }, () => 64)
  for (const row of d.text.slice(0, 300)) row.forEach((t, c) => { w[c] = Math.max(w[c]!, Math.min(320, t.length * 7.2 + 18)) })
  return w
}

function compare(a: unknown, b: unknown): number {
  const ea = a === null || a === '' || a === undefined
  const eb = b === null || b === '' || b === undefined
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

export function SheetGrid({ path, sheets }: { path: string; sheets: string[] }) {
  const [tab, setTab] = useState(0)
  const [data, setData] = useState<SheetData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [widths, setWidths] = useState<number[]>([])
  const [header, setHeader] = useState(true)
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null)
  const [showFilters, setShowFilters] = useState(false)
  const [filters, setFilters] = useState<Record<number, string>>({})
  const [query, setQuery] = useState('')
  const [hit, setHit] = useState(0)
  const [sel, setSel] = useState<Sel>({ r0: 0, c0: 0, r1: 0, c1: 0 })
  const [scroll, setScroll] = useState({ top: 0, left: 0, h: 600, w: 900 })
  const box = useRef<HTMLDivElement>(null)
  const searchBox = useRef<HTMLInputElement>(null)
  const dragging = useRef(false)

  useEffect(() => {
    setData(null)
    setErr(null)
    setSort(null)
    setFilters({})
    setSel({ r0: 0, c0: 0, r1: 0, c1: 0 })
    let live = true
    void api.call('readSheet', path, tab).then((d) => {
      if (!live) return
      setData(d)
      setWidths(guessWidths(d))
      box.current?.scrollTo(0, 0)
    }).catch((e) => live && setErr((e as Error).message))
    return () => { live = false }
  }, [path, tab])

  const headRow = header && data && data.rows > 1 ? 0 : -1
  const view = useMemo(() => {
    if (!data) return [] as number[]
    let idx = Array.from({ length: data.rows }, (_, i) => i).filter((i) => i !== headRow)
    const active = Object.entries(filters).filter(([, v]) => v.trim())
    if (active.length) idx = idx.filter((r) => active.every(([c, v]) => (data.text[r]![Number(c)] ?? '').toLowerCase().includes(v.trim().toLowerCase())))
    if (sort) idx.sort((a, b) => compare(data.raw[a]![sort.col], data.raw[b]![sort.col]) * sort.dir || a - b)
    return idx
  }, [data, filters, sort, headRow])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q || !data) return [] as [number, number][]
    const out: [number, number][] = []
    for (let v = 0; v < view.length && out.length < 20000; v++) {
      const row = data.text[view[v]!]!
      for (let c = 0; c < row.length; c++) if (row[c]!.toLowerCase().includes(q)) out.push([v, c])
    }
    return out
  }, [query, data, view])
  const matchSet = useMemo(() => new Set(matches.map(([v, c]) => `${v},${c}`)), [matches])

  const xs = useMemo(() => {
    const o = [0]
    for (const w of widths) o.push(o[o.length - 1]! + w)
    return o
  }, [widths])
  const totalW = xs[xs.length - 1] ?? 0
  const headH = RH * (headRow >= 0 ? 2 : 1) + (showFilters ? 30 : 0)
  const bodyH = view.length * RH

  const measure = useCallback(() => {
    const el = box.current
    if (el) setScroll({ top: el.scrollTop, left: el.scrollLeft, h: el.clientHeight, w: el.clientWidth })
  }, [])
  useLayoutEffect(() => {
    measure()
    const ro = new ResizeObserver(measure)
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [measure, data])

  const ensureVisible = useCallback((v: number, c: number) => {
    const el = box.current
    if (!el) return
    const top = v * RH
    const viewH = el.clientHeight - headH
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + RH > el.scrollTop + viewH) el.scrollTop = top + RH - viewH
    const left = xs[c] ?? 0
    const right = xs[c + 1] ?? left
    const viewW = el.clientWidth - RN
    if (left < el.scrollLeft) el.scrollLeft = left
    else if (right > el.scrollLeft + viewW) el.scrollLeft = right - viewW
  }, [xs, headH])

  useEffect(() => { setHit(0) }, [query])
  useEffect(() => {
    const m = matches[hit]
    if (!m) return
    setSel({ r0: m[0], c0: m[1], r1: m[0], c1: m[1] })
    ensureVisible(m[0], m[1])
  }, [hit, matches, ensureVisible])

  if (err) return <div className="empty" style={{ paddingTop: '18vh' }}>{err}</div>
  if (!data) return <div className="empty" style={{ paddingTop: '18vh' }}>Loading sheet…</div>

  const rowStart = Math.max(0, Math.floor(scroll.top / RH) - 4)
  const rowEnd = Math.min(view.length, Math.ceil((scroll.top + scroll.h) / RH) + 4)
  let colStart = 0
  while (colStart < data.cols - 1 && xs[colStart + 1]! < scroll.left) colStart++
  let colEnd = colStart
  while (colEnd < data.cols && xs[colEnd]! < scroll.left + scroll.w) colEnd++
  colEnd = Math.min(data.cols, colEnd + 1)

  const rMin = Math.min(sel.r0, sel.r1)
  const rMax = Math.max(sel.r0, sel.r1)
  const cMin = Math.min(sel.c0, sel.c1)
  const cMax = Math.max(sel.c0, sel.c1)
  const focusRow = view[sel.r1]
  const focusText = focusRow === undefined ? '' : data.text[focusRow]?.[sel.c1] ?? ''
  const formula = focusRow === undefined ? undefined : data.formulas[`${focusRow},${sel.c1}`]
  const ref = focusRow === undefined ? '' : `${colName(sel.c1)}${focusRow + 1}`
  const rangeLabel = rMin === rMax && cMin === cMax ? ref : `${colName(cMin)}${(view[rMin] ?? 0) + 1}:${colName(cMax)}${(view[rMax] ?? 0) + 1}`

  const move = (dr: number, dc: number, extend: boolean) => {
    const r = Math.max(0, Math.min(view.length - 1, sel.r1 + dr))
    const c = Math.max(0, Math.min(data.cols - 1, sel.c1 + dc))
    setSel(extend ? { ...sel, r1: r, c1: c } : { r0: r, c0: c, r1: r, c1: c })
    ensureVisible(r, c)
  }
  const copy = () => {
    const lines: string[] = []
    if (rMax - rMin + 1 > 100000) return toast('Select fewer rows to copy')
    for (let v = rMin; v <= rMax; v++) {
      const row = data.text[view[v]!]!
      lines.push(row.slice(cMin, cMax + 1).map((t) => (/[\t\n"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)).join('\t'))
    }
    void api.call('copyText', lines.join('\n'))
    toast(`Copied ${(rMax - rMin + 1) * (cMax - cMin + 1)} cells`)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    const meta = e.metaKey || e.ctrlKey
    const page = Math.max(1, Math.floor((scroll.h - headH) / RH) - 1)
    const keys: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-page, 0], PageDown: [page, 0], Enter: [e.shiftKey ? -1 : 1, 0] }
    const k = keys[e.key]
    if (k) {
      e.preventDefault()
      const far = meta ? 1e9 : 1
      move(k[0] * (meta ? far : 1), k[1] * (meta ? far : 1), e.shiftKey && e.key !== 'Enter')
    } else if (meta && e.key === 'c') { e.preventDefault(); copy() }
    else if (meta && e.key === 'a') { e.preventDefault(); setSel({ r0: 0, c0: 0, r1: view.length - 1, c1: data.cols - 1 }) }
    else if (meta && e.key === 'f') { e.preventDefault(); searchBox.current?.focus() }
  }
  const down = (v: number, c: number, e: React.MouseEvent) => {
    if (e.button !== 0) return
    dragging.current = true
    setSel(e.shiftKey ? { ...sel, r1: v, c1: c } : { r0: v, c0: c, r1: v, c1: c })
    box.current?.focus({ preventScroll: true })
  }
  const enter = (v: number, c: number) => { if (dragging.current) setSel((s) => ({ ...s, r1: v, c1: c })) }
  const startResize = (c: number, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const x0 = e.clientX
    const w0 = widths[c]!
    const onMove = (m: MouseEvent) => setWidths((ws) => ws.map((w, i) => (i === c ? Math.max(MIN_W, w0 + m.clientX - x0) : w)))
    const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const autoFit = (c: number) => {
    let w = 50
    for (const r of view.slice(0, 2000)) w = Math.max(w, (data.text[r]![c] ?? '').length * 7.2 + 18)
    if (headRow >= 0) w = Math.max(w, (data.text[0]![c] ?? '').length * 7.6 + 34)
    setWidths((ws) => ws.map((x, i) => (i === c ? Math.min(600, w) : x)))
  }
  const sortBy = (dir: 1 | -1) => setSort(sort && sort.col === sel.c1 && sort.dir === dir ? null : { col: sel.c1, dir })
  const isNum = (r: number, c: number) => typeof data.raw[r]?.[c] === 'number'

  const cols: number[] = []
  for (let c = colStart; c < colEnd; c++) cols.push(c)
  const filtered = Object.values(filters).some((v) => v.trim())

  return (
    <div className="sheet" onMouseUp={() => { dragging.current = false }}>
      <div className="sheet-bar">
        <span className="sheet-ref mono" aria-label="Selected cells">{rangeLabel}</span>
        <span className="sheet-fx" aria-hidden="true">fx</span>
        <input className="sheet-formula mono" aria-label="Cell value or formula" readOnly value={formula ? `=${formula}` : focusText} onFocus={(e) => e.currentTarget.select()} />
        <div className="sheet-search">
          <Search size={14} aria-hidden="true" />
          <input ref={searchBox} placeholder="Search" aria-label="Search cells" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); if (matches.length) setHit((h) => (h + (e.shiftKey ? matches.length - 1 : 1)) % matches.length) }
            if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery('') }
          }} />
          {query && <span className="sheet-count">{matches.length ? `${hit + 1}/${matches.length >= 20000 ? '20000+' : matches.length}` : '0'}</span>}
          {query && <><button type="button" className="ib sm" aria-label="Previous match" onClick={() => matches.length && setHit((h) => (h + matches.length - 1) % matches.length)}><ChevronUp size={14} /></button><button type="button" className="ib sm" aria-label="Next match" onClick={() => matches.length && setHit((h) => (h + 1) % matches.length)}><ChevronDown size={14} /></button><button type="button" className="ib sm" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} /></button></>}
        </div>
        <button type="button" className={`ib${sort?.dir === 1 ? ' on' : ''}`} title={`Sort column ${colName(sel.c1)} A to Z`} aria-label="Sort A to Z" onClick={() => sortBy(1)}><ArrowDownAZ size={16} /></button>
        <button type="button" className={`ib${sort?.dir === -1 ? ' on' : ''}`} title={`Sort column ${colName(sel.c1)} Z to A`} aria-label="Sort Z to A" onClick={() => sortBy(-1)}><ArrowUpZA size={16} /></button>
        <button type="button" className={`ib${showFilters || filtered ? ' on' : ''}`} title="Filter rows" aria-label="Filter rows" aria-pressed={showFilters} onClick={() => setShowFilters(!showFilters)}><Filter size={15} /></button>
        <label className="sheet-check" title="Keep the first row as a header while scrolling, sorting and filtering"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> Header row</label>
      </div>
      <div
        ref={box}
        className="sheet-grid"
        tabIndex={0}
        role="grid"
        aria-label={`Sheet ${data.name}`}
        aria-rowcount={view.length}
        aria-multiselectable="true"
        aria-activedescendant={sel.r1 >= rowStart && sel.r1 < rowEnd && cols.includes(sel.c1) ? `sheet-cell-${sel.r1}-${sel.c1}` : undefined}
        aria-colcount={data.cols}
        onScroll={measure}
        onKeyDown={onKey}
      >
        <div className="sheet-head" style={{ width: totalW + RN, height: headH }}>
          <div className="sheet-corner" style={{ left: scroll.left, width: RN, height: RH }} onClick={() => setSel({ r0: 0, c0: 0, r1: view.length - 1, c1: data.cols - 1 })} title="Select all" />
          {cols.map((c) => (
            <div key={c} className={`sheet-letter${c >= cMin && c <= cMax ? ' hl' : ''}`} style={{ left: RN + xs[c]!, width: widths[c] }} onMouseDown={(e) => { if (e.button === 0) setSel({ r0: 0, c0: c, r1: view.length - 1, c1: c }) }}>
              {colName(c)}{sort?.col === c && <span className="sheet-sort">{sort.dir === 1 ? '▲' : '▼'}</span>}
              <span className="sheet-resize" onMouseDown={(e) => startResize(c, e)} onDoubleClick={() => autoFit(c)} role="separator" aria-label={`Resize column ${colName(c)}`} />
            </div>
          ))}
          {headRow >= 0 && <>
            <div className="sheet-rn frozen" style={{ left: scroll.left, top: RH, width: RN }}>1</div>
            {cols.map((c) => <div key={c} className="sheet-cell frozen" style={{ left: RN + xs[c]!, top: RH, width: widths[c] }} title={data.text[0]![c]}>{data.text[0]![c]}</div>)}
          </>}
          {showFilters && <div className="sheet-rn frozen" style={{ left: scroll.left, top: headH - 30, width: RN, height: 30 }} />}
          {showFilters && cols.map((c) => (
            <div key={c} className="sheet-filter" style={{ left: RN + xs[c]!, top: headH - 30, width: widths[c] }}>
              <input aria-label={`Filter column ${colName(c)}`} placeholder="Filter" value={filters[c] ?? ''} onChange={(e) => setFilters({ ...filters, [c]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="sheet-body" style={{ width: totalW + RN, height: Math.max(bodyH, 1) }}>
          <div className="sheet-rns" style={{ width: RN, height: Math.max(bodyH, 1) }}>
            {Array.from({ length: rowEnd - rowStart }, (_, i) => rowStart + i).map((v) => (
              <div key={v} className={`sheet-rn${v >= rMin && v <= rMax ? ' hl' : ''}`} style={{ top: v * RH, width: RN }} onMouseDown={(e) => { if (e.button === 0) setSel({ r0: v, c0: 0, r1: v, c1: data.cols - 1 }) }}>{view[v]! + 1}</div>
            ))}
          </div>
          {Array.from({ length: rowEnd - rowStart }, (_, i) => rowStart + i).map((v) => {
            const r = view[v]!
            return <div key={v} role="row" aria-rowindex={v + 1}>{cols.map((c) => {
              const inSel = v >= rMin && v <= rMax && c >= cMin && c <= cMax
              const cls = `sheet-cell${isNum(r, c) ? ' num' : ''}${inSel ? ' sel' : ''}${v === sel.r1 && c === sel.c1 ? ' focus' : ''}${matchSet.has(`${v},${c}`) ? ' match' : ''}`
              return <div key={`${v}:${c}`} id={`sheet-cell-${v}-${c}`} role="gridcell" aria-colindex={c + 1} aria-selected={inSel} aria-label={`${colName(c)}${r+1}: ${data.text[r]![c]}`} className={cls} style={{ left: RN + xs[c]!, top: v * RH, width: widths[c] }} onMouseDown={(e) => down(v, c, e)} onMouseEnter={() => enter(v, c)} onDoubleClick={() => autoFit(c)}>{data.text[r]![c]}</div>
            })}</div>
          })}
          {view.length === 0 && <div className="empty" style={{ position: 'absolute', left: RN + 16, top: 16 }}>No rows match.</div>}
        </div>
      </div>
      <div className="sheet-foot">
        <div className="sheet-tabs" role="tablist" onKeyDown={navigateGroup} aria-label="Sheets">
          {sheets.map((n, i) => <button key={n + i} type="button" role="tab" aria-selected={i === tab} tabIndex={i === tab ? 0 : -1} className={i === tab ? 'on' : ''} onClick={() => setTab(i)}>{n}</button>)}
        </div>
        <span className="sheet-stat">{view.length.toLocaleString()}{filtered ? ` of ${(data.rows - (headRow >= 0 ? 1 : 0)).toLocaleString()}` : ''} rows · {data.cols} columns{data.truncated ? ' · showing the first part of a very large sheet' : ''}</span>
      </div>
    </div>
  )
}
