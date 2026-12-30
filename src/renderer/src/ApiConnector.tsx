import { useEffect, useRef, useState } from 'react'
import type { ApiDraft, ApiInfo, ApiMethod, ApiRequest, ApiResult, ApiSignIn } from '../../core/apis'
import { Dropdown } from './Dropdown'
import { api, safe, set, toast, useKept, useStore } from './store'

const SIGN_INS: { value: ApiSignIn; label: string; field?: string; hint?: string; key?: string }[] = [
  { value: 'none', label: 'No sign-in' },
  { value: 'bearer', label: 'Bearer token', key: 'Token' },
  { value: 'header', label: 'Key in a header', field: 'Header', hint: 'X-API-Key', key: 'Key' },
  { value: 'query', label: 'Key in the address', field: 'Its name there', hint: 'api_key', key: 'Key' },
  { value: 'basic', label: 'User name and password', field: 'User name', key: 'Password' }
]
const METHODS: ApiMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const KEYISH = /key|token|secret|password|appid|signature/i
const size = (n: number) => n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`
const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text } }

export interface ApiForm { id?: string; base: string; label: string; named: boolean; signIn: ApiSignIn; field: string; headers: string; about: string; path: string; hasKey: boolean }
export const newApi = (): ApiForm => ({ base: '', label: '', named: false, signIn: 'none', field: '', headers: '', about: '', path: '', hasKey: false })
const formOf = (a: ApiInfo): ApiForm => ({ id: a.id, base: a.base, label: a.label, named: true, signIn: a.signIn, field: a.field, headers: Object.entries(a.headers).map(([k, v]) => `${k}: ${v}`).join('\n'), about: a.about, path: a.example, hasKey: a.hasKey })

/** Takes a pasted address apart: where the API is, what to ask it, and a key that was in it. */
export function fromAddress(text: string): Partial<ApiForm> & { key?: string } {
  const base = text.trim()
  let url: URL
  try { url = new URL(base) } catch { return { base: text } }
  const words = url.hostname.split('.').filter((w) => !['www', 'api', 'com', 'org', 'net', 'io', 'dev', 'co', 'app'].includes(w))
  const label = (words.at(-1) ?? url.hostname).replace(/^./, (c) => c.toUpperCase())
  if (!url.search) return { base: text, label }
  const found = [...url.searchParams].find(([name]) => KEYISH.test(name))
  if (found) url.searchParams.delete(found[0])
  return { base: url.origin + url.pathname, label, path: url.search, ...(found ? { signIn: 'query' as const, field: found[0], key: found[1] } : {}) }
}

function draftOf(f: ApiForm, key: string, example = ''): ApiDraft {
  const headers: Record<string, string> = {}
  for (const line of f.headers.split('\n').filter((l) => l.trim())) {
    const at = line.indexOf(':')
    if (at < 1) throw new Error('Write each header as a name, a colon and a value.')
    headers[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return { id: f.id, label: f.label, base: f.base, signIn: f.signIn, field: f.field, headers, about: f.about, example, key }
}

/** Sends one request and shows what comes back. */
export function TryApi({ send, path, setPath, worked, base }: { send: (r: ApiRequest) => Promise<ApiResult>; path: string; setPath: (p: string) => void; worked?: (path: string) => void; base: string }) {
  const [method, setMethod] = useState<ApiMethod>('GET')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [got, setGot] = useState<ApiResult | null>(null)
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const run = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    setGot(null)
    try {
      const r = await send({ method, path, ...(method === 'GET' ? {} : { body }) })
      if (!live.current) return
      setGot(r)
      if (r.ok && method === 'GET') worked?.(path)
    } catch (e) { if (live.current) setError((e as Error).message) }
    if (live.current) setBusy(false)
  }
  const text = got?.text ? pretty(got.text) : ''
  return <div className="cn-try" role="group" aria-label="Try a request">
    <div className="cn-ask"><Dropdown label="Kind of request" compact value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: m }))} />
      <input className="inp" aria-label="Path" title={base} spellCheck={false} autoComplete="off" placeholder="/path?name=value" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void run() } }} />
      <button type="button" className="btn" disabled={busy || !base.trim()} onClick={() => void run()}>{busy ? 'Asking…' : 'Try it'}</button></div>
    {method !== 'GET' && <><textarea className="inp" aria-label="What to send" rows={3} spellCheck={false} placeholder={'{"name": "value"}'} value={body} onChange={(e) => setBody(e.target.value)} />
      <p className="cn-note">This is sent for real, and can change something in the other service.</p></>}
    {error && <p className="cn-note warn" role="alert">{error}</p>}
    {got && <><p className={`cn-note${got.ok ? '' : ' warn'}`} role="status">{got.says} ({got.status}), {size(got.bytes)} in {got.ms} ms{got.cut ? '. Only the first 2 MB is here' : ''}</p>
      {text ? <pre tabIndex={0} aria-label="What it answered">{text.slice(0, 40_000)}{text.length > 40_000 ? '\n…' : ''}</pre> : <p className="cn-note">{got.bytes ? `A file of type ${got.type}, which can’t be shown as text.` : 'The answer is empty.'}</p>}
      {text && <div className="cn-acts"><button type="button" className="btn" onClick={() => void safe(api.call('copyText', text).then(() => true)).then((ok) => ok && toast('Answer copied'))}>Copy</button></div>}</>}
  </div>
}

/** The form for a new API, or for changing one. What is typed is kept while the page is closed, except the key. */
export function ApiEditor({ start, close, saved }: { start: ApiInfo | null; close: () => void; saved: (a: ApiInfo) => void }) {
  const projectId = useStore((s) => s.currentProjectId)
  const [form, setForm] = useKept<ApiForm>(`api:${start?.id ?? 'new'}`, start ? formOf(start) : newApi())
  const [key, setKey] = useState('')
  const [example, setExample] = useState(start?.example ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = (d: Partial<ApiForm>) => { setForm((f) => ({ ...f, ...d })); setError('') }
  const how = SIGN_INS.find((s) => s.value === form.signIn)!
  const done = () => { setForm(undefined); setKey(''); close() }
  const address = (text: string) => {
    const { key: found, label, ...d } = fromAddress(text)
    change({ ...d, ...(form.named || !label ? {} : { label }) })
    if (found) { setKey(found); toast('The key was taken out of the address. It will be locked when you save.') }
  }
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const a = await api.call('saveApi', projectId, draftOf(form, key, example))
      done()
      saved(a)
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return <form className="cn-card cn-api rise" aria-label={start ? `Change ${start.label}` : 'Add an API'} onSubmit={(e) => { e.preventDefault(); void save() }}>
    <strong>{start ? `Change ${start.label}` : 'Add an API'}</strong>
    <div className="cn-fields"><label>Address<input className="inp" autoFocus spellCheck={false} placeholder="https://api.example.com/v1" value={form.base} disabled={busy} onChange={(e) => address(e.target.value)} /></label>
      <label className="short">Name<input className="inp" spellCheck={false} maxLength={40} value={form.label} disabled={busy} onChange={(e) => change({ label: e.target.value, named: true })} /></label></div>
    <div className="cn-ln"><span>Sign-in</span><Dropdown label="Sign-in" align="right" value={form.signIn} disabled={busy} onChange={(signIn) => { change({ signIn, field: '' }); setKey('') }} options={SIGN_INS.map(({ value, label }) => ({ value, label }))} /></div>
    {how.key && <div className="cn-fields">
      {how.field && <label className="short">{how.field}<input className="inp" spellCheck={false} autoComplete="off" placeholder={how.hint} value={form.field} disabled={busy} onChange={(e) => change({ field: e.target.value })} /></label>}
      <label>{how.key}<input className="inp" type="password" autoComplete="off" spellCheck={false} placeholder={form.hasKey && start?.signIn === form.signIn ? 'Saved. Type to replace it' : ''} value={key} disabled={busy} onChange={(e) => { setKey(e.target.value); setError('') }} /></label></div>}
    {how.key && <p className="cn-note">Locked with your Mac’s keychain. Claude, Codex and your chats never see it.</p>}
    <div className="cn-draft"><label>What is it for? (optional)<textarea className="inp" rows={2} maxLength={2000} placeholder="Weather by place. /forecast takes latitude and longitude." value={form.about} disabled={busy} onChange={(e) => change({ about: e.target.value })} /></label></div>
    <details className="cn-built" open={form.headers ? true : undefined}><summary>Other headers</summary><div className="cn-draft"><label>One on each line<textarea className="inp" rows={2} spellCheck={false} placeholder="X-Version: 2" value={form.headers} disabled={busy} onChange={(e) => change({ headers: e.target.value })} /></label></div></details>
    <TryApi base={form.base} path={form.path} setPath={(path) => change({ path })} worked={setExample} send={async (r) => api.call('testApi', draftOf(form, key), r)} />
    {error && <p className="cn-note warn" role="alert">{error}</p>}
    <div className="cn-acts"><button className="btn pr" disabled={busy || !form.base.trim()}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn" disabled={busy} onClick={done}>Cancel</button></div>
  </form>
}

/** What a saved API adds to its open row. */
export function ApiMore({ info, on, reload }: { info: ApiInfo; on: boolean; reload: () => Promise<unknown> }) {
  const sessionId = useStore((s) => s.currentSessionId)
  const [path, setPath] = useState(info.example)
  const [mode, setMode] = useState<'' | 'edit' | 'remove'>('')
  const [busy, setBusy] = useState(false)
  if (mode === 'edit') return <ApiEditor start={info} close={() => setMode('')} saved={(a) => { toast(`${a.label} is saved`); void reload() }} />
  return <>
    <div className="cn-ln"><span>Try it<small>{info.base}</small></span></div>
    {info.signIn !== 'none' && !info.hasKey && <div className="cn-ln" role="status"><span>Its key isn’t on this Mac<small>Backups leave keys out. Add it again under Change.</small></span></div>}
    <TryApi base={info.base} path={path} setPath={setPath} send={(r) => api.call('callApi', info.id, r)} />
    {mode === 'remove' ? <div className="cn-acts"><span className="cn-sure">Remove {info.label}{info.hasKey ? ' and its key' : ''}?</span>
      <button type="button" className="btn dn" autoFocus disabled={busy} onClick={async () => { setBusy(true); const ok = await safe(api.call('removeApi', info.id).then(() => true)); await reload(); if (ok) toast(`${info.label} is removed`); else setBusy(false) }}>Remove</button><button type="button" className="btn" disabled={busy} onClick={() => setMode('')}>Keep</button></div>
      : <div className="cn-acts">{sessionId && on && <button type="button" className="btn" onClick={() => set({ fill: { sessionId, text: `Use ${info.label} to ` }, settingsOpen: false, page: 'chat' })}>Use it in a chat</button>}
        <button type="button" className="btn" onClick={() => setMode('edit')}>Change</button><button type="button" className="btn dn" onClick={() => setMode('remove')}>Remove</button></div>}
  </>
}
