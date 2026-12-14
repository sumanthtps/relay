import { useState } from 'react'
import { I } from './icons'
import { api, newChat, openProject, openSession, safe, set, useStore } from './store'
import type { EngineStatus, Project, Session } from '../../shared/types'

export function leftPercent(e: EngineStatus | undefined): number | null {
  if (!e || !e.signedIn) return null
  const used = Math.max(0, ...e.windows.map((w) => w.usedPercent))
  return Math.max(0, Math.round(100 - used))
}

function EngineBar({ e, color, name }: { e: EngineStatus | undefined; color: string; name: string }) {
  const left = leftPercent(e)
  const w = e?.windows[0]
  const tip = !e
    ? name
    : !e.cliPath
      ? `${name}: not installed`
      : !e.signedIn
        ? `${name}: signed out`
        : `${name} · ${e.plan ?? ''} · ${w ? `${w.label} window${w.exact ? '' : ', estimated'}` : 'no limit reading yet'}${e.state === 'exhausted' && e.resetsAt ? ` · resets ${new Date(e.resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`
  return (
    <button type="button" className="nodrag" title={tip} onClick={() => set({ page: 'settings' })} style={{ display: 'flex', flexDirection: 'column', gap: 4, border: 0, background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--tx3)', width: '100%' }}>
        <span>{name}</span>
        <span style={{ color: e?.state === 'exhausted' ? 'var(--bd)' : e?.state === 'near_limit' ? 'var(--wn)' : undefined }}>
          {left === null ? (e?.cliPath ? 'Sign in' : 'Install') : e?.state === 'exhausted' ? 'At limit' : `${left}% left${w && !w.exact ? ' ≈' : ''}`}
        </span>
      </div>
      <div className="bar" style={{ width: '100%' }}>
        <i style={{ width: `${left ?? 0}%`, background: color }} />
      </div>
    </button>
  )
}

function ProjectGlyph({ p }: { p: Project }) {
  const g = p.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'P'
  return <span aria-hidden="true" className="mono" style={{ width: 18, flexShrink: 0, fontSize: 10.5, fontWeight: 600, textAlign: 'center', color: 'var(--ac)' }}>{g}</span>
}

function SessionRow({ s, depth = 0 }: { s: Session; depth?: number }) {
  const current = useStore((st) => st.currentSessionId)
  const [menu, setMenu] = useState(false)
  const busy = s.status !== 'idle'
  return (
    <div style={{ position: 'relative' }}>
      <div className={`si ${current === s.id ? 'on' : ''}`} role="button" tabIndex={0} style={{ paddingLeft: 10 + depth * 14 }} title={s.title} onClick={() => void openSession(s.id)} onKeyDown={(e) => e.key === 'Enter' && void openSession(s.id)}>
        {busy ? <I n="refresh" s={12} style={{ color: 'var(--ac)' }} /> : null}
        <span className="tx">{s.title}</span>
        {s.pinned ? <I n="pin" s={11} style={{ color: 'var(--tx3)' }} /> : null}
        <button type="button" className="ib more" style={{ width: 22, height: 22, minWidth: 22, padding: 0 }} aria-label="Chat actions" onClick={(e) => { e.stopPropagation(); setMenu(!menu) }}>
          <I n="dots" s={13} />
        </button>
      </div>
      {menu && (
        <div className="pop rise" style={{ right: 4, top: 30 }} onMouseLeave={() => setMenu(false)}>
          <button type="button" onClick={() => { void safe(api.call('updateSession', s.id, { pinned: !s.pinned })); setMenu(false) }}><I n="pin" />{s.pinned ? 'Unpin' : 'Pin'}</button>
          <button type="button" onClick={() => { const t = prompt('Rename chat', s.title); if (t) void safe(api.call('updateSession', s.id, { title: t })); setMenu(false) }}><I n="edit" />Rename</button>
          <button type="button" onClick={() => { void safe(api.call('updateSession', s.id, { archived: true })).then(() => set((st) => ({ sessions: st.sessions.filter((x) => x.id !== s.id), currentSessionId: st.currentSessionId === s.id ? null : st.currentSessionId }))); setMenu(false) }}><I n="archive" />Archive</button>
          <button type="button" style={{ color: 'var(--bd)' }} onClick={() => { if (confirm(`Delete “${s.title}” from Relay? The Claude Code or Codex session files stay.`)) void safe(api.call('deleteSession', s.id)).then(() => set((st) => ({ sessions: st.sessions.filter((x) => x.id !== s.id), currentSessionId: st.currentSessionId === s.id ? null : st.currentSessionId }))); setMenu(false) }}><I n="trash" />Delete</button>
        </div>
      )}
    </div>
  )
}

export function Sidebar() {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const engines = useStore((s) => s.engines)
  const page = useStore((s) => s.page)
  const currentProjectId = useStore((s) => s.currentProjectId)
  const settings = useStore((s) => s.settings)
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const claude = engines.find((e) => e.engine === 'claude')
  const codex = engines.find((e) => e.engine === 'codex')
  const pinnedProjects = projects.filter((p) => p.pinned)
  const theme = settings?.theme ?? 'dark'
  const plans = [claude?.plan, codex?.plan].filter(Boolean).map((p) => String(p).replace(/^ChatGPT /, '')).join(' + ')
  const loose = sessions.filter((s) => !s.projectId)

  return (
    <aside style={{ width: 256, flexShrink: 0, background: 'var(--sb)', display: 'flex', flexDirection: 'column', padding: '10px 8px', gap: 3 }}>
      <div className="drag" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '26px 6px 8px' }}>
        <I n="logo" s={19} color="var(--ac)" />
        <span style={{ fontWeight: 650, fontSize: 15, flexGrow: 1 }}>Relay</span>
      </div>
      <button type="button" className="si" style={{ background: 'var(--rs)' }} title="New chat ⌘N" onClick={() => void newChat()}>
        <I n="plus" /><span className="tx">New</span><span className="kbd">⌘N</span>
      </button>
      <button type="button" className="si" title="Search ⌘K" onClick={() => set({ palette: true })}><I n="search" /><span className="tx">Search</span></button>
      <button type="button" className={`si ${page === 'projects' ? 'on' : ''}`} onClick={() => set({ page: 'projects' })}><I n="folder" /><span className="tx">Projects</span></button>
      <button type="button" className={`si ${page === 'usage' ? 'on' : ''}`} onClick={() => set({ page: 'usage' })}><I n="doc" /><span className="tx">Usage</span></button>
      <button type="button" className={`si ${page === 'extensions' ? 'on' : ''}`} onClick={() => set({ page: 'extensions' })}><I n="plug" /><span className="tx">Plugins</span></button>
      <button type="button" className="si" aria-expanded={more} onClick={() => setMore(!more)}><I n="dots" /><span className="tx">More</span></button>
      {more && (
        <>
          <button type="button" className="si" style={{ paddingLeft: 30 }} onClick={() => void openProject()}><I n="folder" /><span className="tx">Open folder…</span></button>
          <button type="button" className="si" style={{ paddingLeft: 30 }} onClick={() => set({ page: 'settings' })}><I n="gear" /><span className="tx">Routing rules</span></button>
        </>
      )}

      <div className="scroll" style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
        {pinnedProjects.length > 0 && <div className="lbl" style={{ padding: '6px 10px 2px' }}>Pinned</div>}
        {pinnedProjects.map((p) => (
          <button key={p.id} type="button" className={`si ${currentProjectId === p.id && page === 'chat' ? 'on' : ''}`} onClick={() => set({ currentProjectId: p.id, currentSessionId: null, page: 'chat' })}>
            <ProjectGlyph p={p} /><span className="tx">{p.name}</span>
          </button>
        ))}
        {projects.map((p) => {
          const chats = sessions.filter((s) => s.projectId === p.id)
          const isOpen = open[p.id] ?? (currentProjectId === p.id || chats.length < 6)
          return (
            <div key={p.id} style={{ display: 'flex', flexDirection: 'column', gap: 1, marginTop: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <button type="button" className="si" style={{ color: 'var(--tx3)', fontSize: 12.5, flexGrow: 1 }} aria-expanded={isOpen} onClick={() => setOpen({ ...open, [p.id]: !isOpen })} title={p.path}>
                  <span className="tx">{p.name}</span>
                  <I n="chev" s={11} w={2.4} style={{ transform: isOpen ? 'none' : 'rotate(-90deg)', transition: 'transform .15s' }} />
                </button>
                <button type="button" className="ib" style={{ width: 26, height: 26, minWidth: 26 }} title={`New chat in ${p.name}`} aria-label={`New chat in ${p.name}`} onClick={() => void newChat(p.id)}><I n="plus" s={13} /></button>
              </div>
              {isOpen && chats.map((s) => <SessionRow key={s.id} s={s} />)}
              {isOpen && chats.length === 0 && <div style={{ fontSize: 12, color: 'var(--tx3)', padding: '2px 10px' }}>No chats yet</div>}
            </div>
          )
        })}
        {loose.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginTop: 8 }}>
            <div className="lbl" style={{ padding: '6px 10px 2px' }}>Chats</div>
            {loose.map((s) => <SessionRow key={s.id} s={s} />)}
          </div>
        )}
        {projects.length === 0 && loose.length === 0 && (
          <button type="button" className="si" style={{ marginTop: 8 }} onClick={() => void openProject()}><I n="folder" /><span className="tx">Open a project folder</span></button>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10 }}>
        <EngineBar e={claude} color="var(--cl)" name="Claude" />
        <EngineBar e={codex} color="var(--cx)" name="Codex" />
      </div>
      <div style={{ display: 'flex', gap: 2, padding: '0 4px' }}>
        <button type="button" className={`ib ${page === 'extensions' ? 'on' : ''}`} title="Extensions" aria-label="Extensions" onClick={() => set({ page: 'extensions' })}><I n="grid" s={16} /></button>
        <button type="button" className={`ib ${page === 'settings' ? 'on' : ''}`} title="Settings ⌘," aria-label="Settings" onClick={() => set({ page: 'settings' })}><I n="gear" s={16} /></button>
        <div style={{ flexGrow: 1 }} />
        <button type="button" className="ib" title="Toggle theme" aria-label="Toggle theme" onClick={() => void safe(api.call('saveSettings', { theme: theme === 'dark' ? 'light' : 'dark' }))}>
          <I n={theme === 'dark' ? 'sun' : 'moon'} s={16} />
        </button>
      </div>
      <div style={{ borderTop: '1px solid var(--ln)', margin: '6px -8px -10px', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ width: 26, height: 26, borderRadius: 99, background: '#6D5BD0', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600 }} aria-hidden="true">
          {(claude?.account ?? codex?.account ?? 'Y').charAt(0).toUpperCase()}
        </span>
        <span style={{ flexGrow: 1, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={[claude?.account, codex?.account].filter(Boolean).join(' · ')}>
          You {plans && <span style={{ color: 'var(--tx3)' }}>· {plans}</span>}
        </span>
      </div>
    </aside>
  )
}
