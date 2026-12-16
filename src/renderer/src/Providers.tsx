import { useEffect, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { api, safe, set, toast, useStore } from './store'
import type { EngineId, EngineStatus } from '../../shared/types'

export function ProviderCard({ e, setup = false }: { e: EngineStatus | undefined; setup?: boolean }) {
  const login = useStore((s) => s.login)
  const [codexLogin, setCodexLogin] = useState<{ loginId: string; url: string; code: string | null } | null>(null)
  const [code, setCode] = useState('')
  const [install, setInstall] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (e?.signedIn) setCodexLogin(null)
  }, [e?.signedIn])
  if (!e) return null
  const name = e.engine === 'claude' ? 'Claude Code' : 'Codex'
  const color = e.engine === 'claude' ? 'var(--cl)' : 'var(--cx)'
  const myLogin = login && login.engine === e.engine ? login : null

  const signIn = async (device = false) => {
    setBusy(true)
    if (e.engine === 'claude') {
      set({ login: { engine: 'claude' } })
      await safe(api.call('claudeLogin'))
    } else {
      const r = await safe(api.call('codexLogin', device))
      if (r) setCodexLogin(r)
    }
    setBusy(false)
  }

  const state =
    e.state === 'missing'
      ? 'Not installed'
      : e.state === 'signed_out'
        ? 'Signed out'
        : e.state === 'exhausted'
          ? `At limit${e.resetsAt ? ` until ${new Date(e.resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`
          : e.state === 'near_limit'
            ? 'Near limit'
            : 'Ready'

  return (
    <div className="provider-card card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {e.engine === 'claude' ? <ConnectorIcon name="claude-docs" size={32} /> : <span className="surface-icon provider-icon"><I n="terminal" s={18} /></span>}
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div className="provider-name">{name}</div>
          <div style={{ fontSize: 12, color: 'var(--tx3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {e.signedIn ? [e.account, e.plan].filter(Boolean).join(' · ') : e.cliPath ? `${e.cliVersion ?? ''} · ${e.cliSource === 'claude-desktop' ? 'from the Claude app' : e.cliPath.replace(/^\/Users\/[^/]+/, '~')}` : 'Not found on this Mac'}
          </div>
        </div>
        <span style={{ fontSize: 12, color: e.state === 'available' ? 'var(--ok)' : e.state === 'near_limit' ? 'var(--wn)' : e.state === 'exhausted' ? 'var(--bd)' : 'var(--tx3)' }}>{state}</span>
      </div>
      {!setup && e.signedIn && e.windows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {e.windows.map((w) => (
            <div key={w.label} title={w.exact ? `Reported by ${name}` : 'Estimated from your runs'}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--tx3)' }}>
                <span>{w.label}{w.exact ? '' : ' ≈'}</span>
                <span>{Math.max(0, Math.round(100 - w.usedPercent))}% left{w.resetsAt ? ` · resets ${new Date(w.resetsAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}</span>
              </div>
              <div className="bar"><i style={{ width: `${Math.max(0, 100 - w.usedPercent)}%`, background: color }} /></div>
            </div>
          ))}
        </div>
      )}
      {!setup && e.signedIn && e.engine === 'claude' && e.windows.length === 0 && <div style={{ fontSize: 12, color: 'var(--tx3)' }}>Limits show after the first Claude Code reply, read from what Claude Code reports.</div>}
      {!setup && e.signedIn && e.credits && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--tx3)' }} title={e.credits.exact ? `Reported by ${name}` : 'Estimated'}>
          <span>{e.credits.label}</span>
          <span style={{ color: 'var(--tx2)' }}>{e.credits.detail}</span>
        </div>
      )}
      {e.error && <div style={{ fontSize: 12.5, color: 'var(--wn)' }}>{e.error}</div>}
      {!e.cliPath && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12.5, color: 'var(--tx2)' }}>Install the official {name} command-line tool, then check again.</div>
          {install && <code className="mono" style={{ background: 'var(--code)', padding: '6px 8px', borderRadius: 8, userSelect: 'all', overflowWrap: 'anywhere' }}>{install}</code>}
          <div className="provider-actions">
            <button type="button" className="btn" onClick={async () => { const c = await safe(api.call('installCommand', e.engine as EngineId)); if (c) { setInstall(c); void navigator.clipboard.writeText(c); toast('Install command copied. Paste it in Terminal.') } }}>Copy install command</button>
            {!setup && <button type="button" className="btn gh" onClick={() => void safe(api.call('refreshEngines'))}><I n="refresh" />Check again</button>}
          </div>
        </div>
      )}
      {e.cliPath && !e.signedIn && !codexLogin && !(myLogin && !myLogin.done) && (
        <div className="provider-actions">
          <button type="button" className="btn pr" disabled={busy} onClick={() => void signIn(false)}>Sign in with {e.engine === 'claude' ? 'Claude' : 'ChatGPT'}</button>
          {e.engine === 'codex' && <button type="button" className="btn gh" disabled={busy} onClick={() => void signIn(true)}>Use a device code</button>}
        </div>
      )}
      {e.engine === 'claude' && myLogin && !myLogin.done && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: 'var(--tx2)' }}>
          <div>Finish signing in on Anthropic's page in your browser.{myLogin.url ? '' : ' Opening…'}</div>
          {myLogin.url && <button type="button" className="btn gh" style={{ alignSelf: 'flex-start' }} onClick={() => void api.call('openExternal', myLogin.url!)}>Open sign-in page again</button>}
          <div className="provider-actions">
            <input className="inp" aria-label="Claude sign-in code" placeholder="If the page shows a code, paste it here" value={code} onChange={(ev) => setCode(ev.target.value)} />
            <button type="button" className="btn" disabled={!code.trim()} onClick={() => { void api.call('claudeLoginCode', code); setCode('') }}>Submit</button>
            <button type="button" className="btn gh" onClick={() => { void api.call('cancelClaudeLogin'); set({ login: null }) }}>Cancel</button>
          </div>
        </div>
      )}
      {e.engine === 'claude' && myLogin?.done && !myLogin.ok && <div style={{ fontSize: 12.5, color: 'var(--bd)' }}>Sign-in did not finish{myLogin.error ? `: ${myLogin.error}` : '.'}</div>}
      {codexLogin && !e.signedIn && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, color: 'var(--tx2)' }}>
          {codexLogin.code ? (
            <>
              <div>Open the page and enter this code:</div>
              <div className="mono" style={{ fontSize: 20, letterSpacing: 2, color: 'var(--tx)', userSelect: 'all' }}>{codexLogin.code}</div>
              <button type="button" className="btn gh" style={{ alignSelf: 'flex-start' }} onClick={() => void api.call('openExternal', codexLogin.url)}>Open {new URL(codexLogin.url).host}</button>
            </>
          ) : (
            <div>Finish signing in on OpenAI's page in your browser.</div>
          )}
          <button type="button" className="btn gh" style={{ alignSelf: 'flex-start' }} onClick={() => { void api.call('cancelCodexLogin', codexLogin.loginId); setCodexLogin(null) }}>Cancel</button>
        </div>
      )}
      {e.signedIn && !setup && (
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn gh" onClick={() => void safe(api.call('refreshEngines'))}><I n="refresh" />Refresh</button>
          <button type="button" className="btn gh" onClick={() => { if (confirm(`Sign out of ${name}? This signs ${name} out everywhere on this Mac.`)) void safe(api.call('logout', e.engine as EngineId)) }}>Sign out</button>
        </div>
      )}
    </div>
  )
}
