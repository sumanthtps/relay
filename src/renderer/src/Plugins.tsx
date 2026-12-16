import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { I, ConnectorIcon } from './icons'
import { api, safe, set, toast, useStore } from './store'

const PROVIDERS = [{ id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex' }] as const
type ConnectorRows = Awaited<ReturnType<typeof api.call<'connectorStatus'>>>
type ConnectorState = ConnectorRows[number]['claude']['state']
const STATUS: Record<ConnectorState, string> = {
  connected: 'Connected',
  needs_auth: 'Sign-in needed',
  failed: 'Check failed',
  missing: 'Not connected'
}

export function PluginsPage() {
  return (
    <div className="plugins-page">
      <div className="welcome-titlebar drag" />
      <div className="plugins-scroll scroll">
        <div className="plugins-content">
          <header className="surface-heading">
            <span className="surface-icon"><I n="plug" s={22} /></span>
            <h1>Plugins</h1>
            <p>Connect your tools and manage skills, commands, and plugins from Claude Code and Codex.</p>
          </header>
          <PluginsBody />
        </div>
      </div>
    </div>
  )
}

export function PluginsBody() {
  const creating = useStore((s) => !!s.creator)
  const library = useRef<HTMLHeadingElement>(null)
  return (
    <div className="plugins-workspace">
      <div className="plugin-actions">
        <button type="button" className="btn pr" disabled={creating} onClick={() => set({ creator: 'skill' })}><I n="plus" />New skill</button>
        <button type="button" className="btn" disabled={creating} onClick={() => set({ creator: 'command' })}><I n="terminal" />New command</button>
        <button type="button" className="btn" disabled={creating} onClick={() => set({ creator: 'record' })}><span className="dot" style={{ background: 'var(--bd)' }} />Record skill</button>
        <button type="button" className="btn gh jump-to-plugins" onClick={() => {
          library.current?.focus({ preventScroll: true })
          library.current?.scrollIntoView({ block: 'start' })
        }}>Installed library<I n="down" s={14} /></button>
      </div>
      <Connectors />
      <ExtensionList headingRef={library} />
    </div>
  )
}

function Connectors() {
  const projectId = useStore((s) => s.currentProjectId)
  const engines = useStore((s) => s.engines)
  const [rows, setRows] = useState<ConnectorRows | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [waitingForAccount, setWaitingForAccount] = useState(false)
  const [checking, setChecking] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [custom, setCustom] = useState({ name: '', url: '' })
  const [mcp, showMcp] = useState(false)
  const [dest, setDest] = useState({ claude: true, codex: true })
  const [result, setResult] = useState('')
  const formId = useId()
  const request = useRef(0)
  const targets = {
    claude: engines.some((e) => e.engine === 'claude' && e.cliPath),
    codex: engines.some((e) => e.engine === 'codex' && e.cliPath)
  }
  const selected = { claude: targets.claude && dest.claude, codex: targets.codex && dest.codex }

  const load = useCallback(async (refresh = false) => {
    const id = ++request.current
    setChecking(true)
    setLoadFailed(false)
    try {
      const result = await api.call('connectorStatus', projectId, refresh)
      if (id === request.current) setRows(result)
    } catch {
      if (id === request.current) setLoadFailed(true)
    } finally {
      if (id === request.current) setChecking(false)
    }
  }, [projectId])

  useEffect(() => {
    setRows(null)
    void load()
    return () => { request.current += 1 }
  }, [load])

  useEffect(() => {
    if (!waitingForAccount) return
    const onFocus = () => { setWaitingForAccount(false); void load(true) }
    window.addEventListener('focus', onFocus, { once: true })
    return () => window.removeEventListener('focus', onFocus)
  }, [waitingForAccount, load])

  const addServer = async () => {
    setBusy('custom')
    setResult('')
    const response = await safe(api.call('addCustomConnector', custom.name.trim(), custom.url.trim(), selected))
    setBusy(null)
    if (!response) return
    setResult(PROVIDERS.filter(({ id }) => response[id]).map(({ id, name }) => `${name} · ${response[id]}`).join(' · '))
    if (!Object.values(response).some((r) => r?.startsWith('failed'))) setCustom({ name: '', url: '' })
    void load(true)
  }

  const act = async (id: string) => {
    setBusy(id)
    const response = await safe(api.call('connectAction', id))
    setBusy(null)
    if (response === 'account') {
      setWaitingForAccount(true)
      toast('Connect it in your Claude account, then come back')
      return
    }
    void load()
  }

  const search = query.trim().toLowerCase()
  const shown = rows?.filter((r) => r.label.toLowerCase().includes(search))
  return (
    <section className="plugin-section">
      <div className="plugin-section-heading">
        <div>
          <h2>Connectors</h2>
          <p>Give Claude Code and Codex access to the apps you use.</p>
        </div>
        <button type="button" className="btn" aria-expanded={mcp} aria-controls={formId} onClick={() => showMcp(!mcp)}><I n="plug" />Add MCP server</button>
      </div>
      <div id={formId} hidden={!mcp}>
        <form className="card mcp-form" onSubmit={(event) => { event.preventDefault(); void addServer() }}>
          <div className="mcp-fields">
            <label>Server name<input className="inp" placeholder="Name" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} /></label>
            <label>MCP URL<input className="inp" placeholder="https://…" value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} /></label>
          </div>
          <div className="mcp-actions">
            <fieldset>
              <legend>Install for</legend>
              {PROVIDERS.map(({ id, name }) => <label key={id}><input type="checkbox" checked={selected[id]} disabled={!targets[id]} onChange={(e) => setDest({ ...dest, [id]: e.target.checked })} />{name}</label>)}
            </fieldset>
            <button type="submit" className="btn pr" disabled={!!busy || !custom.name.trim() || !custom.url.trim().startsWith('https://') || !(selected.claude || selected.codex)}>{busy === 'custom' ? 'Adding…' : 'Add'}</button>
          </div>
          {!targets.claude && !targets.codex && <p>Install Claude Code or Codex to add a server.</p>}
          {result && <p role="status">{result}</p>}
        </form>
      </div>
      <div className="plugin-list-tools">
        <label className="surface-search"><I n="search" s={16} /><input type="search" placeholder="Find a connector" aria-label="Find a connector" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <button type="button" className="btn gh" title="Check connectors again" disabled={checking} onClick={() => void load(true)}><I n="refresh" s={15} />{checking ? 'Checking…' : 'Refresh'}</button>
      </div>
      {loadFailed && <p className="plugin-feedback" role="status">Couldn’t check connectors. Use Refresh to try again.</p>}
      <div className="conn-list" aria-busy={checking}>
        {checking && !rows && <div className="conn-empty">Checking Claude Code and Codex…</div>}
        {shown?.length === 0 && <div className="conn-empty">{search ? 'No connectors match your search.' : 'No connectors available.'}</div>}
        {shown?.map((r) => (
          <div key={r.id} className="conn-row plugin-connector" title={r.tip}>
            <ConnectorIcon name={r.id} size={32} />
            <div className="plugin-connector-info">
              <strong>{r.label}</strong>
              <div className="plugin-provider-status">
                {PROVIDERS.map(({ id, name }) => (
                  <span key={id}><span className={`dot status-${r[id].state}`} />{name} · {STATUS[r[id].state]}</span>
                ))}
              </div>
            </div>
            <div className="plugin-connector-actions">
              {r.action === 'codex_login' && <button type="button" className="btn" disabled={!!busy} onClick={() => void act(r.id)}>{busy === r.id ? 'Signing in…' : 'Add to Codex'}</button>}
              {(r.action === 'account' || r.action === 'add') && <button type="button" className="btn" disabled={!!busy} onClick={() => void act(r.id)}>{busy === r.id ? 'Connecting…' : r.claude.state === 'needs_auth' ? 'Reconnect' : 'Connect'}</button>}
              {r.removable && <button type="button" className="ib" aria-label={`Remove ${r.label}`} title="Remove from Claude Code and Codex" disabled={!!busy} onClick={async () => {
                if (!confirm(`Remove ${r.label} from Claude Code and Codex?`)) return
                setBusy(r.id)
                try { await safe(api.call('disconnectConnector', r.id)); await load() } finally { setBusy(null) }
              }}><I n="trash" s={14} /></button>}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function ExtensionList({ headingRef }: { headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof api.call<'extensions'>>> | null>(null)
  const [q, setQ] = useState('')
  const [eng, setEng] = useState<'all' | 'claude' | 'codex'>('all')
  const [checking, setChecking] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const request = useRef(0)
  const extVersion = useStore((s) => s.extVersion)
  const sid = useStore((s) => s.currentSessionId)
  const load = useCallback(async (refresh = false) => {
    const id = ++request.current
    setChecking(true)
    setLoadFailed(false)
    try {
      const items = await api.call('extensions', sid, refresh)
      if (id === request.current) setList(items)
    } catch {
      if (id === request.current) setLoadFailed(true)
    } finally {
      if (id === request.current) setChecking(false)
    }
  }, [sid])
  useEffect(() => {
    void load()
    return () => { request.current += 1 }
  }, [load, extVersion])
  const query = q.trim().toLowerCase()
  const shown = (list ?? []).filter((e) => (eng === 'all' || e.engine === eng) && `${e.name} ${e.invoke} ${e.description}`.toLowerCase().includes(query))
  const groups: [string, typeof shown][] = [
    ['Skills', shown.filter((e) => e.kind === 'skill')],
    ['Commands and prompts', shown.filter((e) => e.kind === 'command' || e.kind === 'prompt')],
    ['Plugins', shown.filter((e) => e.kind === 'plugin')],
    ['Subagents', shown.filter((e) => e.kind === 'agent')]
  ]
  return (
    <section className="plugin-section">
      <div className="plugin-section-heading">
        <div>
          <h2 ref={headingRef} tabIndex={-1}>Installed library</h2>
          <p>Type / or $ in chat to use an installed skill or command.</p>
        </div>
        <button type="button" className="btn gh" aria-label="Check skills again" disabled={checking} onClick={() => void load(true)}><I n="refresh" s={15} />{checking ? 'Checking…' : 'Refresh'}</button>
      </div>
      <div className="plugin-list-tools">
        <label className="surface-search"><I n="search" s={16} /><input type="search" placeholder="Filter installed items" aria-label="Filter installed items" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select className="inp plugin-provider-select" aria-label="Filter by provider" value={eng} onChange={(e) => setEng(e.target.value as typeof eng)}>
          <option value="all">All providers</option>
          {PROVIDERS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>
      {loadFailed && <p className="plugin-feedback" role="status">Couldn’t read installed items. Use Refresh to try again.</p>}
      {checking && !list && <div className="conn-empty">Reading Claude Code and Codex…</div>}
      {list && !shown.length && <div className="conn-empty">{query || eng !== 'all' ? 'No installed items match your filters.' : 'No skills, commands, or plugins installed yet.'}</div>}
      {groups.filter(([, items]) => items.length).map(([title, items]) => (
        <div key={title} className="plugin-library-group">
          <h3>{title} <span>{items.length}</span></h3>
          <div className="conn-list">
            {items.slice(0, 200).map((e) => (
              <div key={`${e.engine}:${e.kind}:${e.name}`} className="conn-row plugin-library-item" title={e.description || e.name}>
                <div className="plugin-item-info">
                  <strong className="mono">{e.invoke.trim() || e.name}</strong>
                  <p>{e.description}</p>
                </div>
                <span className="plugin-provider-name">{e.engine === 'claude' ? 'Claude Code' : 'Codex'}</span>
                {e.invoke && <button type="button" className="ib" title="Copy command" aria-label={`Copy ${e.invoke.trim()}`} onClick={() => { void api.call('copyText', e.invoke.trim()); toast('Command copied') }}><I n="copy" /></button>}
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
