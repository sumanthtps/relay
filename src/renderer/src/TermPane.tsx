import { useEffect, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { Session, TermInfo } from '../../shared/types'
import { openBrowser } from './Browser'
import { I } from './icons'
import { Resizer, usePanelWidth } from './resize'
import { api, getState, safe, set, toast, useStore } from './store'

const LINK = /https?:\/\/[^\s"'<>()[\]{}\x1b]+[^\s"'<>()[\]{}\x1b.,;:!?]/g
const NONE: TermInfo[] = []
// The terminal draws only plain colours, so mixes and light or dark pairs are worked out first.
function css(name: string): string {
  const el = document.querySelector('.app')!.appendChild(document.createElement('i'))
  el.style.color = `var(${name})`
  const pen = document.createElement('canvas').getContext('2d')!
  pen.fillStyle = getComputedStyle(el).color
  el.remove()
  pen.fillRect(0, 0, 1, 1)
  const [r, g, b] = pen.getImageData(0, 0, 1, 1).data
  return `rgb(${r}, ${g}, ${b})`
}
const zoom = () => Number(document.body.style.zoom) || 1

function colours() {
  const light = !!document.querySelector('.app.lt')
  const own = light
    ? { black: '#2b2b2b', red: '#b3261e', green: '#2e6b34', yellow: '#855800', blue: '#2a56b0', magenta: '#8a3b93', cyan: '#0f6a75', white: '#6b6b66', brightBlack: '#77776f', brightRed: '#c7372e', brightGreen: '#3a7d41', brightYellow: '#976700', brightBlue: '#3767c7', brightMagenta: '#9c4aa5', brightCyan: '#1b7a86', brightWhite: '#2b2b2b' }
    : { black: '#2a343a', red: '#f08a80', green: '#8fcf96', yellow: '#e9c17c', blue: '#8fb4f5', magenta: '#d3a0dc', cyan: '#7fcbd4', white: '#cfd6d8', brightBlack: '#7d8b91', brightRed: '#f7a59d', brightGreen: '#a9dfaf', brightYellow: '#f2d39c', brightBlue: '#adc8fa', brightMagenta: '#e1bbe8', brightCyan: '#9cdbe2', brightWhite: '#ffffff' }
  return { ...own, background: css('--bg'), foreground: css('--tx'), cursor: css('--ac'), cursorAccent: css('--bg'), selectionBackground: light ? '#2a56b033' : '#8fb4f544' }
}


export function TermPane({ session }: { session: Session }) {
  const [width, setWidth] = usePanelWidth('terminal', 520)
  const terms = useStore((s) => s.terms[session.id]) ?? NONE
  const [on, setOn] = useState<string | null>(null)
  const ready = useRef(false)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const open = async () => {
    const id = await safe(api.call('openTerm', session.id, Math.floor((box.current!.clientWidth - 34) / 7.6), Math.floor((box.current!.clientHeight - 64) / 18)))
    if (id) setOn(id)
    setFailed(!id)
  }
  useEffect(() => {
    let live = true
    void safe(api.call('terms', session.id)).then((list) => {
      if (!live) return
      if (!list) { setFailed(true); return }
      set((s) => ({ terms: { ...s.terms, [session.id]: list } }))
      ready.current = true
      if (list.length) setOn(list.at(-1)!.id)
      else void open()
    })
    return () => { live = false }
  }, [session.id])
  // Typing exit closes its tab, and the last one closes the panel.
  const had = useRef(0)
  useEffect(() => {
    if (!ready.current) return
    if (had.current && !terms.length) set({ terming: false })
    else if (on && terms.length && !terms.some((t) => t.id === on)) setOn(terms.at(-1)!.id)
    had.current = terms.length
  }, [terms, on])
  const [sure, setSure] = useState<string | null>(null)
  const close = (t: TermInfo) => {
    if (t.busy && sure !== t.id) { setSure(t.id); toast('A program is still running there. Close it again to stop it.'); return }
    void safe(api.call('closeTerm', t.id))
  }
  return <aside className="files-pane term-pane" aria-label="Terminal" style={{ width }} ref={box}>
    <Resizer side="left" label="Resize terminal" width={width} setWidth={setWidth} min={320} max={() => window.innerWidth - 600} def={520} />
    <header>
      <div className="term-tabs" role="tablist" aria-label="Terminals">
        {terms.map((t) => <span key={t.id} className={t.id === on ? 'on' : ''}>
          <button type="button" role="tab" aria-selected={t.id === on} title={t.busy ? 'A program is running' : undefined} onClick={() => setOn(t.id)}>{t.busy ? <span className="dot pulse" style={{ background: 'var(--ac)' }} /> : <I n="terminal" s={14} />}{terms.length > 1 || t.n > 1 ? t.n : 'Terminal'}</button>
          {t.id === on && <button type="button" className="ib sm" title="Close" aria-label={`Close terminal ${t.n}`} onClick={() => close(t)}><I n="x" s={12} /></button>}
        </span>)}
        <button type="button" className="ib" title="New terminal" aria-label="New terminal" onClick={() => void open()}><I n="plus" s={15} /></button>
      </div>
      <button type="button" className="ib nodrag" title="Hide ⌃`" aria-label="Hide terminal" onClick={() => set({ terming: false })}><I n="x" /></button>
    </header>
    {on && terms.some((t) => t.id === on) && <Screen key={on} id={on} session={session} />}
    {failed && !terms.length && <div className="empty" role="alert">The terminal did not start.<div className="empty-acts"><button type="button" className="btn" onClick={() => { ready.current = true; void open() }}>Try again</button></div></div>}
  </aside>
}

function Screen({ id, session }: { id: string; session: Session }) {
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const [picked, setPicked] = useState('')
  const settings = useStore((s) => s.settings)
  useEffect(() => {
    let done = false
    const undo: (() => void)[] = []
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
      if (done || !box.current) return
      const t = new Terminal({ fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace", fontSize: 12.5 * zoom(), lineHeight: 1.25, theme: colours(), scrollback: 5000, macOptionIsMeta: true, cursorBlink: !document.querySelector('.app.reduce-motion'), screenReaderMode: false, minimumContrastRatio: 4.5 })
      const fit = new FitAddon()
      t.loadAddon(fit)
      t.open(box.current)
      term.current = t
      const size = () => {
        if (!box.current?.clientWidth) return
        fit.fit()
        void api.call('sizeTerm', id, t.cols, t.rows)
      }
      const watch = new ResizeObserver(size)
      watch.observe(box.current)
      t.onData((d) => void api.call('typeTerm', id, d).catch(() => undefined))
      t.onSelectionChange(() => setPicked(t.getSelection().trim()))
      t.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown') return true
        if (e.metaKey && e.key === 'k') {
          e.preventDefault()
          e.stopPropagation()
          t.clear()
          void api.call('clearTerm', id)
          return false
        }
        // Thunder's own shortcuts still work from here.
        return !e.metaKey && !(e.ctrlKey && e.key === '`')
      })
      t.registerLinkProvider({
        provideLinks: (y, done) => {
          const line = t.buffer.active.getLine(y - 1)?.translateToString(true) ?? ''
          done([...line.matchAll(LINK)].map((m) => ({
            text: m[0], range: { start: { x: m.index + 1, y }, end: { x: m.index + m[0].length, y } },
            activate: () => openBrowser(m[0])
          })))
        }
      })
      const write = (text: string) => t.write(text, () => { if (!done) void api.call('seenTerm', id, text.length).catch(() => undefined) })
      let early: string[] | null = []
      undo.push(window.relay.on((msg) => {
        const d = msg.data as { id: string; text: string }
        if (msg.type !== 'term' || d.id !== id) return
        if (early) early.push(d.text)
        else write(d.text)
      }))
      const text = await safe(api.call('showTerm', id))
      if (done) return
      if (text) t.write(text)
      early.forEach(write)
      early = null
      size()
      t.focus()
      undo.push(() => watch.disconnect(), () => t.dispose())
    })()
    return () => {
      done = true
      undo.forEach((f) => f())
      term.current = null
      void api.call('hideTerm', id).catch(() => undefined)
    }
  }, [id])
  useEffect(() => {
    const t = term.current
    if (!t) return
    const wait = requestAnimationFrame(() => { t.options.theme = colours(); t.options.fontSize = 12.5 * zoom() })
    return () => cancelAnimationFrame(wait)
  }, [settings])
  const add = () => {
    const had = getState().drafts[session.id] ?? ''
    set((s) => ({ drafts: { ...s.drafts, [session.id]: `${had.trim() ? `${had.trimEnd()}\n\n` : ''}\`\`\`\n${picked.slice(0, 20_000)}\n\`\`\`\n` } }))
    term.current?.clearSelection()
    requestAnimationFrame(() => document.getElementById('composer')?.focus())
  }
  return <div className="term-body">
    <div className="term-screen" ref={box} style={{ zoom: 1 / zoom() }} />
    {picked && <button type="button" className="btn term-add" onClick={add}><I n="quote" s={13} />Add to message</button>}
  </div>
}
