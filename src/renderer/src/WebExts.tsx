import { useState } from 'react'
import { api, safe, set, toast, useStore } from './store'
import { I } from './icons'
import { EVERY, storeId, type ExtAccess, type WebExt, type WebExtAction, type WebExtState } from '../../shared/webext'

export const doExt = async (a: WebExtAction): Promise<WebExtState | null> => {
  const s = await safe(api.call('webExts', a)) as WebExtState | null
  if (s) set({ webExts: s })
  return s
}

const some = (sites: string[], n: number) => sites.length <= n ? sites.join(', ') : `${sites.slice(0, n - 1).join(', ')} and ${sites.length - n + 1} more`
const where = (a: ExtAccess) => a.sites.includes(EVERY) ? 'Every site' : a.sites.length ? some(a.sites, 2) : a.can.includes('press') ? 'Only when you press it' : 'No pages'
const NOTE: Record<WebExt['note'], string> = { '': '', gone: 'Taken out of the Chrome Web Store', more: 'Wants more access', broken: 'Its files are missing or don’t work' }

function lines(a: ExtAccess): [string, string, string?][] {
  const every = a.sites.includes(EVERY)
  const out: [string, string, string?][] = []
  if (every) out.push(['eye', 'Reads and changes every site, with your sign-ins', 'warn'])
  else if (a.sites.length) out.push(['eye', `Reads and changes ${some(a.sites, 3)}`])
  if (a.can.includes('cookies')) out.push(['unlock', 'Can copy your sign-ins there', 'warn'])
  if (a.can.includes('see') && !every) out.push(['link', 'Sees the address of every page'])
  if (a.can.includes('net')) out.push(['shield', 'Blocks or changes what pages load'])
  if (a.can.includes('apps')) out.push(['laptop', 'Talks to apps on this Mac', 'warn'])
  if (a.can.includes('copied')) out.push(['copy', 'Reads what you copied', 'warn'])
  if (a.can.includes('press')) out.push(['hand', 'Sees a page’s address when you press it'])
  if (!out.length) out.push(['check', 'Can’t see your pages'])
  return out
}

const Icon = ({ src, s = 20 }: { src: string; s?: number }) => src ? <img src={src} width={s} height={s} alt="" draggable={false} /> : <I n="plug" s={s} />
const press = (id: string) => (e: React.MouseEvent<HTMLElement>) => {
  const { x, y, width, height } = e.currentTarget.getBoundingClientRect()
  void doExt({ kind: 'press', id, at: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) } })
}

// The buttons beside the address, when there is room.
export function ExtButtons({ off }: { off: boolean }) {
  const list = useStore((s) => s.webExts.list).filter((e) => e.on && e.button).slice(0, 3)
  return <>{list.map((e) => <button type="button" key={e.id} className="ib nodrag ext-button" title={e.name} aria-label={e.name} disabled={off} onClick={press(e.id)}><Icon src={e.icon} s={17} />{e.badge && <b>{e.badge}</b>}</button>)}</>
}

// What one asks for, before anything in it runs.
export function ExtOfferCard() {
  const { offer: o, busy } = useStore((s) => s.webExts)
  if (!o) return null
  return <section className="ext-offer" aria-label={`Add ${o.name}`}>
    <header><Icon src={o.icon} s={34} /><strong>{o.name}</strong></header>
    {o.access.never ? <p role="alert">{o.access.never}</p> : <ul>
      {lines(o.access).map(([icon, text, tone]) => <li key={text} className={tone}><I n={icon} s={16} /><span title={icon === 'eye' ? o.access.sites.filter((s) => s !== EVERY).join(', ') || undefined : undefined}>{text}</span></li>)}
      {o.access.wont.length > 0 && <li className="wont"><I n="x" s={16} /><span>Won’t work here: {o.access.wont.map((w) => w[0]!.toLowerCase() + w.slice(1)).join(', ')}</span></li>}
    </ul>}
    <footer>
      <button type="button" className="btn gh" onClick={() => void doExt({ kind: 'cancel' })}>{o.access.never ? 'Close' : 'Cancel'}</button>
      {!o.access.never && <button type="button" className="btn pr" disabled={busy} onClick={() => void doExt({ kind: 'add' }).then((r) => r && toast(`${o.name} is on. Reload pages that were open to use it there.`))}>{o.have ? 'Allow' : 'Add'}</button>}
    </footer>
  </section>
}

// On an extension's page in the store, whose own button only works in Chrome.
export function StoreBar({ url }: { url: string }) {
  const id = storeId(url)
  const { list, offer, busy } = useStore((s) => s.webExts)
  if (!id || offer) return null
  const have = list.some((e) => e.id === id)
  return <div className="web-held ext-store" role="status"><I n={have ? 'check' : 'plug'} s={16} /><span>{have ? 'In Thunder' : 'Add it to Thunder'}</span>{!have && <button type="button" className="btn pr" disabled={busy} onClick={() => void doExt({ kind: 'look', url })}>{busy ? 'Getting it…' : 'Add'}</button>}</div>
}

export function ExtSheet({ guest, off, onStore, onClose }: { guest: boolean; off: boolean; onStore: () => void; onClose: () => void }) {
  const { list, busy } = useStore((s) => s.webExts)
  const [going, setGoing] = useState('')
  return <div className="web-sheet ext-sheet" role="group" aria-label="Extensions">
    {guest && list.length > 0 && <p className="ext-note"><I n="eyeoff" s={14} />Off on this page, which was opened without your sign-in</p>}
    {list.map((e) => going === e.id ? <div key={e.id} className="ext-row"><Icon src={e.icon} /><span>Remove {e.name} and what it saved?</span><button type="button" className="btn gh" autoFocus onClick={() => setGoing('')}>Keep</button><button type="button" className="btn dn" onClick={() => { setGoing(''); void doExt({ kind: 'remove', id: e.id }) }}>Remove</button></div>
      : <div key={e.id} className={`ext-row${e.on ? '' : ' off'}`}>
        <button type="button" className="web-row" title={e.button ? `Open ${e.name}` : e.name} disabled={!e.on || !e.button || off || guest} onClick={(ev) => { press(e.id)(ev); onClose() }}><Icon src={e.icon} /><span>{e.name}<small className={e.note ? 'warn' : ''}>{NOTE[e.note] || where(e.access)}</small></span>{e.badge && <b>{e.badge}</b>}</button>
        {e.note === 'more' && <button type="button" className="btn" onClick={() => { onClose(); void doExt({ kind: 'review', id: e.id }) }}>Look</button>}
        {e.options && <button type="button" className="ib sm" title="Options" aria-label={`Options of ${e.name}`} onClick={() => { onClose(); void doExt({ kind: 'options', id: e.id }) }}><I n="gear" s={14} /></button>}
        <button type="button" className="ib sm" title="Remove" aria-label={`Remove ${e.name}`} onClick={() => setGoing(e.id)}><I n="trash" s={14} /></button>
        <label className="sw" title={e.on ? 'On' : 'Off'}><input type="checkbox" aria-label={e.name} checked={e.on} disabled={busy || e.note === 'gone'} onChange={(ev) => void doExt({ kind: 'on', id: e.id, on: ev.target.checked })} /><span className="tr"><span className="kn" /></span></label>
      </div>)}
    <div className="ext-add">
      <button type="button" className="web-row" onClick={() => { onClose(); onStore() }}><I n="plus" s={15} /><span>Chrome Web Store</span></button>
      <button type="button" className="web-row" onClick={() => { onClose(); void doExt({ kind: 'folder' }) }}><I n="folder" s={15} /><span>From a folder</span></button>
    </div>
  </div>
}
