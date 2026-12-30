import { Resizer, usePanelWidth } from './resize'
import { useEffect, useRef, useState } from 'react'
import { addQuote, api, getState, safe, set, toast, useStore } from './store'
import { navigateGroup } from './navigation'
import { useAway } from './popover'
import { I } from './icons'
import { doExt, ExtButtons, ExtOfferCard, ExtSheet, StoreBar } from './WebExts'
import type { BrowserAction, Chore, WebAccess, WebStep, WebSite, WebState } from '../../shared/types'

const ACCESS: Record<WebAccess, [string, string, string]> = {
  use: ['browser', 'Can use it', 'Reads, presses and types'],
  read: ['eye', 'Can only read it', 'Never presses or types'],
  no: ['eyeoff', 'Can’t see it', 'The page is yours alone']
}
const EMPTY: WebState = { tabs: [], active: null, held: false, why: '', phone: false, shots: 0, taught: null }
export const siteOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, '').toLowerCase() } catch { return '' } }
const who = () => getState().currentSessionId ?? 'none'
type Do = BrowserAction extends infer A ? A extends { sid: string } ? Omit<A, 'sid'> : never : never
const act = (action: Do) => safe(api.call('browser', { sid: who(), ...action } as BrowserAction))

export function openBrowser(url?: string) {
  set({ browsing: true, page: 'chat' })
  if (url) void act({ kind: 'navigate', url, fresh: true })
}

export function BrowserPane() {
  const [bww, setBww] = usePanelWidth('browser', Math.round(window.innerWidth * 0.42))
  const hidden = useStore((s) => !!(s.settingsOpen || s.palette || s.projectSettings || s.viewer || s.noteDialog || s.creator))
  const session = useStore((s) => s.currentSessionId)
  const web = useStore((s) => s.web[s.currentSessionId ?? 'none']) ?? EMPTY
  const sites = useStore((s) => s.webSites)
  const tab = web.tabs.find((t) => t.id === web.active)
  const [draft, setDraft] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [formError, setFormError] = useState('')
  const [sheet, setSheet] = useState<'site' | 'more' | 'ext' | null>(null)
  const [pointing, setPointing] = useState(false)
  const [shot, setShot] = useState<{ n: number; image: string; text: string } | null>(null)
  const request = useRef(0)
  const addressInput = useRef<HTMLInputElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const loading = !!tab?.loading
  const pageUrl = tab && /^https?:\/\//i.test(tab.url) ? tab.url : ''
  // An extension's own page, such as its options.
  const own = tab?.ext ?? ''
  const host = siteOf(pageUrl || tab?.failedUrl || '')
  const pane = useRef<HTMLElement>(null)
  useAway(sheet === 'more' || sheet === 'ext' || sheet === 'site' && !!host, {
    el: () => pane.current,
    holds: (n) => !!n.closest('.web-sheet, .web-pane [aria-expanded]'),
    close: () => setSheet(null),
    back: () => pane.current?.querySelector<HTMLElement>('[aria-expanded=true]'),
    late: true
  })
  const menu = useStore((s) => !!s.webMenu)
  useAway(menu, { el: () => pane.current, holds: () => false, close: () => void act({ kind: 'menu-close' }) })
  const site = sites[host] ?? { access: 'use' as WebAccess, signIn: false }
  const canShare = !!pageUrl && !loading && !tab?.error && !submitted
  const address = draft ?? submitted ?? (tab?.failedUrl || pageUrl || own)
  useEffect(() => { void doExt({ kind: 'list' }) }, [])
  useEffect(() => { void safe(api.call('webSites')).then((v) => v && set({ webSites: v })) }, [])
  const chores = useStore((s) => s.chores)
  const [shown, setShown] = useState<{ url: string; steps: WebStep[] } | null>(null)
  const from = useRef('')
  const watched = chores.find((c) => c.kind === 'watch' && c.url === pageUrl)
  useEffect(() => { setShot(null) }, [web.shots, web.active])
  const navigate = async (url: string) => {
    const id = ++request.current
    setFormError('')
    setSubmitted(url)
    setDraft(null)
    try { await api.call('browser', { sid: who(), kind: 'navigate', url }) }
    catch (error) {
      if (id !== request.current) return
      setDraft((edited) => edited ?? url)
      setFormError((error as Error).message || 'Enter a valid web address.')
    } finally { if (id === request.current) setSubmitted(null) }
  }
  const off = hidden || !!shot || !!shown || (!pageUrl && !own && !loading) || !!tab?.error
  useEffect(() => {
    const el = frame.current
    const sid = session ?? 'none'
    const hide = () => void safe(api.call('browser', { sid, kind: 'hide' }))
    if (!el || off) return hide()
    const update = () => {
      const { x, y, width, height } = el.getBoundingClientRect()
      void safe(api.call('browser', { sid, kind: 'bounds', x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }))
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    update()
    return () => { ro.disconnect(); window.removeEventListener('resize', update); hide() }
  }, [off, session])
  const point = async () => {
    setPointing(true)
    const hit = await act({ kind: 'point' }) as { url: string; text: string; element: string } | null
    setPointing(false)
    if (hit && session) {
      addQuote(session, `${hit.text || 'This part of the page'}\nOn ${hit.url}\nElement: ${hit.element}`)
      document.getElementById('composer')?.focus()
    }
  }
  const replay = async (n: number) => {
    if (n >= web.shots) return setShot(null)
    const got = await act({ kind: 'shot', n }) as { image: string; text: string } | null
    if (got) setShot({ n, ...got })
  }
  const setSite = (patch: Partial<WebSite>) => void safe(api.call('setWebSite', host, patch))
  const row = (icon: string, name: string, go: () => void, o: { off?: boolean; label?: string } = {}) => <button type="button" className="web-row" aria-label={o.label} disabled={o.off} onClick={() => { setSheet(null); go() }}><I n={icon} s={15} /><span>{name}</span></button>
  return <aside ref={pane} className="web-pane" aria-label="Browser" style={{ width: bww, maxWidth: '92vw' }}>
    <Resizer side="left" label="Resize browser" width={bww} setWidth={setBww} min={365} max={() => Math.min(1400, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 420 : 0))} def={Math.round(window.innerWidth * 0.42)} />
    <form className="drag" onSubmit={(e) => { e.preventDefault(); if (address.trim()) void navigate(address) }}>
      <button type="button" className="ib nodrag" title="Back" aria-label="Browser back" disabled={!tab?.back} onClick={() => void act({ kind: 'back' })}><I n="back" /></button>
      <button type="button" className="ib nodrag" title="Forward" aria-label="Browser forward" disabled={!tab?.forward} onClick={() => void act({ kind: 'forward' })}><I n="chevr" /></button>
      <div className="web-address nodrag">
        <button type="button" className="ib sm" title={host ? `${ACCESS[site.access][1]}${site.signIn ? ', with your sign-in' : ''}` : 'What it may do on this site'} aria-label="What it may do on this site" aria-expanded={sheet === 'site'} disabled={!host} onClick={() => setSheet(sheet === 'site' ? null : 'site')}><I n={ACCESS[site.access][0]} s={15} /></button>
        <input ref={addressInput} className="inp" autoFocus={!tab} aria-label="Web address" aria-invalid={!!formError} aria-describedby={formError ? 'web-address-error' : undefined} placeholder="Enter a web address" value={address} onChange={(e) => { setDraft(e.target.value); setFormError('') }} onFocus={(e) => e.target.select()} onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) { setDraft(null); setFormError('') }
        }} />
        <button type="button" className="ib sm" title={loading ? 'Stop' : 'Reload'} aria-label={loading ? 'Stop loading' : 'Reload page'} disabled={!loading && !pageUrl && !own && !tab?.failedUrl} onClick={() => {
          if (!loading && tab?.failedUrl) void navigate(tab.failedUrl)
          else void act({ kind: loading ? 'stop' : 'reload' })
        }}><I n={loading ? 'x' : 'refresh'} s={14} /></button>
      </div>
      {bww >= 560 && <ExtButtons off={!pageUrl || !!tab?.guest} />}
      <button type="button" className="ib nodrag" title="Extensions" aria-label="Extensions" aria-expanded={sheet === 'ext'} onClick={() => setSheet(sheet === 'ext' ? null : 'ext')}><I n="plug" /></button>
      <button type="button" className={`ib nodrag ${pointing ? 'on' : ''}`} title="Point at something on the page, and ask about it" aria-label="Point at something" aria-pressed={pointing} disabled={!canShare || !session} onClick={() => void point()}><I n="point" /></button>
      <button type="button" className="ib nodrag" title="More" aria-label="More browser actions" aria-expanded={sheet === 'more'} onClick={() => setSheet(sheet === 'more' ? null : 'more')}><I n="dots" /></button>
      <button type="button" className="ib nodrag" title="Close" aria-label="Close browser" onClick={() => {
        request.current++
        void act({ kind: 'close' })
        set({ browsing: false })
      }}><I n="x" /></button>
    </form>
    {web.tabs.length > 1 && <div className="web-tabs" role="tablist" aria-label="Pages">
      {web.tabs.map((t) => <span key={t.id} className={t.id === web.active ? 'on' : ''}>
        <button type="button" role="tab" aria-selected={t.id === web.active} title={t.title || t.url} onClick={() => void act({ kind: 'tab', tab: t.id })}><i className={`lamp ${t.lamp}`} aria-hidden="true" />{(web.tabs.filter((x) => siteOf(x.url) === siteOf(t.url)).length > 1 && t.title) || t.ext || siteOf(t.url || t.failedUrl) || 'New page'}</button>
        <button type="button" className="ib sm" aria-label={`Close ${t.ext || siteOf(t.url) || 'page'}`} title="Close page" onClick={() => void act({ kind: 'close-tab', tab: t.id })}><I n="x" s={12} /></button>
      </span>)}
    </div>}
    {sheet === 'site' && host && <div className="web-sheet" role="group" aria-label={`What Claude and Codex may do on ${host}`}>
      <div className="web-access" role="radiogroup" aria-label="Access" onKeyDown={navigateGroup}>
        {(Object.keys(ACCESS) as WebAccess[]).map((k) => <button type="button" key={k} role="radio" aria-checked={site.access === k} tabIndex={site.access === k ? 0 : -1} className={site.access === k ? 'on' : ''} onClick={() => setSite({ access: k })}><I n={ACCESS[k][0]} s={16} /><strong>{ACCESS[k][1]}</strong><small>{ACCESS[k][2]}</small></button>)}
      </div>
      <label className="web-row"><I n="unlock" s={15} /><span>Use my sign-in here</span><span className="sw"><input type="checkbox" aria-label="Use my sign-in here" checked={site.signIn} onChange={(e) => setSite({ signIn: e.target.checked })} /><span className="tr"><span className="kn" /></span></span></label>
      {row('trash', 'Sign out and forget this site', () => { setSite({ signIn: false }); void act({ kind: 'forget' }) }, { off: !pageUrl })}
    </div>}
    {sheet === 'more' && <div className="web-sheet two">
      {row('quote', 'Quote selected text', async () => { const text = await act({ kind: 'quote' }); if (text && session) addQuote(session, String(text)) }, { off: !canShare || !session })}
      {row('phone', web.phone ? 'Full size' : 'Phone size', () => void act({ kind: 'phone' }), { off: !pageUrl })}
      {row('record', 'Show it once', () => { from.current = pageUrl; void act({ kind: 'teach', on: true }) }, { off: !canShare || !session })}
      {row('eye', watched ? 'Stop watching' : 'Watch for changes', () => {
        if (watched) void safe(api.call('deleteChore', watched.id))
        else void safe(api.call('saveChore', { sessionId: session!, name: tab?.title || host, kind: 'watch', url: pageUrl, every: 'daily' })).then((r) => r && toast('Looks once a day, and tells you here if it changes'))
      }, { off: !canShare || !session })}
      {row('copy', 'Copy address', async () => { if (await safe(api.call('copyText', pageUrl)) !== null) toast('Page address copied') }, { off: !canShare, label: 'Copy page address' })}
      {row('link', 'Open in your browser', () => void safe(api.call('openExternal', pageUrl)), { off: !canShare, label: 'Open in default browser' })}
      {row('code', 'Developer tools', () => void act({ kind: 'devtools' }), { off: !pageUrl, label: 'Developer tools' })}
      {chores.length > 0 && <ul className="web-chores" aria-label="Shown and watched">{chores.map((c) => <li key={c.id}>
        <I n={c.kind === 'watch' ? 'eye' : 'record'} s={14} /><span title={c.lastError ?? c.url}>{c.name}<small>{c.lastError ?? (c.every ? `Next ${new Date(c.nextRun ?? 0).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'When you ask')}</small></span>
        <button type="button" className="ib sm" title="Run now" aria-label={`Run ${c.name}`} onClick={() => { setSheet(null); void safe(api.call('runChore', c.id)) }}><I n="play" s={13} /></button>
        <button type="button" className="ib sm" title="Delete" aria-label={`Delete ${c.name}`} onClick={() => void safe(api.call('deleteChore', c.id))}><I n="trash" s={13} /></button>
      </li>)}</ul>}
    </div>}
    {sheet === 'ext' && <ExtSheet guest={!!tab?.guest} off={!pageUrl} onClose={() => setSheet(null)} onStore={() => void act({ kind: 'navigate', url: 'https://chromewebstore.google.com/', fresh: true })} />}
    <ExtOfferCard />
    <StoreBar url={pageUrl} />
    {web.taught && <div className="web-held rec" role="status"><i className="lamp need" /><span>{web.taught.length ? `${web.taught.length} step${web.taught.length === 1 ? '' : 's'}` : 'Do it once, and it learns'}</span><button type="button" className="btn gh" onClick={() => void act({ kind: 'teach', on: false })}>Cancel</button><button type="button" className="btn pr" disabled={!web.taught.length} title={web.taught.length ? undefined : 'Press or fill in something on the page first'} onClick={async () => { const steps = await act({ kind: 'teach', on: false }) as WebStep[] | null; if (steps?.length) setShown({ url: from.current, steps }) }}>Done</button></div>}
    {formError && <div id="web-address-error" className="web-address-error" role="alert">{formError}</div>}
    {loading && !tab?.lamp && <div className="web-loading" role="status">Loading page…</div>}
    {web.held && <div className="web-held" role="status"><span>{web.why || 'You have the page'}</span>{!web.why && <button type="button" className="btn pr" onClick={() => void act({ kind: 'give' })}>Give it back</button>}</div>}
    <div ref={frame} className={`web-frame${web.phone ? ' phone' : ''}${tab?.lamp === 'work' ? ' working' : ''}`}>
      {shown && session ? <SaveChore {...shown} session={session} onClose={() => setShown(null)} /> : shot ? <img src={shot.image} alt={shot.text} /> : !loading && tab?.error ? <div className="web-message">
        <I n="browser" s={30} />
        <div role="alert"><strong>Couldn’t load the page</strong><p>{tab.error}</p></div>
        {(tab.failedUrl || pageUrl) && <button type="button" className="btn" onClick={() => { void navigate(tab.failedUrl || pageUrl); addressInput.current?.focus() }}><I n="refresh" />Retry page</button>}
      </div> : !pageUrl && !own && !loading && <div className="web-message"><I n="browser" s={30} /><p>Enter an address, or ask in the chat and the page opens here.</p></div>}
    </div>
    {web.shots > 1 && !shown && !['work', 'need'].includes(tab?.lamp ?? '') && <label className="web-replay"><span>{shot?.text ?? 'Replay'}</span><input type="range" min={0} max={web.shots} value={shot?.n ?? web.shots} aria-label="Replay what it did" aria-valuetext={shot?.text ?? 'Now'} onChange={(e) => void replay(+e.target.value)} /></label>}
  </aside>
}

function SaveChore({ url, steps: first, session, onClose }: { url: string; steps: WebStep[]; session: string; onClose: () => void }) {
  const [steps, setSteps] = useState(first)
  const [name, setName] = useState('')
  const [every, setEvery] = useState<Chore['every']>(null)
  const save = () => void safe(api.call('saveChore', { sessionId: session, name, kind: 'steps', url, steps, every })).then((r) => { if (r) { onClose(); toast(`Saved. Type /${r.at(-1)!.name} to run it.`) } })
  return <form className="save-chore" onSubmit={(e) => { e.preventDefault(); if (name.trim() && steps.length) save() }}>
    <input className="inp" autoFocus aria-label="Name" placeholder="Name it, like latest bill" value={name} onChange={(e) => setName(e.target.value)} />
    <ol>{steps.map((s, i) => <li key={i}><i>{i + 1}.</i><span>{s.do === 'press' ? `Press “${s.label}”` : `Fill in “${s.label}”${s.secret ? ', by you each time' : s.text ? ` with “${s.text}”` : ''}`}</span><button type="button" className="ib sm" title="Leave this out" aria-label={`Leave out step ${i + 1}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))}><I n="x" s={12} /></button></li>)}</ol>
    <div className="seg" role="radiogroup" aria-label="When it runs" onKeyDown={navigateGroup}>{([[null, 'When I ask'], ['daily', 'Every day'], ['monthly', 'Every month']] as const).map(([v, t]) => <button type="button" key={t} role="radio" aria-checked={every === v} tabIndex={every === v ? 0 : -1} className={every === v ? 'on' : ''} onClick={() => setEvery(v)}>{t}</button>)}</div>
    <div>{(!steps.length || !name.trim()) && <span className="why-off">{steps.length ? 'Name it to save' : 'No steps left'}</span>}<button type="button" className="btn gh" onClick={onClose}>Discard</button><button className="btn pr" disabled={!name.trim() || !steps.length}>Save</button></div>
  </form>
}

export function TabPicker() {
  const open = useStore((s) => !!s.tabPicker)
  const [tabs, setTabs] = useState<{ app: string; title: string; url: string }[] | null>(null)
  useEffect(() => {
    if (!open) return setTabs(null)
    void safe(api.call('outsideTabs')).then((t) => t ? setTabs(t) : set({ tabPicker: false }))
  }, [open])
  const card = useRef<HTMLElement>(null)
  useAway(open, { el: () => card.current, holds: (n) => !!card.current?.contains(n), close: () => set({ tabPicker: false }), back: () => document.getElementById('composer'), late: true })
  if (!open) return null
  return <section ref={card} className="tab-picker rise" aria-label="Tabs from Chrome and Safari">
    <header><strong>{tabs ? tabs.length ? 'Bring in a tab' : 'No tabs open in Chrome or Safari' : 'Looking at your tabs…'}</strong><button type="button" className="ib sm" aria-label="Close" onClick={() => set({ tabPicker: false })}><I n="x" s={14} /></button></header>
    {!!tabs?.length && <ul>{tabs.map((t, i) => <li key={i}><button type="button" className="web-row" title={t.url} onClick={() => { set({ tabPicker: false }); openBrowser(t.url) }}><I n="browser" s={15} /><span>{t.title || t.url}</span><small>{siteOf(t.url)}</small></button></li>)}</ul>}
  </section>
}
