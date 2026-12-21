import { useCallback, useEffect, useRef, useState } from 'react'
import { I, ConnectorIcon, ProviderLogo } from './icons'
import { Modal } from './Modal'
import type { ConnectorInventory, ConnectorPreference, ConnectorRow } from '../../core/connstatus'
import { api, safe, set, toast, useStore } from './store'

const PROVIDERS = [{ id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex' }] as const
type ConnectorState = ConnectorRow['claude']['state']
const STATUS: Record<ConnectorState, string> = {
  connected: 'Connected',
  needs_auth: 'Sign-in needed',
  failed: 'Check failed',
  disabled: 'Disabled in provider',
  unverified: 'Configured · Unverified',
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
            <p>View imported connectors and manage skills, commands, and plugins.</p>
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

function ConnectorProviders({ row }: { row: ConnectorRow }) {
  return <div className="plugin-provider-status">
    {PROVIDERS.map(({ id, name }) => {
      const label = `${name} · ${STATUS[row[id].state]}`
      return <span role="img" className="plugin-provider-chip" key={id} aria-label={label} title={label}>
        <ProviderLogo engine={id} size={18} />
        <span className={`dot${row[id].state === 'connected' ? ' status-connected' : ''}`} />
      </span>
    })}
  </div>
}

function ConnectorSettings({ row, projectId, close, saved }: {
  row: ConnectorRow; projectId: string | null; close: () => void; saved: (preference: ConnectorPreference | null) => void
}) {
  const catalog = useStore((s) => s.catalog)
  const [engine, setEngine] = useState<ConnectorPreference['engine'] | ''>(row.preference?.engine ?? '')
  const [model, setModel] = useState(row.preference?.model ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const both = row.claude.state === 'connected' && row.codex.state === 'connected'
  const models = catalog.filter((m) => m.engine === engine)
  const title = `${row.label} connector settings`
  return <Modal label={title} close={() => { if (!busy) close() }}>
    <form className="card connector-settings" onSubmit={async (event) => {
      event.preventDefault()
      if (busy || (engine && (!both || !models.some((m) => m.id === model)))) return
      setBusy(true)
      setError('')
      try {
        const preference = await api.call('setConnectorPreference', projectId, row.id, engine ? { engine, model } : null)
        saved(preference)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save the connector settings.')
      } finally {
        setBusy(false)
      }
    }}>
      <header>
        <ConnectorIcon name={row.id} size={40} />
        <div>
          <h2>{row.label}</h2>
          <p>{both ? 'Choose how Thunder runs tasks for this connector.' : 'Provider selection is available when both apps are connected.'}</p>
        </div>
        <button type="button" className="ib" disabled={busy} aria-label="Close connector settings" onClick={close}><I n="x" /></button>
      </header>
      <div className="connector-settings-body">
        <fieldset disabled={busy}>
          <legend>Provider</legend>
          <div className="connector-choices">
            <label className="connector-choice">
              <input type="radio" name="connector-provider" value="" aria-label="Automatic" checked={engine === ''} onChange={() => { setEngine(''); setModel('') }} />
              <I n="sliders" s={20} />
              <strong>Automatic</strong>
            </label>
            {PROVIDERS.map(({ id, name }) => <label className="connector-choice" key={id} title={STATUS[row[id].state]}>
              <input type="radio" name="connector-provider" value={id} aria-label={name} checked={engine === id} disabled={!both} onChange={() => {
                setEngine(id)
                setModel(id === row.preference?.engine ? row.preference.model : catalog.find((m) => m.engine === id && m.isDefault)?.id ?? '')
              }} />
              <ProviderLogo engine={id} size={23} />
              <strong>{name}</strong>
              <span className={`dot connector-choice-state${row[id].state === 'connected' ? ' status-connected' : ''}`} title={STATUS[row[id].state]} aria-label={STATUS[row[id].state]} role="img" />
            </label>)}
          </div>
        </fieldset>
        {engine && <label className="connector-model">Model
          <select className="inp" aria-label="Model" value={model} disabled={busy || !both} onChange={(event) => setModel(event.target.value)}>
            <option value="">Choose a model</option>
            {model && !models.some((m) => m.id === model) && <option value={model} disabled>{model} (unavailable)</option>}
            {models.map((m) => <option value={m.id} key={m.id}>{m.label}</option>)}
          </select>
        </label>}
        {error && <p className="connector-settings-error" role="alert">{error}</p>}
      </div>
      <footer>
        <button type="button" className="btn gh" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="btn pr" disabled={busy || (!!engine && (!both || !models.some((m) => m.id === model)))}>{busy ? 'Saving…' : 'Save settings'}</button>
      </footer>
    </form>
  </Modal>
}

function Connectors() {
  const projectId = useStore((s) => s.currentProjectId)
  const catalog = useStore((s) => s.catalog)
  const [inventory, setInventory] = useState<ConnectorInventory | null>(null)
  const [checking, setChecking] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const request = useRef(0)

  const load = useCallback(async (refresh = false) => {
    const id = ++request.current
    setChecking(true)
    setLoadFailed(false)
    try {
      const result = await api.call('connectorInventory', projectId, refresh)
      if (id === request.current) setInventory(result)
    } catch {
      if (id === request.current) setLoadFailed(true)
    } finally {
      if (id === request.current) setChecking(false)
    }
  }, [projectId])

  useEffect(() => {
    setInventory(null)
    setEditing(null)
    void load()
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => { request.current += 1; window.removeEventListener('focus', onFocus) }
  }, [load])

  const search = query.trim().toLowerCase()
  const shown = inventory?.rows.filter((r) => [r.label, r.id, ...r.claude.aliases, ...r.codex.aliases].some((name) => name.toLowerCase().includes(search)))
  const row = inventory?.rows.find((r) => r.id === editing)
  return (
    <section className="plugin-section">
      <div className="plugin-section-heading">
        <div>
          <h2>Connectors</h2>
          <p>Manage connections in Claude Code or Codex, then refresh this list.</p>
        </div>
      </div>
      <div className="plugin-list-tools">
        <label className="surface-search"><I n="search" s={16} /><input type="search" placeholder="Find a connector" aria-label="Find a connector" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <button type="button" className="btn gh" aria-label="Refresh connectors" disabled={checking} onClick={() => void load(true)}><I n="refresh" s={15} />{checking ? 'Checking…' : 'Refresh'}</button>
      </div>
      {loadFailed && <p className="plugin-feedback" role="status">Couldn’t check connectors. Use Refresh to try again.</p>}
      {!!inventory?.failures.length && <p className="plugin-feedback" role="status">Some connections couldn’t be verified in {inventory.failures.join(' and ')}. Use Refresh to check again.</p>}
      <div className="conn-list" aria-busy={checking}>
        {checking && !inventory && <div className="conn-empty">Checking Claude Code and Codex…</div>}
        {shown?.length === 0 && <div className="conn-empty">{search ? 'No connectors match your search.' : 'No imported connectors found.'}</div>}
        {shown?.map((r) => {
          const both = r.claude.state === 'connected' && r.codex.state === 'connected'
          const selected = r.preference && catalog.find((m) => m.engine === r.preference?.engine && m.id === r.preference.model)
          return <article key={r.id} className="conn-row plugin-connector" aria-label={r.label}>
            <ConnectorIcon name={r.id} size={36} />
            <div className="plugin-connector-info">
              <strong>{r.label}</strong>
              <ConnectorProviders row={r} />
            </div>
            {(both || r.preference) && <button type="button" className="btn gh connector-route-action" aria-label={`${r.label} connector settings · ${selected?.label ?? (r.preference ? 'Model unavailable' : 'Automatic')}`} onClick={() => setEditing(r.id)}>
              <I n="sliders" s={15} />{selected?.label ?? (r.preference ? 'Model unavailable' : 'Automatic')}
            </button>}
          </article>
        })}
      </div>
      {row && <ConnectorSettings key={row.id} row={row} projectId={projectId} close={() => setEditing(null)} saved={(preference) => {
        setInventory((current) => current && { ...current, rows: current.rows.map((r) => r.id === row.id ? { ...r, preference: preference ?? undefined } : r) })
        setEditing(null)
        toast('Connector settings saved')
      }} />}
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
                <span className="plugin-provider-name"><ProviderLogo engine={e.engine} size={16} />{e.engine === 'claude' ? 'Claude Code' : 'Codex'}</span>
                {e.invoke && <button type="button" className="ib" title="Copy command" aria-label={`Copy ${e.invoke.trim()}`} onClick={() => { void api.call('copyText', e.invoke.trim()); toast('Command copied') }}><I n="copy" /></button>}
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
