import { ProjectIcon } from './ProjectSettings'
import { Resizer, usePanelWidth } from './resize'
import { useEffect, useState } from 'react'
import { I } from './icons'
import { usePopover } from './popover'
import { api, isTaxilaTab, newChat, openProjectChat, openThread, openProject, openSession, safe, set, toast, useStore } from './store'
import type { Project, Session } from '../../shared/types'

function ProjectGlyph({ p }: { p: Project }) {
  const g = p.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'P'
  return <span aria-hidden="true" className="mono" style={{ width: 18, flexShrink: 0, fontSize: 10.5, fontWeight: 600, textAlign: 'center', color: 'var(--ac)' }}>{g}</span>
}

function SessionRow({ s, depth = 0 }: { s: Session; depth?: number }) {
  const current = useStore((st) => st.page === 'chat' && st.currentSessionId === s.id)
  const [menu, setMenu] = useState(false)
  const mref = usePopover(menu, setMenu)
  const [renaming, setRenaming] = useState(false)
  const [unread, setUnreadState] = useState(() => unreadChats().includes(s.id))
  useEffect(() => {
    const sync = () => setUnreadState(unreadChats().includes(s.id))
    window.addEventListener('thunder-unread', sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('thunder-unread', sync)
      window.removeEventListener('storage', sync)
    }
  }, [s.id])
  useEffect(() => {
    if (current && unreadChats().includes(s.id)) setUnread(s.id, false)
  }, [current, s.id])
  if (renaming) return <input className="inp" aria-label="Rename chat" autoFocus defaultValue={s.title}
    onFocus={(e) => e.currentTarget.select()}
    onBlur={() => setRenaming(false)}
    onKeyDown={(e) => {
      if (e.key === 'Escape') setRenaming(false)
      if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.value.trim()) {
        void safe(api.call('updateSession', s.id, { title: e.currentTarget.value.trim() }))
        setRenaming(false)
      }
    }} />
  const busy = s.status !== 'idle'
  return (
    <div ref={mref as React.RefObject<HTMLDivElement>} style={{ position: 'relative' }}>
      <div className={`si ${current ? 'on' : ''}`} style={{ paddingLeft: 10 + depth * 14 }} onContextMenu={(e) => { e.preventDefault(); setMenu(true) }}>
        <button type="button" className="row-main" title={s.title} aria-current={current ? 'page' : undefined} onClick={() => {
          if (unread) setUnread(s.id, false)
          void openSession(s.id)
        }}>
        {busy ? <span className="dot pulse" style={{ background: 'var(--ac)' }} aria-label="Working" role="img" /> : null}
        <span className="tx" style={unread ? { fontWeight: 650 } : undefined}>{s.title}</span>{unread && <span className="dot" style={{ background: 'var(--ac)' }} aria-label="Unread" role="img" />}</button>
        <button type="button" className="ib more" style={{ width: 24, height: 24, minWidth: 24, padding: 0 }} aria-label="Chat actions" aria-expanded={menu} onClick={(e) => { e.stopPropagation(); setMenu(!menu) }}>
          <I n="dots" s={13} />
        </button>
      </div>
      {menu && <ChatMenu s={s} close={() => setMenu(false)} rename={() => { setMenu(false); setRenaming(true) }} />}
    </div>
  )
}

const unreadKey = 'thunder:unread'
function unreadChats(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(unreadKey) ?? '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
function setUnread(id: string, on: boolean) {
  const list = unreadChats().filter((x) => x !== id)
  localStorage.setItem(unreadKey, JSON.stringify(on ? [id, ...list] : list))
  window.dispatchEvent(new CustomEvent('thunder-unread'))
}

function ChatMenu({ s, close, rename }: { s: Session; close: () => void; rename: () => void }) {
  const projects = useStore((st) => st.projects)
  const [sub, setSub] = useState<'' | 'open' | 'move'>('')
  const gone = () => set((st) => ({ sessions: st.sessions.filter((x) => x.id !== s.id), currentSessionId: st.currentSessionId === s.id ? null : st.currentSessionId }))
  const act = {
    pin: () => { void safe(api.call('updateSession', s.id, { pinned: !s.pinned })); close() },
    unread: () => { setUnread(s.id, true); close() },
    rename,
    link: async () => { close(); if (await safe(api.call('copyText', `thunder://chat/${s.id}`)) !== null) toast('Link copied') },
    fork: async () => { close(); const f = await safe(api.call('forkSession', s.id)); if (f) { set((st) => ({ sessions: [f, ...st.sessions.filter((x) => x.id !== f.id)] })); void openSession(f.id) } },
    share: async () => { close(); const f = await safe(api.call('exportChat', s.id)); if (f) toast('Saved as Markdown') },
    copyId: async () => { close(); if (await safe(api.call('copyText', s.id)) !== null) toast('Session ID copied') },
    archive: async () => { close(); if (await safe(api.call('updateSession', s.id, { archived: true }))) gone() },
    remove: async () => { close(); if (confirm(`Delete “${s.title}”? This removes it from Thunder and cannot be undone. Claude Code and Codex session files stay on disk.`) && await safe(api.call('deleteSession', s.id)) !== null) gone() }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat || !(e.target instanceof HTMLElement) || !e.target.closest('.chat-menu')) return
      const k = e.key.toLowerCase()
      const map: Record<string, () => void> = { p: act.pin, u: act.unread, r: act.rename, c: act.link, f: () => void act.fork(), a: act.archive, backspace: act.remove, delete: act.remove }
      if (map[k]) { e.preventDefault(); e.stopPropagation(); map[k]!() }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  const item = (label: string, onClick: () => void, kbd?: string, danger = false, icon?: string) => (
    <button type="button" role="menuitem" className={'cm-item' + (danger ? ' danger' : '')} onClick={onClick}>
      {icon && <I n={icon} s={14} />}<span>{label}</span>{kbd && <kbd>{kbd}</kbd>}
    </button>
  )
  return (
    <div className="pop rise chat-menu" role="menu" style={{ right: 4, top: 30 }}>
      <div className="cm-sub" onMouseEnter={() => setSub('open')} onMouseLeave={() => setSub('')}>
        <button type="button" role="menuitem" className="cm-item" aria-haspopup="menu" aria-expanded={sub === 'open'} onClick={() => setSub(sub === 'open' ? '' : 'open')}><I n="expand" s={14} /><span>Open in</span><I n="chevr" s={12} /></button>
        {sub === 'open' && (
          <div className="pop cm-flyout" role="menu">
            {item('New window', () => { void api.call('openChatWindow', s.id); close() }, undefined, false, 'monitor')}
            {item('Finder', () => { void api.call('revealChatFolder', s.id); close() }, undefined, false, 'folder')}
          </div>
        )}
      </div>
      <div className="cm-sep" />
      {item(s.pinned ? 'Unpin' : 'Pin', act.pin, 'P', false, 'pin')}
      {item('Mark as unread', act.unread, 'U', false, 'bell')}
      {item('Rename', act.rename, 'R', false, 'edit')}
      {item('Copy link', act.link, 'C', false, 'link')}
      <div className="cm-sep" />
      <div className="cm-sub" onMouseEnter={() => setSub('move')} onMouseLeave={() => setSub('')}>
        <button type="button" role="menuitem" className="cm-item" aria-haspopup="menu" aria-expanded={sub === 'move'} onClick={() => setSub(sub === 'move' ? '' : 'move')}><I n="folder" s={14} /><span>Move</span><I n="chevr" s={12} /></button>
        {sub === 'move' && (
          <div className="pop cm-flyout" role="menu">
            {s.projectId && item('No project', () => { void safe(api.call('updateSession', s.id, { projectId: null })).then((x) => x && set((st) => ({ sessions: st.sessions.map((y) => (y.id === s.id ? { ...y, projectId: null } : y)) }))); close() })}
            {projects.filter((p) => p.id !== s.projectId).map((p) => item(p.name, () => { void safe(api.call('updateSession', s.id, { projectId: p.id })).then((x) => x && set((st) => ({ sessions: st.sessions.map((y) => (y.id === s.id ? { ...y, projectId: p.id } : y)) }))); close() }))}
            {!projects.length && <div className="cm-empty">No projects yet</div>}
          </div>
        )}
      </div>
      <div className="cm-sep" />
      {item('Fork', () => void act.fork(), 'F', false, 'reply')}
      {item('Share', () => void act.share(), undefined, false, 'upload')}
      {item('Copy session ID', act.copyId, undefined, false, 'copy')}
      <div className="cm-sep" />
      {item('Archive', act.archive, 'A', false, 'archive')}
      {item('Delete', act.remove, '⌫', true, 'trash')}
    </div>
  )
}

function togglePinProject(p: Project): void {
  void safe(api.call('updateProject', p.id, { pinned: !p.pinned })).then(() => set((st) => ({ projects: st.projects.map((x) => (x.id === p.id ? { ...x, pinned: !p.pinned } : x)) })))
}

function PinnedSection() {
  const projects = useStore((s) => s.projects).filter((p) => p.pinned)
  const sessions = useStore((s) => s.sessions).filter((x) => x.pinned && !x.parentId)
  const page = useStore((s) => s.page)
  const currentProjectId = useStore((s) => s.currentProjectId)
  const [order, setOrder] = useState<string[]>(() => JSON.parse(localStorage.getItem('relay.pinOrder') ?? '[]'))
  const [drag, setDrag] = useState<string | null>(null)
  const items = [...projects.map((p) => ({ key: `p:${p.id}`, p, s: null as Session | null })), ...sessions.map((s) => ({ key: `s:${s.id}`, p: null as Project | null, s }))]
  items.sort((a, b) => {
    const ia = order.indexOf(a.key)
    const ib = order.indexOf(b.key)
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
  })
  if (!items.length) return null
  const drop = (target: string) => {
    if (!drag || drag === target) return
    const keys = items.map((i) => i.key).filter((k) => k !== drag)
    keys.splice(keys.indexOf(target), 0, drag)
    setOrder(keys)
    localStorage.setItem('relay.pinOrder', JSON.stringify(keys))
    setDrag(null)
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 4 }}>
      <div className="lbl" style={{ padding: '6px 10px 2px' }}>Pinned</div>
      {items.map((i) => (
        <div key={i.key} draggable onDragStart={() => setDrag(i.key)} onDragOver={(e) => e.preventDefault()} onDrop={() => drop(i.key)} style={{ opacity: drag === i.key ? 0.5 : 1 }}>
          {i.p ? (
            <button type="button" className={`si ${currentProjectId === i.p.id && page === 'chat' ? 'on' : ''}`} onClick={() => void openProjectChat(i.p!.id)} onContextMenu={(e) => { e.preventDefault(); togglePinProject(i.p!) }} title="Right-click to unpin">
              <ProjectGlyph p={i.p} /><span className="tx">{i.p.name}</span>
              {sessions.some((s) => s.projectId === i.p!.id && s.status !== 'idle') && <span className="dot pulse" style={{ background: 'var(--ac)' }} />}
            </button>
          ) : (
            <SessionRow s={i.s!} />
          )}
        </div>
      ))}
    </div>
  )
}

export function Sidebar() {
  const metaAll = useStore((s) => s.projectMeta)
  const [sbw, setSbw] = usePanelWidth('sidebar', 256)
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions).filter((x) => !x.parentId)
  const engines = useStore((s) => s.engines)
  const page = useStore((s) => s.page)
  const currentProjectId = useStore((s) => s.currentProjectId)
  const currentSessionId = useStore((s) => s.currentSessionId)
  const settings = useStore((s) => s.settings)
  const profile = useStore((s) => s.profile)
  const allPlans = useStore((s) => s.plans)
  const openPlanId = useStore((s) => s.openPlanId)
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const claude = engines.find((e) => e.engine === 'claude')
  const codex = engines.find((e) => e.engine === 'codex')
  const theme = settings?.theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings?.theme ?? 'dark'
  const plans = [claude?.signedIn && claude.plan, codex?.signedIn && codex.plan].filter(Boolean).map((p) => String(p).replace(/^ChatGPT /, '')).join(' + ')
  const loose = sessions.filter((s) => !s.projectId && !s.pinned)
  const name = profile?.name || claude?.account?.split('@')[0] || 'You'
  const nav = (id: string, icon: string, label: string, onClick: () => void, on: boolean, extra?: React.ReactNode) => (
    <button key={id} type="button" aria-current={on ? "page" : undefined} className={`si ${on ? 'on' : ''}`} onClick={onClick}>
      <I n={icon} /><span className="tx">{label}</span>{extra}
    </button>
  )

  return (
    <aside aria-label="Navigation and chats" style={{ width: sbw, position: 'relative', flexShrink: 0, background: 'var(--sb)', display: 'flex', flexDirection: 'column', padding: '10px 8px', gap: 2 }}>
      <div className="drag" style={{ height: 36, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: '0 6px 10px 0' }}>
        {sbw >= 212 && <I n="logo" s={26} />}
      </div>
      <button type="button" className="si" style={{ background: 'var(--rs)' }} title="New chat ⌘N" onClick={() => void newChat(null)}>
        <I n="plus" /><span className="tx">New</span><span className="kbd" aria-hidden="true">⌘N</span>
      </button>
      {nav('search', 'search', 'Search', () => set({ palette: true }), false, <span className="kbd" aria-hidden="true">⌘K</span>)}
      {nav('projects', 'folder', 'Projects', () => set({ page: 'projects' }), page === 'projects')}
      {nav('taxila', 'library', 'Taxila', () => set({ page: 'recents' }), isTaxilaTab(page))}
      {nav('dia', 'brain', 'Dia', () => set({ page: 'dia' }), page === 'dia')}
      {nav('dia-ai', 'sun', 'Dia Daily', () => set({ page: 'dia-ai' }), page === 'dia-ai')}
      {nav('review', 'pr', 'Code review', () => set({ page: 'review' }), page === 'review')}
      <button type="button" className="si" aria-expanded={more} onClick={() => setMore(!more)}><I n="dots" /><span className="tx">More</span><I n="chev" s={11} style={{ transform: more ? 'none' : 'rotate(-90deg)' }} /></button>
      {more && (
        <>
          {nav('usage', 'doc', 'Usage', () => set({ page: 'usage' }), page === 'usage')}
        </>
      )}

      <div className="scroll" style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6 }}>
        <PinnedSection />
        {projects.length > 0 && <div className="lbl" style={{ padding: '10px 10px 2px' }}>Projects</div>}
        {projects.filter((p) => !metaAll[p.id]?.archived).map((p) => {
          const projSessions = sessions.filter((s) => s.projectId === p.id)
          const threads = projSessions.flatMap((s) => (allPlans[s.id] ?? []).filter((pl) => !pl.resolvedAt).map((pl) => ({ pl, sid: s.id }))).sort((x, y) => Number(!!y.pl.pinned) - Number(!!x.pl.pinned) || y.pl.createdAt - x.pl.createdAt)
          const shown = threads.slice(0, 12)
          // A chat with threads is reached through them, so a task is never listed twice.
          const chats = projSessions.filter((s) => !shown.some((t) => t.sid === s.id)).slice(0, 12)
          const isOpen = open[p.id] ?? currentProjectId === p.id
          const active = currentProjectId === p.id && page === 'chat' && !(isOpen && chats.some((s) => s.id === currentSessionId))
          const running = threads.some((t) => t.pl.status === 'running')
          return (
            <div key={p.id} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <div className={`si ${active && !openPlanId ? 'on' : ''}`} onContextMenu={(e) => { e.preventDefault(); togglePinProject(p) }}>
                <button type="button" className="ib" style={{ minWidth: 24, width: 24, height: 24, padding: 0 }} aria-label={isOpen ? 'Collapse' : 'Expand'} aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); setOpen({ ...open, [p.id]: !isOpen }) }}>
                  <I n="chevr" s={14} style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }} />
                </button>
                <button type="button" className="row-main" title={p.path} aria-current={active && !openPlanId ? 'page' : undefined} onClick={() => void openProjectChat(p.id)}>
                  <ProjectIcon projectId={p.id} size={18} />
                <span className="tx">{p.name}</span>
                {running && <span className="dot pulse" style={{ background: 'var(--ac)' }} />}</button>
                <button type="button" className="ib more si-add" style={{ width: 24, height: 24, minWidth: 24, padding: 0 }} title={`New chat in ${p.name}`} aria-label={`New chat in ${p.name}`} onClick={(e) => { e.stopPropagation(); setOpen({ ...open, [p.id]: true }); void newChat(p.id) }}><I n="plus" s={14} /></button>
              </div>
              {isOpen && chats.map((x) => <SessionRow key={x.id} s={x} depth={2} />)}
              {isOpen && shown.map(({ pl, sid }) => (
                <button key={pl.id} type="button" className={`si ${openPlanId === pl.id ? 'on' : ''}`} style={{ paddingLeft: 40, minHeight: 28, fontSize: 13 }} title={pl.title} onClick={() => void openThread(sid, pl.id)}>
                  {pl.status === 'running' ? <span className="dot pulse" style={{ background: 'var(--ac)' }} /> : <span className="dot" style={{ background: pl.status === 'done' ? 'var(--ok)' : ['draft', 'paused'].includes(pl.status) ? 'var(--wn)' : 'var(--tx3)', opacity: 0.8 }} />}
                  <span className="tx">{pl.title}</span>
                </button>
              ))}
              {isOpen && threads.length === 0 && chats.length === 0 && <div style={{ fontSize: 12, color: 'var(--tx3)', padding: '2px 10px 4px 40px' }}>No threads yet</div>}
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

      <div style={{ borderTop: '1px solid var(--ln)', margin: '6px -8px -10px', padding: '8px 8px 10px 12px', display: 'flex', alignItems: 'center', gap: 8 }}>
        {profile?.photo ? (
          <img src={profile.photo} alt="" style={{ width: 26, height: 26, borderRadius: 99, objectFit: 'cover' }} />
        ) : (
          <span style={{ width: 26, height: 26, borderRadius: 99, background: '#6D5BD0', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600, flexShrink: 0 }} aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
        )}
        <span style={{ flexGrow: 1, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={[claude?.account, codex?.account].filter(Boolean).join(' · ')}>
          {name} {plans && <span style={{ color: 'var(--tx3)' }}>· {plans}</span>}
        </span>
        <button type="button" className="ib" style={{ minWidth: 28, height: 28 }} title={theme === 'dark' ? 'Light mode' : 'Dark mode'} aria-label="Toggle dark and light mode" onClick={() => void safe(api.call('saveSettings', { theme: theme === 'dark' ? 'light' : 'dark' }))}>
          <I n={theme === 'dark' ? 'sun' : 'moon'} s={15} />
        </button>
        <button type="button" className="ib" style={{ minWidth: 28, height: 28 }} title="Settings ⌘," aria-label="Settings" onClick={() => set({ settingsOpen: true })}><I n="gear" s={15} /></button>
      </div>
      <Resizer side="right" label="Resize sidebar" width={sbw} setWidth={setSbw} min={200} max={() => Math.min(440, window.innerWidth * 0.4)} def={256} />
    </aside>
  )
}
