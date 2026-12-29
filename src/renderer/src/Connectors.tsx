import { Dropdown } from './Dropdown'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { appThings, idle, isOff, isOn, live, room, skillThings, weight, type Spot, type Thing, type UseReport } from '../../core/checkup'
import type { ConnectorInventory } from '../../core/connstatus'
import { CATALOG } from '../../core/connectorCatalog'
import type { Extension } from '../../core/extensions'
import type { AppRule, Reach } from '../../core/reach'
import type { EngineId, Session, SkillHit } from '../../shared/types'
import { api, safe, set, toast, useStore, useKept } from './store'
import { brandFor, ConnectorIcon, I, ProviderLogo } from './icons'
import { AddedSkills, SkillCards } from './Skills'
import { ApiEditor, ApiMore, fromAddress, newApi, type ApiForm } from './ApiConnector'
import './connectors.css'

type View = 'apps' | 'skills' | 'check'
type Place = 'both' | EngineId
interface Flow { id: string; label: string; engines: EngineId[]; at: number; web: boolean }
interface ServerForm { text: string; name: string; named: boolean; to: Place; busy: boolean; error: string; ok: { signIn: boolean; tools: string[] } | null }

const ENGINES: EngineId[] = ['claude', 'codex']
const NAME: Record<EngineId, string> = { claude: 'Claude', codex: 'Codex' }
const KIND = { app: 'plug', skill: 'bolt', command: 'terminal', plugin: 'artifacts', agent: 'user' } as const
const num = (n: number) => n.toLocaleString('en-US')
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches
const zone = (t: Thing): Place | null => live(t.claude) ? live(t.codex) ? 'both' : 'claude' : live(t.codex) ? 'codex' : null
const needs = (t: Thing) => ENGINES.filter((e) => t[e] === 'auth' || t[e] === 'fail')
const placeName = (p: Place | null) => p === 'both' ? 'Claude and Codex' : p ? NAME[p] : 'neither'
const isAddress = (q: string) => /^https?:\/\/\S+\.\S+/i.test(q) || /^(npx|uvx|bunx|node|python3?|docker|deno)\s+\S/.test(q)
function nameFor(text: string): string {
  const host = /^https?:\/\/([^/:]+)/i.exec(text)?.[1]
  if (host) return host.split('.').filter((s) => !['mcp', 'www', 'api', 'ai'].includes(s))[0] ?? 'server'
  return (text.split(/\s+/).find((s) => !/^(npx|uvx|bunx|node|python3?|docker|deno|run|-.*)$/.test(s)) ?? '').replace(/(.)@.*$/, '$1').replace(/^.*\//, '').replace(/[^\w-]+/g, '-').toLowerCase()
}

const missing = (id: string, label: string): Thing => ({ key: `app:${id}`, kind: 'app', id, label, about: '', claude: 'no', codex: 'no', uses: 0, words: { claude: 0, codex: 0 }, answer: 0, typed: false, builtin: false, invoke: '', copies: false, parts: [], can: [], path: {} })

function Mark({ thing, size = 34 }: { thing: Thing; size?: number }) {
  if (thing.kind !== 'app') return <span className="cn-mark kind" style={{ width: size, height: size }}><I n={KIND[thing.kind]} s={Math.round(size * 0.52)} /></span>
  if (brandFor(thing.id) || thing.id.includes('slack')) return <ConnectorIcon name={thing.id} size={size} />
  return <span className="cn-mark" style={{ width: size, height: size }}>{thing.label[0]?.toUpperCase()}</span>
}

// Off and signed out are said on the row too, so the dot is never the only sign.
const SPOT_SAYS: Record<Spot, string> = { on: 'works. Press to turn off', auth: 'is signed out. Press to sign in', fail: 'didn’t answer. Press to fix', off: 'is off. Press to turn on', no: 'isn’t connected. Press to connect', shut: 'is off in its own settings' }

export function ConnectorsBody({ onCount }: { onCount?: (on: number) => void }) {
  const projectId = useStore((s) => s.currentProjectId)
  const sessionId = useStore((s) => s.currentSessionId)
  const catalog = useStore((s) => s.catalog)
  const engines = useStore((s) => s.engines)
  const extVersion = useStore((s) => s.extVersion)
  const creating = useStore((s) => !!s.creator)
  const [view, setView] = useState<View>(() => { const v = sessionStorage.getItem('connectors-view'); sessionStorage.removeItem('connectors-view'); return v === 'check' ? 'check' : 'apps' })
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [flow, setFlow] = useState<Flow | null>(null)
  const [form, setForm] = useKept<ServerForm | null>('server', null)
  const [making, setMaking] = useState(false)
  const [addingApi, setAddingApi] = useKept('api:open', false)
  const [, setNewApi] = useKept<ApiForm>('api:new', newApi())
  const [found, setFound] = useState<{ q: string; hits: SkillHit[] } | null>(null)
  const [inventory, setInventory] = useState<ConnectorInventory | null>(null)
  const [list, setList] = useState<Extension[] | null>(null)
  const [reach, setReach] = useState<Reach | null>(null)
  const [use, setUse] = useState<UseReport | null>(null)
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState(false)
  const [glow, setGlow] = useState<string | null>(null)
  const turn = useRef(0)
  const running = useRef<Flow | null>(null)
  const rowsRef = useRef<HTMLDivElement>(null)

  const has = (e: EngineId) => engines.some((x) => x.engine === e && x.cliPath)

  const load = useCallback(async (refresh = false) => {
    const id = ++turn.current
    setChecking(true)
    setFailed(false)
    try {
      const [inv, r] = await Promise.all([api.call('connectorInventory', projectId, refresh), api.call('reach')])
      if (id !== turn.current) return null
      setInventory(inv)
      setReach(r)
      setUse(await api.call('useReport', projectId))
      return inv
    } catch {
      if (id === turn.current) setFailed(true)
      return null
    } finally {
      if (id === turn.current) setChecking(false)
    }
  }, [projectId])

  // Nobody has to ask for a fresh look: opening the page, coming back to it and a tool that didn't answer all bring one.
  const looked = useRef(0)
  const look = useCallback((wait: number) => {
    if (running.current || Date.now() - looked.current < wait) return
    looked.current = Date.now()
    void load(true)
    void api.call('extensions', sessionId, true).catch(() => undefined)
  }, [load, sessionId])
  useEffect(() => {
    let on = true
    void load().then((inv) => { if (on && inv && Date.now() - inv.at > 10_000) look(0) })
    return () => { on = false; turn.current++ }
  }, [load, look])
  useEffect(() => {
    const back = () => look(30_000)
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [look])
  const misses = useRef(0)
  const unsure = failed || !!inventory?.failures.length
  useEffect(() => {
    if (!unsure) { misses.current = 0; return }
    const t = setTimeout(() => { misses.current++; look(0) }, Math.min(120_000, 15_000 * 2 ** misses.current))
    return () => clearTimeout(t)
  }, [unsure, failed, inventory, look])
  useEffect(() => {
    let on = true
    void api.call('extensions', sessionId, false).then(async (l) => { if (!on) return; setList(l); setUse(await api.call('useReport', projectId)) }).catch(() => { if (on) setList((l) => l ?? []) })
    return () => { on = false }
  }, [sessionId, projectId, extVersion])
  useEffect(() => { if (view === 'check') void api.call('checkupSeen') }, [view])
  useEffect(() => () => { if (running.current) void api.call('stopConnecting') }, [])

  const apps = useMemo(() => {
    const here = inventory ? appThings(inventory.rows, use) : []
    return [...here, ...CATALOG.filter((c) => !here.some((t) => t.id === c.id)).map((c) => missing(c.id, c.label))]
  }, [inventory, use])
  const skills = useMemo(() => list && reach ? skillThings(list, reach, use) : [], [list, reach, use])
  const all = useMemo(() => [...apps, ...skills], [apps, skills])
  const waste = useMemo(() => idle(all), [all])

  const flash = (key: string) => { setGlow(key); setTimeout(() => setGlow((k) => k === key ? null : k), 1300) }
  const saveReach = async (patch: Partial<Reach>, says: string) => {
    const before = reach
    const next = await safe(api.call('setReach', patch))
    if (!next) return
    setReach(next)
    void load()
    toast(says, before ? () => { void safe(api.call('setReach', before)).then((r) => { if (r) { setReach(r); void load() } }) } : undefined)
  }
  // Switches several things at once, in the tools given for each.
  const switchThings = (changes: { thing: Thing; engines: EngineId[]; on: boolean }[], says: string) => {
    if (!reach) return
    const next = { apps: { ...reach.apps }, skills: { ...reach.skills }, plugins: { ...reach.plugins } }
    for (const { thing, engines, on } of changes) {
      const map = thing.kind === 'app' ? next.apps : thing.kind === 'plugin' ? next.plugins : next.skills
      const key = thing.kind === 'skill' ? thing.label : thing.id
      const now = new Set(map[key] ?? [])
      for (const e of engines) on ? now.delete(e) : now.add(e)
      if (now.size) map[key] = [...now]
      else delete map[key]
    }
    void saveReach(next, says)
  }

  // One tool after the other. The web page or the browser sign-in decides when each is done.
  const step = async (f: Flow, connect = true): Promise<void> => {
    running.current = f
    setFlow(f)
    const engine = f.engines[f.at]
    if (!engine) {
      running.current = null
      setFlow(null)
      const inv = await load(true)
      const t = inv && appThings(inv.rows, use).find((x) => x.id === f.id)
      if (t && zone(t) && !needs(t).length) { flash(t.key); setOpen(null); toast(`${f.label} works in ${placeName(zone(t))}`) }
      else toast(`${f.label} isn’t connected yet. Its row says what is left.`)
      return
    }
    if (!connect) return
    try {
      const result = await api.call('connectApp', projectId, f.id, engine)
      if (running.current !== f) return
      if (result === 'account') { const next = { ...f, web: true }; running.current = next; setFlow(next); return }
      await step({ ...f, at: f.at + 1, web: false })
    } catch (e) {
      if (running.current !== f) return
      running.current = null
      setFlow(null)
      toast((e as Error).message)
      void load(true)
    }
  }
  const start = (thing: Thing, engines: EngineId[]) => {
    if (running.current) { toast('Finish or cancel the one you started first.'); return }
    setOpen(thing.key)
    void step({ id: thing.id, label: thing.label, engines, at: 0, web: false })
  }
  const stop = () => {
    running.current = null
    setFlow(null)
    void api.call('stopConnecting')
    void load(true)
  }
  const onWeb = !!flow?.web
  useEffect(() => {
    if (!onWeb) return
    // Back from the browser. If it is there now, go on by itself.
    const back = async () => {
      const f = running.current
      const inv = await load(true)
      if (!f?.web || running.current !== f) return
      if (inv?.rows.find((r) => r.id === f.id)?.[f.engines[f.at]!].state === 'connected') void step({ ...f, at: f.at + 1, web: false })
    }
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [onWeb, load])

  const press = (t: Thing, e: EngineId) => {
    const s = t[e]
    if (s === 'shut') return toast(`${t.label} is off in ${NAME[e]}’s own settings.`)
    if (s === 'on' || s === 'off') {
      if (!t.can.includes(e)) return toast(t.builtin ? `${t.label} comes with ${NAME[e]}.` : `${NAME[e]} manages this one itself.`)
      return switchThings([{ thing: t, engines: [e], on: s === 'off' }], `${t.label} is ${s === 'off' ? 'on' : 'off'} in ${NAME[e]}`)
    }
    if (t.kind === 'app') {
      const known = CATALOG.find((c) => c.id === t.id)
      if (s === 'no' && known && !known[e]) return toast(known.note ?? '')
      return start(t, [e])
    }
    if (t.kind === 'skill' && !t.builtin) return void share(t)
    toast(`Only skills can be shared. This one works in ${placeName(zone(t))}.`)
  }
  const share = async (t: Thing) => {
    try { await api.call('shareSkill', t.label) } catch (e) { return toast((e as Error).message) }
    toast(`${t.label} works in both`)
    flash(t.key)
  }
  const move = (t: Thing, to: Place) => {
    const want = (e: EngineId) => to === 'both' || to === e
    const off = ENGINES.filter((e) => !want(e) && live(t[e]) && t.can.includes(e))
    const back = ENGINES.filter((e) => want(e) && t[e] === 'off')
    const fresh = ENGINES.filter((e) => want(e) && t[e] === 'no')
    const kept = ENGINES.filter((e) => !want(e) && live(t[e]) && !t.can.includes(e))
    if (kept.length) return toast(`${NAME[kept[0]!]} manages ${t.label} itself.`)
    if (off.length || back.length) switchThings([{ thing: t, engines: off, on: false }, { thing: t, engines: back, on: true }], `${t.label} ${to === 'both' ? 'works in both' : `works only in ${NAME[to]}`}`)
    if (fresh.length) t.kind === 'app' ? start(t, fresh.filter((e) => CATALOG.find((c) => c.id === t.id)?.[e] !== null)) : void press(t, fresh[0]!)
  }
  const show = (t: Thing) => {
    setView(t.kind === 'app' ? 'apps' : 'skills')
    setQuery('')
    setOpen(t.key)
    requestAnimationFrame(() => requestAnimationFrame(() => rowsRef.current?.querySelector(`[data-key="${CSS.escape(t.key)}"]`)?.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' })))
  }

  const check = async (f: ServerForm) => {
    const error = !isAddress(f.text.trim()) ? 'Paste an address that starts with https://, or a command such as npx.'
      : !/^[a-z0-9][a-z0-9_-]*$/i.test(f.name) ? 'Give it a name without spaces.'
      : inventory?.rows.some((r) => r.id === f.name.toLowerCase()) ? 'You already have one with that name.' : ''
    if (error) return setForm({ ...f, error, ok: null })
    setForm({ ...f, busy: true, error: '' })
    try {
      const ok = await api.call('checkServer', f.text)
      setForm((now) => now && { ...now, busy: false, ok })
    } catch (e) { setForm((now) => now && { ...now, busy: false, error: (e as Error).message }) }
  }
  const add = async (f: ServerForm) => {
    const targets = ENGINES.filter((e) => has(e) && (f.to === 'both' || f.to === e))
    if (!targets.length) return setForm({ ...f, error: `Install ${placeName(f.to)} first.` })
    setForm({ ...f, busy: true, error: '' })
    const errors: string[] = []
    for (const e of targets) {
      try {
        await api.call('addConnectorServer', f.name, f.text, e)
        // Codex signs in while it adds an address. Claude does it after.
        if (e === 'claude' && f.ok?.signIn) await api.call('connectorInventory', projectId, true).then(() => api.call('connectApp', projectId, f.name.toLowerCase(), 'claude'))
      } catch (x) { errors.push((x as Error).message) }
    }
    await load(true)
    if (errors.length) return setForm((now) => now && { ...now, busy: false, error: errors.join(' ') })
    setForm(null)
    toast(`${f.name} is added`)
    flash(`app:${f.name.toLowerCase()}`)
  }
  const newForm = (text = ''): ServerForm => ({ text, name: text ? nameFor(text) : '', named: false, to: 'both', busy: false, error: '', ok: null })

  const ctx: Ctx = { projectId, flow, open, glow, toggle: (k) => setOpen(open === k ? null : k), press, start, stop, next: () => { const f = running.current; if (f) void step({ ...f, at: f.at + 1, web: false }) },
    reach, saveReach, inventory, reload: () => load(true), again: () => load(), light: (t) => {
      const e = ENGINES.find((x) => t[x] === 'on')
      const m = e && catalog.find((x) => x.engine === e && x.tier === 'light')
      if (!e || !m) return toast('No light model is available right now.')
      void safe(api.call('setConnectorPreference', projectId, t.id, { engine: e, model: m.id })).then((r) => { if (r) { toast(`${t.label} now uses ${m.label}`); void load() } })
    } }

  const q = query.trim().toLowerCase()
  const words = q.split(/\s+/)
  const hits = q ? all.filter((t) => words.every((w) => `${t.label} ${t.about} ${t.kind} ${t.parts.join(' ')} ${CATALOG.find((c) => c.id === t.id)?.group ?? ''}`.toLowerCase().includes(w))) : []
  const connected = apps.filter((t) => t.claude === 'on' || t.codex === 'on')
  const calling = apps.filter((t) => needs(t).length)
  useEffect(() => { if (inventory) onCount?.(connected.length) }, [inventory, connected.length, onCount])
  const total = (e: EngineId) => all.reduce((a, t) => a + room(t, e), 0)
  const ready = skills.filter((t) => isOn(t) && !t.builtin)
  const [title, sub] = view === 'check'
    ? waste.length ? [`About ${num(waste.reduce((a, t) => a + weight(t), 0))} words are read for nothing`, `Every new chat reads this first. The striped parts were ${use?.full ? 'not used in 30 days' : 'not used yet'}.`] : ['Your chats start light', `Claude reads about ${num(total('claude'))} words before you type, and Codex ${num(total('codex'))}.`]
    : view === 'skills' ? [list ? !ready.length ? 'No skills yet' : ready.length === 1 ? '1 skill or command is ready' : `${ready.length} skills and commands are ready` : 'Reading your skills…', skills.some((t) => t.copies) ? 'Some have two different copies.' : 'In the middle, both can use it.']
    : [inventory ? `${connected.length} app${connected.length === 1 ? '' : 's'} connected${calling.length ? `, ${calling.length === 1 ? `${calling[0]!.label} needs` : `${calling.length} need`} you` : ''}` : failed ? 'Could not check your apps' : 'Checking your apps…', 'In the middle, both can use it. Drag an app across to change that.']

  const rows = (l: Thing[]) => l.map((t) => <Row key={t.key} t={t} ctx={ctx} />)
  const mine = apps.filter((t) => t.claude !== 'no' || t.codex !== 'no')
  const quiet = mine.filter((t) => !needs(t).length)
  const later = CATALOG.filter((c) => apps.some((t) => t.id === c.id && t.claude === 'no' && t.codex === 'no'))

  return <div className="cn" aria-busy={checking}>
    <div className="cn-say" role="status"><h3>{title}</h3><p>{sub}</p></div>
    <Stage things={view === 'skills' ? skills.filter((t) => t.kind === 'skill' && !t.builtin) : apps} all={all} cost={view === 'check'} skills={view === 'skills'} glow={glow} move={move} show={show} />
    <div className="cn-tools">
      <div className="cn-tabs" role="tablist" aria-label="Show">{([['apps', 'Apps'], ['skills', 'Skills'], ['check', 'Checkup']] as const).map(([v, l]) =>
        <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => { setView(v); setOpen(null); setQuery(''); setForm(null); setMaking(false); setAddingApi(false) }}>{l}{v === 'check' && waste.length > 0 && <i title={`${waste.length} unused`} />}</button>)}</div>
      <label className="cn-find"><I n="search" s={16} /><input type="search" placeholder="Find, or paste a link" aria-label="Find an app or skill, or paste a server address" value={query} onChange={(e) => { setQuery(e.target.value); setOpen(null) }} /></label>
      {view === 'apps' && <button type="button" className="btn" aria-expanded={!!form} onClick={() => { setAddingApi(false); setForm(form ? null : newForm()) }}>Add MCP server</button>}
      {view === 'apps' && <button type="button" className="btn" aria-expanded={addingApi} onClick={() => { setForm(null); setAddingApi(!addingApi) }}>Add an API</button>}
      {view === 'skills' && <button type="button" className="btn" aria-expanded={making} onClick={() => setMaking(!making)}>Make your own</button>}
    </div>
    {failed && <p className="cn-note warn" role="alert">Couldn’t check your apps. Trying again in a moment.</p>}
    {!!inventory?.failures.length && <p className="cn-note">{inventory.failures.join(' and ')} didn’t fully answer, so some of this may be old. Trying again in a moment.</p>}
    {making && view === 'skills' && <Make creating={creating} close={() => setMaking(false)} made={(kind, name) => { setMaking(false); setQuery(''); setOpen(`${kind}:${name}`); flash(`${kind}:${name}`) }} />}
    {addingApi && view === 'apps' && <ApiEditor start={null} close={() => setAddingApi(false)} saved={(a) => { toast(`${a.label} works in Claude and Codex`); void load().then(() => { setOpen(`app:${a.id}`); flash(`app:${a.id}`) }) }} />}
    {form && <AddServer form={form} change={setForm} check={check} add={add} />}
    <div className="cn-rows" ref={rowsRef}>
      {q ? isAddress(query.trim())
        ? <div className="cn-it"><div className="cn-row"><span className="cn-mark kind" style={{ width: 34, height: 34 }}><I n="plug" s={18} /></span><span className="cn-t"><b>{nameFor(query.trim())}</b><small>{query.trim()}</small></span>
          <button type="button" className="btn pr" onClick={() => { const f = newForm(query.trim()); setView('apps'); setQuery(''); void check(f) }}>Add this server</button>
          {/^https?:/i.test(query.trim()) && <button type="button" className="btn" onClick={() => { const { key: _, ...d } = fromAddress(query); setNewApi({ ...newApi(), ...d }); setView('apps'); setForm(null); setAddingApi(true); setQuery('') }}>Add as an API</button>}</div></div>
        : <>{rows(hits)}{!hits.length && <p className="cn-empty">Nothing here called “{query.trim()}”.</p>}
          {found?.q === q ? <><Head title="From skills.sh" />{found.hits.length ? <SkillCards hits={found.hits} session={null} /> : <p className="cn-empty">Nothing there fits.</p>}</>
            : <p className="cn-more"><button type="button" className="btn" title="Only these words are sent to skills.sh" onClick={() => void safe(api.call('findSkills', q)).then((h) => h && setFound({ q, hits: h }))}>Look for a skill on skills.sh</button></p>}</>
      : view === 'apps' ? <>
        {calling.length > 0 && <><Head title="Needs you" />{rows(calling)}</>}
        {quiet.some(isOn) && <><Head title="Connected" />{rows(quiet.filter(isOn).sort((a, b) => b.uses - a.uses))}</>}
        {quiet.some((t) => !isOn(t)) && <><Head title="Off" note="Not in your chats" />{rows(quiet.filter((t) => !isOn(t)))}</>}
        {inventory && [...new Set(later.map((c) => c.group))].map((g) => <div key={g}><Head title={g} /><div className="cn-grid">{rows(later.filter((c) => c.group === g).map((c) => apps.find((t) => t.id === c.id)!))}</div></div>)}
      </> : view === 'skills' ? <>
        {!list && <p className="cn-empty">Asking Claude and Codex what they have…</p>}
        {skills.some((t) => t.copies) && <><Head title="Needs you" />{rows(skills.filter((t) => t.copies))}</>}
        {([['skill', 'Skills', ''], ['command', 'Commands', 'Type / to run one'], ['plugin', 'Plugins', 'Bundles of skills and apps'], ['agent', 'Subagents', '']] as const).map(([k, l, note]) => {
          const g = skills.filter((t) => t.kind === k && isOn(t) && !t.copies && !t.builtin)
          return g.length > 0 && <div key={k}><Head title={l} note={note} />{rows(g)}</div>
        })}
        {skills.some(isOff) && <><Head title="Off" note="Not in your chats" />{rows(skills.filter(isOff))}</>}
        <AddedSkills />
        {skills.some((t) => t.builtin) && <details className="cn-built"><summary>Built in ({skills.filter((t) => t.builtin).length})</summary>{rows(skills.filter((t) => t.builtin))}</details>}
      </> : <Checkup all={all} waste={waste} use={use} ctx={ctx} off={(l) => switchThings(l.map((t) => ({ thing: t, engines: t.can.filter((e) => live(t[e])), on: false })), l.length === 1 ? `${l[0]!.label} is off` : `${l.length} turned off. Mention an app in a chat to get it back`)} on={(t) => switchThings([{ thing: t, engines: ENGINES.filter((e) => t[e] === 'off'), on: true }], `${t.label} is on`)} />}
    </div>
  </div>
}

const Head = ({ title, note, children }: { title: string; note?: string; children?: React.ReactNode }) => <h4 className="cn-h">{title}{note && <small>{note}</small>}{children}</h4>

interface Ctx {
  projectId: string | null
  flow: Flow | null
  open: string | null
  glow: string | null
  toggle: (key: string) => void
  press: (t: Thing, e: EngineId) => void
  start: (t: Thing, engines: EngineId[]) => void
  stop: () => void
  next: () => void
  reach: Reach | null
  saveReach: (patch: Partial<Reach>, says: string) => Promise<void>
  inventory: ConnectorInventory | null
  reload: () => Promise<unknown>
  // What Thunder itself keeps, without asking the tools again.
  again: () => Promise<unknown>
  light: (t: Thing) => void
}

function Via({ t, press }: { t: Thing; press: Ctx['press'] }) {
  return <span className="cn-via">{ENGINES.map((e) => { const says = `${t.label} in ${NAME[e]} ${SPOT_SAYS[t[e]]}`; return <button key={e} type="button" data-s={t[e]} title={says} aria-label={says} onClick={() => press(t, e)}><ProviderLogo engine={e} size={22} /></button> })}</span>
}

function Row({ t, ctx }: { t: Thing; ctx: Ctx }) {
  const flowing = ctx.flow?.id === t.id && t.kind === 'app'
  const open = ctx.open === t.key || flowing
  const known = t.kind === 'app' ? CATALOG.find((c) => c.id === t.id) : undefined
  const fresh = t.claude === 'no' && t.codex === 'no'
  const need = needs(t)
  const web = t.kind === 'app' ? ctx.inventory?.rows.find((r) => r.id === t.id)?.api : undefined
  const both = ENGINES.filter((e) => !known || known[e])
  const line = need.length ? <small className="warn">{t[need[0]!] === 'auth' ? `Signed out of ${need.map((e) => NAME[e]).join(' and ')}` : `Didn’t answer in ${need.map((e) => NAME[e]).join(' and ')}`}</small>
    : t.copies ? <small className="warn">Claude and Codex have different copies</small>
    : fresh || ENGINES.some((e) => t[e] === 'no' && known?.note === `Not confirmed for ${NAME[e]} yet.`) ? known?.note && <small>{known.note}</small>
    : web && !isOff(t) ? <small>{`API at ${web.base.replace(/^https?:\/\//, '')}${t.uses ? `, used ${num(t.uses)} time${t.uses === 1 ? '' : 's'} this month` : ''}`}</small>
    : isOff(t) ? <small>{t.kind === 'app' ? `Off. Your ${web ? 'key' : 'sign-in'} is kept` : 'Off. Still on this Mac'}</small>
    : <small>{t.kind === 'app' ? t.uses ? `Used ${num(t.uses)} time${t.uses === 1 ? '' : 's'} this month` : 'Not used in Thunder this month' : t.about}</small>
  return <article className={`cn-it${open ? ' open' : ''}${ctx.glow === t.key ? ' glow' : ''}`} data-key={t.key} aria-label={t.label}>
    <div className="cn-row"><Mark thing={t} />
      <button type="button" className="cn-t" aria-expanded={open} onClick={() => ctx.toggle(t.key)}><b>{t.label}</b>{line}</button>
      {!flowing && need.length > 0 && <button type="button" className="btn pr" onClick={() => ctx.start(t, need)}>{t[need[0]!] === 'auth' ? 'Sign in' : 'Fix it'}</button>}
      {!open && t.copies && <button type="button" className="btn pr" onClick={() => ctx.toggle(t.key)}>Choose</button>}
      {fresh ? !open && <button type="button" className="btn" aria-label={`Connect ${t.label}`} onClick={() => ctx.start(t, both)}>Connect</button> : <Via t={t} press={ctx.press} />}
    </div>
    {flowing ? <Steps ctx={ctx} /> : open && (fresh ? <Where t={t} both={both} start={ctx.start} /> : t.kind === 'app' ? <AppMore t={t} ctx={ctx} /> : <SkillMore t={t} ctx={ctx} />)}
  </article>
}

function Where({ t, both, start }: { t: Thing; both: EngineId[]; start: Ctx['start'] }) {
  const [to, setTo] = useState<Place>(both.length === 2 ? 'both' : both[0]!)
  return <div className="cn-in"><div className="cn-ln"><span>Where should it work?<small>You sign in once for each.</small></span>
    <Pick label="Where should it work?" value={to} set={setTo} options={both.length === 2 ? [['both', 'Both'], ['claude', 'Claude'], ['codex', 'Codex']] : [[both[0]!, NAME[both[0]!]]]} /></div>
    <div className="cn-acts"><button type="button" className="btn pr" onClick={() => start(t, to === 'both' ? both : [to])}>Connect {t.label}</button></div></div>
}

function Steps({ ctx }: { ctx: Ctx }) {
  const f = ctx.flow!
  return <div className="cn-in"><ol className="cn-steps">{f.engines.map((e, i) => <li key={e} className={i < f.at ? 'done' : ''}><ProviderLogo engine={e} size={22} />
    <span>{i < f.at ? `Done for ${NAME[e]}` : i > f.at ? `Then once more for ${NAME[e]}` : f.web ? `Connect it for ${NAME[e]} on the page that opened, then come back` : `Say yes in your browser for ${NAME[e]}`}</span>{i === f.at && <i className="cn-dots"><i /><i /><i /></i>}{i < f.at && <I n="check" s={16} />}</li>)}</ol>
    <div className="cn-acts">{f.web && <button type="button" className="btn pr" onClick={ctx.next}>I’ve done it</button>}<button type="button" className="btn" onClick={ctx.stop}>Cancel</button></div></div>
}

function Pick<T extends string>({ label, value, set, options }: { label: string; value: T; set: (v: T) => void; options: [T, string][] }) {
  return <div className="cn-pick" role="radiogroup" aria-label={label}>{options.map(([v, l], i) => <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1} onClick={() => set(v)} onKeyDown={(e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = (i + d + options.length) % options.length
    set(options[n]![0])
    ;(e.currentTarget.parentElement?.children[n] as HTMLElement).focus()
  }}>{l}</button>)}</div>
}

function AppMore({ t, ctx }: { t: Thing; ctx: Ctx }) {
  const catalog = useStore((s) => s.catalog)
  const projects = useStore((s) => s.projects)
  const [metas, setMetas] = useState<Record<string, string[]>>({})
  const [ask, setAsk] = useState<EngineId[] | null>(null)
  const [busy, setBusy] = useState(false)
  const row = ctx.inventory?.rows.find((r) => r.id === t.id)
  const rule = ctx.reach?.rules[t.id] ?? 'same'
  useEffect(() => {
    let on = true
    void Promise.all(projects.map(async (p) => [p.id, (await api.call('projectMeta', p.id)).disabledConnectors] as const)).then((l) => { if (on) setMetas(Object.fromEntries(l)) }).catch(() => undefined)
    return () => { on = false }
  }, [projects])
  const outOf = projects.filter((p) => metas[p.id]?.includes(t.id))
  const own = ENGINES.filter((e) => row?.[e].server)
  const web = ENGINES.filter((e) => t[e] !== 'no' && !own.includes(e))
  const models = catalog.filter((m) => t[m.engine] === 'on')
  const pref = row?.preference
  return <div className="cn-in">
    <div className="cn-ln"><span>What it may do</span><Pick label="What it may do" value={rule as AppRule | 'same'} options={[['same', 'Same as Permissions'], ['ask', 'Always ask first'], ['read', 'Only read']]} set={(v) => {
      const rules = { ...ctx.reach?.rules }
      if (v === 'same') delete rules[t.id]
      else rules[t.id] = v
      void ctx.saveReach({ rules }, v === 'same' ? `${t.label} follows your Permissions` : v === 'ask' ? `${t.label} always asks first` : `${t.label} may only read`)
    }} /></div>
    <div className="cn-ln"><span>Model that uses it</span><Dropdown label="Model that uses it" align="right" value={pref ? `${pref.engine}|${pref.model}` : ''} onChange={(v) => {
      const [engine, model] = v.split('|') as [EngineId, string]
      void safe(api.call('setConnectorPreference', ctx.projectId, t.id, engine ? { engine, model } : null)).then(() => ctx.reload())
    }} options={[{ value: '', label: 'Automatic' }, ...ENGINES.flatMap((e) => models.filter((m) => m.engine === e).map((m) => ({ value: `${e}|${m.id}`, label: `${m.label}${m.tier === 'light' ? ', light' : ''}`, group: NAME[e] }))),
      ...(pref && !models.some((m) => m.id === pref.model) ? [{ value: `${pref.engine}|${pref.model}`, label: `${pref.model} (not available)`, group: 'Saved' }] : [])]} /></div>
    {projects.length > 0 && <div className="cn-ln"><span>Projects<small>{outOf.length ? `Off in ${outOf.map((p) => p.name).join(', ')}` : 'On in all of them'}</small></span><div className="cn-checks">{projects.map((p) => { const on = !metas[p.id]?.includes(t.id); return <button key={p.id} type="button" role="checkbox" aria-checked={on} disabled={!metas[p.id]} onClick={() => {
      const next = on ? [...metas[p.id]!, t.id] : metas[p.id]!.filter((x) => x !== t.id)
      void safe(api.call('setProjectMeta', p.id, { disabledConnectors: next })).then((m) => m && setMetas((s) => ({ ...s, [p.id]: next })))
    }}>{p.name}</button> })}</div></div>}
    {row?.api ? <ApiMore key={JSON.stringify(row.api)} info={row.api} on={isOn(t)} reload={ctx.again} /> : ask ? <div className="cn-acts"><span className="cn-sure">Remove {t.label} from {ask.map((e) => NAME[e]).join(' and ')}? You’ll sign in again if you add it back.</span>
      <button type="button" className="btn dn" autoFocus disabled={busy} onClick={async () => { setBusy(true); for (const e of ask) await safe(api.call('removeConnectorServer', ctx.projectId, t.id, e)); await ctx.reload(); toast(`${t.label} is removed`) }}>{busy ? 'Removing…' : 'Remove'}</button><button type="button" className="btn" disabled={busy} onClick={() => setAsk(null)}>Keep</button></div>
      : <div className="cn-acts"><button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); await ctx.reload(); setBusy(false); toast(`Checked ${t.label}`) }}>{busy ? 'Checking…' : 'Check it works'}</button>
        <button type="button" className="btn" onClick={() => ctx.start(t, ENGINES.filter((e) => live(t[e])))} disabled={!isOn(t)}>Sign in again</button>
        {own.map((e) => <button key={e} type="button" className="btn dn" onClick={() => setAsk([e])}>Remove{own.length > 1 ? ` from ${NAME[e]}` : ''}</button>)}
        {own.length > 1 && <button type="button" className="btn dn" onClick={() => setAsk(own)}>Remove from both</button>}</div>}
    {web.length > 0 && !row?.api && <p className="cn-note">{web.map((e) => e === 'claude' ? 'In Claude it belongs to your Claude account' : 'In Codex it belongs to your ChatGPT account').join('. ')}. Turn it off here, or remove it on the web.</p>}
  </div>
}

function SkillMore({ t, ctx }: { t: Thing; ctx: Ctx }) {
  const sessionId = useStore((s) => s.currentSessionId)
  const [text, setText] = useState<string | null>(null)
  const [copies, setCopies] = useState<Awaited<ReturnType<typeof api.call<'skillCopies'>>> | null>(null)
  useEffect(() => { if (t.copies) void safe(api.call('skillCopies', t.label)).then((c) => c && setCopies(c)) }, [t.copies, t.label])
  const file = t.path.claude ?? t.path.codex
  const typed = !!ctx.reach?.typed.includes(t.label)
  return <div className="cn-in">
    {t.copies && copies && <div className="cn-two">{ENGINES.map((e) => { const c = copies[e]; const other = copies[e === 'claude' ? 'codex' : 'claude']; return c && <div key={e}><p className="cn-note">{NAME[e]}’s copy, changed {new Date(c.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}</p>
      <pre tabIndex={0} aria-label={`${NAME[e]}’s copy`}>{c.text.split('\n').map((l, i) => <span key={i} className={other && l.trim() && !other.text.includes(l) ? 'diff' : ''}>{l}{'\n'}</span>)}</pre>
      <button type="button" className="btn" title="The other copy goes to the Bin" onClick={() => void safe(api.call('keepSkill', t.label, e).then(() => true)).then((ok) => ok && toast(`Both now use ${NAME[e]}’s copy. The other is in the Bin.`))}>Use this one in both</button></div> })}</div>}
    {t.kind === 'plugin' && t.parts.length > 0 && <div className="cn-ln"><span>What’s inside<small>{t.parts.map((p) => p.split(':').pop()).join(', ')}</small></span></div>}
    {t.kind === 'command' && t.invoke && <div className="cn-ln"><span>Type this to run it</span><code>{t.invoke}</code></div>}
    {t.kind === 'skill' && t.claude !== 'no' && !t.builtin && <div className="cn-ln"><span>When it runs<small>{typed ? `In Claude, only when you type /${t.label}.${t.codex === 'on' ? ' Codex still uses it by itself.' : ''}` : 'Whenever it fits what you ask.'}</small></span>
      <Pick label="When it runs" value={typed ? 'ask' : 'self'} options={[['self', 'By itself'], ['ask', 'Only when I ask']]} set={(v) => { const now = ctx.reach?.typed ?? []; void ctx.saveReach({ typed: v === 'ask' ? [...now, t.label] : now.filter((x) => x !== t.label) }, v === 'ask' ? `Claude waits until you type /${t.label}` : `${t.label} runs when it fits`) }} /></div>}
    {text !== null && <pre tabIndex={0} aria-label={`Text of ${t.label}`}>{text}</pre>}
    <div className="cn-acts">
      {file && t.kind !== 'plugin' && <button type="button" className="btn" aria-pressed={text !== null} onClick={() => text !== null ? setText(null) : void safe(api.call('skillFile', sessionId, t.label)).then((x) => x ? setText(x) : toast('Its text isn’t readable here.'))}>{text !== null ? 'Hide the text' : 'Read it'}</button>}
      {t.invoke && sessionId && <button type="button" className="btn" onClick={() => set({ fill: { sessionId, text: `${t.invoke} ` }, settingsOpen: false, page: 'chat' })}>Use it now</button>}
      {file && !t.builtin && <button type="button" className="btn" onClick={() => void safe(api.call('revealPath', file))}>Show in Finder</button>}
      {t.kind === 'plugin' && <span className="cn-note">Remove a plugin where you installed it.</span>}
    </div>
  </div>
}

/** Say what it should do. Thunder writes it, and it is saved only after it has been on screen. */
function Make({ creating, close, made }: { creating: boolean; close: () => void; made: (kind: 'skill' | 'command', name: string) => void }) {
  const [kind, setKind] = useState<'skill' | 'command' | 'record'>('skill')
  const [about, setAbout] = useState('')
  const [draft, setDraft] = useState<{ name: string; description: string; body: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const run = async <T,>(job: () => Promise<T>, then: (r: T) => void) => {
    setBusy(true)
    setError('')
    try { const r = await job(); if (live.current) then(r) } catch (e) { if (live.current) setError((e as Error).message) }
    if (live.current) setBusy(false)
  }
  const change = (d: Partial<NonNullable<typeof draft>>) => { setDraft((x) => x && { ...x, ...d }); setError('') }
  const byHand = () => { close(); set({ creator: kind }) }
  return <form className="cn-card rise" aria-label="Make your own" onSubmit={(e) => {
    e.preventDefault()
    if (kind === 'record') return byHand()
    if (!draft) return about.trim() ? void run(() => api.call('writeSkill', about, kind), setDraft) : setError('Say what it should do.')
    void run(async () => { await api.call(kind === 'skill' ? 'makeSkill' : 'makeCommand', draft) }, () => { toast(`${draft.name} is ready`); made(kind, draft.name) })
  }}>
    <strong>{draft ? 'Read it before you save it' : 'Make your own'}</strong>
    {draft ? <div className="cn-draft">
      <label>Name<input className="inp" autoFocus spellCheck={false} maxLength={63} disabled={busy} value={draft.name} onChange={(e) => change({ name: e.target.value })} /></label>
      <label>When to use it<input className="inp" maxLength={500} disabled={busy} value={draft.description} onChange={(e) => change({ description: e.target.value })} /></label>
      <label>Instructions<textarea className="inp tall" disabled={busy} value={draft.body} onChange={(e) => change({ body: e.target.value })} /></label>
    </div> : <>
      <Pick label="What to make" value={kind} set={(k) => { if (!busy) { setKind(k); setError('') } }} options={[['skill', 'Skill'], ['command', 'Command'], ['record', 'Record a chat']]} />
      {kind === 'record' ? <p className="cn-note">Do the job once in a chat. Thunder turns your messages and the names of the tools used into a skill, and you read it before it is saved.</p>
        : <div className="cn-draft"><label>What should it do?<textarea className="inp" autoFocus rows={3} maxLength={4000} disabled={busy} placeholder="Turn my week into three lines for the team" value={about} onChange={(e) => { setAbout(e.target.value); setError('') }} /></label></div>}
    </>}
    {error && <p className="cn-note warn" role="alert">{error}</p>}
    <div className="cn-acts">
      <button className="btn pr" disabled={busy || creating} title={draft || kind === 'record' ? undefined : 'Uses a light model on your plan'}>{kind === 'record' ? 'Start recording' : draft ? busy ? 'Saving…' : 'Save' : busy ? 'Writing…' : 'Write it'}</button>
      {draft ? <button type="button" className="btn" disabled={busy} onClick={() => { setDraft(null); setError('') }}>Back</button>
        : kind !== 'record' && <button type="button" className="btn" disabled={busy || creating} onClick={byHand}>Write it myself</button>}
      <button type="button" className="btn" onClick={close}>Cancel</button>
    </div>
  </form>
}

function AddServer({ form, change, check, add }: { form: ServerForm; change: (f: ServerForm | null) => void; check: (f: ServerForm) => Promise<void>; add: (f: ServerForm) => Promise<void> }) {
  const command = !!form.text.trim() && !/^https?:/i.test(form.text.trim())
  return <form className="cn-card rise" aria-label="Add MCP server" onSubmit={(e) => { e.preventDefault(); void (form.ok ? add(form) : check(form)) }}>
    <strong>Add MCP server</strong>
    <div className="cn-fields"><label>Address or command<input className="inp" autoFocus spellCheck={false} placeholder="https://… or npx …" value={form.text} disabled={form.busy} onChange={(e) => change({ ...form, text: e.target.value, name: form.named ? form.name : isAddress(e.target.value.trim()) ? nameFor(e.target.value.trim()) : '', ok: null, error: '' })} /></label>
      <label className="short">Name<input className="inp" spellCheck={false} value={form.name} disabled={form.busy} onChange={(e) => change({ ...form, name: e.target.value, named: true, error: '' })} /></label></div>
    <div className="cn-ln"><span>Add it to</span><Pick label="Add it to" value={form.to} set={(to) => change({ ...form, to })} options={[['both', 'Both'], ['claude', 'Claude'], ['codex', 'Codex']]} /></div>
    {form.error ? <p className="cn-note warn" role="alert">{form.error}</p>
      : form.ok ? <p className="cn-note" role="status">{form.ok.signIn ? 'It answers, and you’ll sign in when you add it.' : `It answers. ${form.ok.tools.length} tool${form.ok.tools.length === 1 ? '' : 's'}.`}</p>
      : command && <p className="cn-note">Checking starts this program on your Mac. Go on only if you trust who made it.</p>}
    <div className="cn-acts"><button className="btn pr" disabled={form.busy || !form.text.trim()}>{form.busy ? form.ok ? 'Adding…' : 'Checking…' : form.ok ? 'Add it' : 'Check it first'}</button><button type="button" className="btn" onClick={() => { if (form.busy) void api.call('stopConnecting'); change(null) }}>Cancel</button></div>
  </form>
}

function Checkup({ all, waste, use, ctx, off, on }: { all: Thing[]; waste: Thing[]; use: UseReport | null; ctx: Ctx; off: (l: Thing[]) => void; on: (t: Thing) => void }) {
  const heavy = all.filter((t) => t.kind === 'app' && t.answer > 1500 && t.uses && isOn(t) && !ctx.inventory?.rows.find((r) => r.id === t.id)?.preference)
  const busy = all.filter((t) => weight(t) > 0 && !waste.includes(t) && !t.builtin)
  const gone = all.filter(isOff)
  const date = use && new Date(use.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
  const row = (t: Thing, says: string, side: React.ReactNode) => <article key={t.key} className="cn-it" aria-label={t.label}><div className="cn-row"><Mark thing={t} /><span className="cn-t"><b>{t.label}</b><small>{says}</small></span>{side}</div></article>
  const amount = (t: Thing) => <span className="cn-amt">{num(weight(t))} word{weight(t) === 1 ? '' : 's'}</span>
  const flip = (t: Thing, now: boolean) => <button type="button" className="cn-sw" role="switch" aria-checked={now} aria-label={t.label} disabled={now ? !t.can.some((e) => live(t[e])) : false} onClick={() => now ? off([t]) : on(t)} />
  return <>
    {waste.length ? <><Head title={use?.full ? 'Not used in 30 days' : `Not used since ${date}`}><button type="button" className="btn pr" onClick={() => off(waste)}>Turn off {waste.length === 1 ? 'it' : `all ${waste.length}`}</button></Head>
      {[...waste].sort((a, b) => weight(b) - weight(a)).map((t) => row(t, `In ${placeName(zone(t))}`, <>{amount(t)}{flip(t, true)}</>))}</>
      : <p className="cn-empty">Nothing is wasted. Everything that is on gets used.</p>}
    {heavy.length > 0 && <><Head title="Long answers" note="A light model can read these for less" />{heavy.sort((a, b) => b.answer - a.answer).map((t) => row(t, `About ${num(t.answer)} words each time, ${t.uses} time${t.uses === 1 ? '' : 's'} this month`, <button type="button" className="btn" onClick={() => ctx.light(t)}>Use a light model</button>))}</>}
    {gone.length > 0 && <><Head title="Off" note="Mention an app in a chat and it offers to come back" />{gone.map((t) => row(t, 'Kept, not removed', flip(t, false)))}</>}
    {busy.length > 0 && <><Head title="In use" />{busy.map((t) => row(t, t.uses ? `Used ${num(t.uses)} time${t.uses === 1 ? '' : 's'} this month` : 'Can’t be switched off here', <>{amount(t)}{flip(t, true)}</>))}</>}
    <p className="cn-note">Counts what happened in Thunder{use && !use.full ? ` since ${date}` : ''}. Words are estimates from names and descriptions.</p>
  </>
}

/* The picture: two pools of light, and everything floating where it works. */
function Stage({ things, all, cost, skills, glow, move, show }: { things: Thing[]; all: Thing[]; cost: boolean; skills: boolean; glow: string | null; move: (t: Thing, to: Place) => void; show: (t: Thing) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(760)
  const [drag, setDrag] = useState<{ key: string; dx: number; dy: number; at: number } | null>(null)
  const grab = useRef<{ key: string; x: number; y: number; px: number; moved: boolean } | null>(null)
  useLayoutEffect(() => {
    const el = box.current!
    setW(el.clientWidth)
    const o = new ResizeObserver(() => setW(el.clientWidth))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  const H = 210
  const small = w < 520
  const spots = useMemo(() => {
    const out: { t: Thing; x: number; y: number; s: number }[] = []
    const more: { x: number; n: number }[] = []
    for (const [place, cx, wide] of [['claude', 0.17, 0.29], ['both', 0.5, 0.3], ['codex', 0.83, 0.29]] as const) {
      let g = things.filter((t) => zone(t) === place)
      const most = skills ? 5 : 12
      if (g.length > most) { more.push({ x: w * cx, n: g.length - most + 1 }); g = [...g].sort((a, b) => needs(b).length + Number(b.copies) - needs(a).length - Number(a.copies) || b.uses - a.uses).slice(0, most - 1) }
      if (skills) { g.forEach((t, i) => out.push({ t, x: w * cx, y: 42 + i * 32, s: 1 })); continue }
      const cols = small ? (g.length > 6 ? 3 : 2) : g.length > 6 ? 4 : 3
      const rows = Math.ceil(g.length / cols)
      const cw = Math.min(small ? 40 : 76, w * wide / cols)
      const rh = Math.min(small ? 40 : 70, (H - 48) / Math.max(1, rows))
      const s = Math.min(1, rh / (small ? 38 : 62), cw / (small ? 38 : 66))
      const top = 42 + Math.max(0, (H - 50 - rows * rh) / 2)
      g.forEach((t, i) => { const r = Math.floor(i / cols); const n = r === rows - 1 ? g.length - r * cols : cols; out.push({ t, x: w * cx + (i % cols - (n - 1) / 2) * cw, y: top + r * rh, s }) })
    }
    return { out, more }
  }, [things, w, skills, small])
  const hot = drag && drag.at
  return <div className={`cn-stage${cost ? ' cost' : ''}`} ref={box} role="group" aria-label="Where everything works">
    <div className={`cn-pool a${hot && hot < 0.66 ? ' hot' : ''}`} /><div className={`cn-pool b${hot && hot > 0.34 ? ' hot' : ''}`} />
    {([['claude', 17], ['both', 50], ['codex', 83]] as const).map(([p, x]) => <span key={p} className="cn-zone" style={{ left: `${x}%` }}>{p !== 'both' && <ProviderLogo engine={p} size={20} />}{p === 'both' ? 'Both' : !small && NAME[p]}</span>)}
    {spots.out.map(({ t, x, y, s }) => {
      const d = drag?.key === t.key ? drag : null
      return <button key={t.key} type="button" tabIndex={-1} aria-hidden="true" className={`cn-tile${skills ? ' sk' : ''}${d ? ' held' : ''}${needs(t).length || t.copies ? ' warn' : ''}${glow === t.key ? ' ping' : ''}`} style={{ transform: `translate(${x + (d?.dx ?? 0)}px,${y + (d?.dy ?? 0)}px) scale(${d ? 1.06 : s})` }}
        onPointerDown={(e) => { grab.current = { key: t.key, x: e.clientX, y: e.clientY, px: x, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => { const g = grab.current; if (g?.key !== t.key) return; const dx = e.clientX - g.x; const dy = e.clientY - g.y; if (!g.moved && Math.hypot(dx, dy) < 6) return; g.moved = true; setDrag({ key: t.key, dx, dy, at: Math.min(0.99, Math.max(0.01, (g.px + dx) / w)) }) }}
        onPointerUp={() => { const g = grab.current; const at = drag?.at; grab.current = null; setDrag(null); if (!g?.moved || at === undefined) return show(t); const to: Place = at < 0.34 ? 'claude' : at > 0.66 ? 'codex' : 'both'; if (to !== zone(t)) move(t, to) }}
        onPointerCancel={() => { grab.current = null; setDrag(null) }}>
        {!skills && <Mark thing={t} />}<span>{t.label.replace('Google ', '')}</span></button>
    })}
    {spots.more.map((m) => <span key={m.x} className="cn-over" style={{ left: m.x }}>and {m.n} more</span>)}
    <div className="cn-cost" aria-hidden={!cost}>{ENGINES.map((e) => <Lane key={e} engine={e} all={all} width={w - 40} on={cost} />)}</div>
  </div>
}

function Lane({ engine, all, width, on }: { engine: EngineId; all: Thing[]; width: number; on: boolean }) {
  const shown = all.filter((t) => room(t, engine) > 0).sort((a, b) => Number(!!a.uses || a.builtin) - Number(!!b.uses || b.builtin) || room(b, engine) - room(a, engine))
  const sum = shown.reduce((a, t) => a + room(t, engine), 0)
  const most = Math.max(1, ...ENGINES.map((e) => all.reduce((a, t) => a + (t[e] === 'off' || t[e] === 'on' ? t.words[e] : 0), 0)))
  return <div className="cn-lane"><p><ProviderLogo engine={engine} size={20} />{NAME[engine]}<small>about {num(sum)} words before you type</small></p>
    <div className="cn-bar" data-e={engine}>{shown.map((t) => <i key={t.key} className={t.uses || t.builtin ? '' : 'un'} title={`${t.label}, ${num(room(t, engine))} words`} style={{ width: on ? Math.max(1, room(t, engine) / most * (width - shown.length)) : 0 }} />)}</div></div>
}

/** In the chat, when a message asks for an app that is off. */
export function AppOffCard({ noteId, label, project, session }: { noteId: string; label: string; project: boolean; session: Session }) {
  const [busy, setBusy] = useState(false)
  const answer = (on: boolean) => { setBusy(true); void safe(api.call('answerApp', session.id, noteId, on)).finally(() => setTimeout(() => setBusy(false), 3000)) }
  return <section className="cn-offer rise" aria-label={`${label} is off`}><ConnectorIcon name={label.toLowerCase().replace(/\s+/g, '-')} size={30} /><span><b>{label} is off</b><small>{project ? 'In this project' : 'You turned it off in Connectors'}</small></span>
    <button type="button" className="btn gh" disabled={busy} onClick={() => answer(false)}>Go on without it</button><button type="button" className="btn pr" disabled={busy} onClick={() => answer(true)}>Turn it on</button></section>
}

/** Once a month: what sat unused. */
export function CheckupNote() {
  const ready = useStore((s) => s.ready)
  const busy = useStore((s) => s.settingsOpen)
  const [names, setNames] = useState<string[] | null>(null)
  useEffect(() => {
    if (!ready) return
    // Well after start, so it never slows the first message.
    const t = setTimeout(() => void api.call('checkupDue').then((d) => d && setNames(d.names)).catch(() => undefined), 180_000)
    return () => clearTimeout(t)
  }, [ready])
  if (!names || busy) return null
  const done = () => { setNames(null); void api.call('checkupSeen') }
  return <section className="cn-month rise" aria-label="Monthly checkup"><b>{names.length === 1 ? `${names[0]} sat unused for 30 days` : `${names.length} apps and skills sat unused for 30 days`}</b><small>Every new chat still reads about them.</small>
    <div><button type="button" className="btn gh" onClick={done}>Not now</button><button type="button" className="btn pr" onClick={() => { done(); sessionStorage.setItem('connectors-view', 'check'); set({ settingsOpen: true, settingsTab: 'connectors' }) }}>Look</button></div></section>
}

export function ConnectorsPage() {
  return <div className="plugins-page"><div className="welcome-titlebar drag" /><div className="plugins-scroll scroll"><div className="plugins-content">
    <header className="surface-heading"><span className="surface-icon"><I n="plug" s={22} /></span><h1>Connectors</h1></header><ConnectorsBody /></div></div></div>
}
