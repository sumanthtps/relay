import { Resizer, usePanelWidth } from './resize'
import { useEffect, useRef, useState } from 'react'
import { addQuote, api, safe, set, toast, useStore } from './store'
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
  const hidden = useStore((s) => !!(s.settingsOpen || s.palette || s.projectSettings || s.viewer || s.noteDialog || s.creator))
  const session = useStore((s) => s.currentSessionId)
  const [draft, setDraft] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const request = useRef(0)
  const addressInput = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const pageUrl = /^https?:\/\//i.test(info.url) ? info.url : ''
  const canShare = !!pageUrl && !info.loading && !info.error && !submitted
  const address = draft ?? submitted ?? (info.failedUrl || pageUrl)
  const navigate = async (url: string) => {
    const id = ++request.current
    setFormError('')
    setSubmitted(url)
    setDraft(null)
    try { await api.call('browser', { kind: 'navigate', url }) }
    catch (error) {
      if (id !== request.current) return
      setDraft((edited) => edited ?? url)
      setFormError((error as Error).message || 'Enter a valid web address.')
    } finally { if (id === request.current) setSubmitted(null) }
  }
  useEffect(() => {
    const el = frame.current
    if (!el || hidden || (!pageUrl && !info.loading) || info.error) {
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
  }, [hidden, pageUrl, info.loading, info.error])
  return <aside className="web-pane" aria-label="Chromium browser" style={{ width: bww, maxWidth: '92vw' }}>
    <Resizer side="left" label="Resize browser" width={bww} setWidth={setBww} min={365} max={() => Math.min(1400, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 420 : 0))} def={Math.round(window.innerWidth * 0.42)} />
    <div className="drag web-head"><strong>Browser</strong><span>Chromium</span>
      <div style={{ flex: 1 }} />
      {session && <button className="ib nodrag" title="Add selected page text to chat" disabled={!canShare} onClick={async () => {
        const text = await act({ kind: 'quote' })
        if (text) addQuote(session, text)
      }}><I n="quote" />Quote</button>}
      <button className="ib nodrag" title="Copy page address" aria-label="Copy page address" disabled={!canShare} onClick={async () => {
        if (await safe(api.call('copyText', pageUrl)) !== null) toast('Page address copied')
      }}><I n="copy" /></button>
      <button className="ib nodrag" title="Open in default browser" aria-label="Open in default browser" disabled={!canShare} onClick={() => void safe(api.call('openExternal', pageUrl))}><I n="link" /></button>
      <button className="ib nodrag" title="Developer tools (⌥⌘I). Right-click the page for Inspect Element." aria-label="Developer tools" disabled={!pageUrl} onClick={() => void act({ kind: 'devtools' })}><I n="code" /></button>
      <button className="ib nodrag" aria-label="Close browser" onClick={() => {
        request.current++
        void act({ kind: 'close' })
        set({ browsing: false, browser: { url: '', back: false, forward: false, loading: false, error: '' } })
      }}><I n="x" /></button>
    </div>
    <form onSubmit={(e) => { e.preventDefault(); if (address.trim()) void navigate(address) }}>
      <button type="button" className="ib" aria-label="Browser back" disabled={!info.back} onClick={() => void act({ kind: 'back' })}><I n="back" /></button>
      <button type="button" className="ib" aria-label="Browser forward" disabled={!info.forward} onClick={() => void act({ kind: 'forward' })}><I n="chevr" /></button>
      <button type="button" className="ib" aria-label={info.loading ? 'Stop loading' : 'Reload page'} disabled={!info.loading && !pageUrl && !info.failedUrl} onClick={() => {
        if (!info.loading && info.failedUrl) void navigate(info.failedUrl)
        else void act({ kind: info.loading ? 'stop' : 'reload' })
      }}><I n={info.loading ? 'x' : 'refresh'} /></button>
      <input ref={addressInput} className="inp" autoFocus aria-label="Web address" aria-invalid={!!formError} aria-describedby={formError ? 'web-address-error' : undefined} placeholder="Enter a web address" value={address} onChange={(e) => { setDraft(e.target.value); setFormError('') }} onFocus={(e) => e.target.select()} onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) { setDraft(null); setFormError('') }
      }} />
      <button type="submit" className="ib" title="Go to address" aria-label="Go to address" disabled={!address.trim()}><I n="chevr" /></button>
    </form>
    {formError && <div id="web-address-error" className="web-address-error" role="alert">{formError}</div>}
    {info.loading && <div className="web-loading" role="status">Loading page…</div>}
    <div ref={frame} className="web-frame">
      {!info.loading && info.error ? <div className="web-message">
        <I n="browser" s={30} />
        <div role="alert"><strong>Couldn’t load the page</strong><p>{info.error}</p></div>
        {(info.failedUrl || pageUrl) && <button type="button" className="btn" onClick={() => { void navigate(info.failedUrl || pageUrl); addressInput.current?.focus() }}><I n="refresh" />Retry page</button>}
      </div> : !pageUrl && !info.loading && <div className="web-message"><I n="browser" s={30} /><p>Open a link from chat or enter a web address above.</p></div>}
    </div>
  </aside>
}
