import { Resizer, usePanelWidth } from './resize'
import { useEffect, useRef, useState } from 'react'
import { addQuote, api, safe, set, useStore } from './store'
import { I } from './icons'
import type { BrowserAction } from '../../shared/types'

const act = (action: BrowserAction) => safe(api.call('browser', action))

export function openBrowser(url?: string) {
  set({ browsing: true, page: 'chat' })
  if (url) void act({ kind: 'navigate', url })
}

export function BrowserPane() {
  const [bww, setBww] = usePanelWidth('browser', Math.round(window.innerWidth * 0.42))
  const info = useStore((s) => s.browser)
  const hidden = useStore((s) => !!(s.settingsOpen || s.palette || s.projectSettings || s.viewer))
  const session = useStore((s) => s.currentSessionId)
  const [draft, setDraft] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = frame.current
    if (!el || hidden || (!info.url && !info.loading) || info.error) {
      void act({ kind: 'hide' })
      return
    }
    const update = () => {
      const { x, y, width, height } = el.getBoundingClientRect()
      void act({ kind: 'bounds', x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    update()
    return () => { ro.disconnect(); window.removeEventListener('resize', update); void act({ kind: 'hide' }) }
  }, [hidden, info.url, info.loading, info.error])
  return <aside className="web-pane" aria-label="Chromium browser" style={{ width: bww, maxWidth: '92vw' }}>
    <Resizer side="left" label="Resize browser" width={bww} setWidth={setBww} min={365} max={() => Math.min(1400, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 420 : 0))} def={Math.round(window.innerWidth * 0.42)} />
    <div className="drag web-head"><strong>Browser</strong><span>Chromium</span>
      <div style={{ flex: 1 }} />
      {session && <button className="ib nodrag" title="Add selected page text to chat" onClick={async () => {
        const text = await act({ kind: 'quote' })
        if (text) addQuote(session, text)
      }}><I n="quote" />Quote</button>}
      <button className="ib nodrag" title="Developer tools (⌥⌘I). Right-click the page for Inspect Element." aria-label="Developer tools" disabled={!info.url} onClick={() => void act({ kind: 'devtools' })}><I n="code" /></button>
      <button className="ib nodrag" aria-label="Close browser" onClick={() => {
        void act({ kind: 'close' })
        set({ browsing: false, browser: { url: '', back: false, forward: false, loading: false, error: '' } })
      }}><I n="x" /></button>
    </div>
    <form onSubmit={(e) => { e.preventDefault(); void act({ kind: 'navigate', url: draft ?? info.url }); setDraft(null) }}>
      <button type="button" className="ib" aria-label="Browser back" disabled={!info.back} onClick={() => void act({ kind: 'back' })}><I n="back" /></button>
      <button type="button" className="ib" aria-label="Browser forward" disabled={!info.forward} onClick={() => void act({ kind: 'forward' })}><I n="chevr" /></button>
      <button type="button" className="ib" aria-label={info.loading ? 'Stop loading' : 'Reload page'} onClick={() => void act({ kind: info.loading ? 'stop' : 'reload' })}><I n={info.loading ? 'x' : 'refresh'} /></button>
      <input className="inp" autoFocus aria-label="Web address" placeholder="Enter a web address" value={draft ?? info.url} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null) }} />
      <button className="ib" title="Go"><I n="chevr" /></button>
    </form>
    <div ref={frame} className="web-frame">{info.error || (!info.url && !info.loading && 'Open a link from chat or enter a web address above.')}</div>
  </aside>
}
