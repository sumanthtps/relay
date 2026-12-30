import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { I } from './icons'
import { usePopover } from './popover'
import { api, getState, newChat, openSession, safe, set, setUnread, toast, useStore } from './store'
import type { Row } from '../../shared/sidebar'
import type { Project, Session } from '../../shared/types'

type Item = { icon: string; label: string; run: () => unknown; key?: string; hint?: string; danger?: boolean; stay?: boolean; more?: boolean } | '-'

function Menu({ label, items, close }: { label: string; items: Item[]; close: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const press = (i: Exclude<Item, '-'>) => {
    if (!i.stay) {
      const opener = root.current?.parentElement?.querySelector<HTMLElement>('[aria-expanded=true]')
      flushSync(close)
      opener?.focus({ preventScroll: true })
    }
    void i.run()
  }
  return (
    <div ref={root} className="pop rise chat-menu" role="menu" aria-label={label} style={{ top: 30 }} onKeyDown={(e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing || e.repeat) return
      const k = e.key === 'Delete' ? 'Backspace' : e.key.toLowerCase()
      const hit = items.find((i): i is Exclude<Item, '-'> => i !== '-' && i.key?.toLowerCase() === k.toLowerCase())
      if (hit) { e.preventDefault(); e.stopPropagation(); press(hit) }
    }}>
      {items.map((i, n) => i === '-' ? <div key={n} className="cm-sep" /> : (
        <button key={n} type="button" role="menuitem" aria-haspopup={i.more ? 'menu' : undefined} className={`cm-item${i.danger ? ' danger' : ''}`} onClick={() => press(i)}>
          <I n={i.icon} s={14} /><span>{i.label}</span>{i.key && <kbd aria-hidden="true">{i.key === 'Backspace' ? '⌫' : i.key}</kbd>}{i.hint && <kbd aria-hidden="true">{i.hint}</kbd>}{i.more && <I n="chevr" s={12} />}
        </button>
      ))}
    </div>
  )
}

function Dots({ label, open, setOpen, children }: { label: string; open: boolean; setOpen: (v: boolean) => void; children: React.ReactNode }) {
  const ref = usePopover(open, setOpen)
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} className="sb-act">
      <button type="button" className="ib" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="dots" s={15} /></button>
      {open && children}
    </span>
  )
}

const put = (s: Session) => set((st) => ({ sessions: [s, ...st.sessions.filter((x) => x.id !== s.id)].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt) }))

export async function moveChat(id: string, projectId: string | null): Promise<void> {
  const from = getState().sessions.find((x) => x.id === id)
  if (!from || from.projectId === projectId) return
  const moved = await safe(api.call('updateSession', id, { projectId }))
  if (!moved) return
  put(moved)
  if (getState().currentSessionId === id) set({ currentProjectId: projectId })
  const name = getState().projects.find((p) => p.id === projectId)?.name
  toast(name ? `Moved to ${name}` : 'Moved out of its project', () => void moveChat(id, from.projectId))
}

async function archive(s: Session): Promise<void> {
  if (!await safe(api.call('updateSession', s.id, { archived: true }))) return
  const open = getState().currentSessionId === s.id
  set((st) => ({ sessions: st.sessions.filter((x) => x.id !== s.id), ...(open ? { currentSessionId: null } : {}) }))
  toast('Archived', () => void safe(api.call('updateSession', s.id, { archived: false })).then((back) => { if (!back) return; put(back); if (open) void openSession(s.id) }))
}

async function resolve(row: Row): Promise<void> {
  if (await safe(api.call('updateThread', row.id, { resolved: true })) === null) return
  toast('Resolved', () => void safe(api.call('updateThread', row.id, { resolved: false })))
}

async function remove(row: Row): Promise<void> {
  if (row.plan) {
    if (await safe(api.call('deleteThread', row.id)) !== null) toast('Deleted')
    return
  }
  if (await safe(api.call('deleteSession', row.id)) === null) return
  set((st) => ({ sessions: st.sessions.filter((x) => x.id !== row.id), currentSessionId: st.currentSessionId === row.id ? null : st.currentSessionId }))
  toast('Deleted from Thunder')
}

async function fork(id: string): Promise<void> {
  const f = await safe(api.call('forkSession', id))
  if (f) { put(f); void openSession(f.id) }
}

const copy = async (text: string, said: string) => { if (await safe(api.call('copyText', text)) !== null) toast(said) }

export function RowMenu({ row, open, setOpen, rename }: { row: Row; open: boolean; setOpen: (v: boolean) => void; rename: () => void }) {
  const projects = useStore((s) => s.projects)
  const metas = useStore((s) => s.projectMeta)
  const [view, setView] = useState<'' | 'move' | 'share'>('')
  const [sure, setSure] = useState(false)
  useEffect(() => { if (!open) { setView(''); setSure(false) } }, [open])
  const { session, plan } = row
  const back: Item = { icon: 'back', label: 'Back', run: () => setView(''), stay: true }
  const share: Item[] = [back, '-',
    { icon: 'doc', label: 'Save as Markdown', run: async () => { if (await safe(plan ? api.call('exportThread', plan.id) : api.call('exportChat', session.id))) toast('Saved as Markdown') } },
    { icon: 'folder', label: 'Show folder in Finder', run: () => safe(api.call('revealChatFolder', session.id)) },
    { icon: 'copy', label: 'Copy session ID', run: () => copy(session.id, 'Session ID copied') }]
  const move: Item[] = [back, '-',
    ...(session.projectId ? [{ icon: 'threads', label: 'No project', run: () => moveChat(session.id, null) }] : []),
    ...projects.filter((p) => p.id !== session.projectId && !metas[p.id]?.archived).map((p) => ({ icon: 'folder', label: p.name, run: () => moveChat(session.id, p.id) }))]
  const main: Item[] = [
    { icon: 'pin', label: row.pinned ? 'Unpin' : 'Pin', key: 'P', run: () => safe<unknown>(plan ? api.call('updateThread', plan.id, { pinned: !row.pinned }) : api.call('updateSession', session.id, { pinned: !row.pinned })) },
    ...(plan ? [] : [{ icon: 'bell', label: 'Mark as unread', key: 'U', run: () => setUnread(session.id, true) }]),
    { icon: 'edit', label: 'Rename', key: 'R', run: rename },
    ...(!plan && (projects.length > 0 || session.projectId) ? [{ icon: 'folder', label: 'Move to project', run: () => setView('move'), stay: true, more: true }] : []),
    '-',
    { icon: 'monitor', label: 'Open in new window', run: () => safe<unknown>(plan ? api.call('openThreadWindow', plan.id) : api.call('openChatWindow', session.id)) },
    { icon: 'link', label: 'Copy link', key: 'C', run: () => copy(`thunder://${plan ? 'thread' : 'chat'}/${row.id}`, 'Link copied') },
    ...(plan ? [] : [{ icon: 'fork', label: 'Fork', key: 'F', run: () => fork(session.id) }]),
    { icon: 'upload', label: 'Share', run: () => setView('share'), stay: true, more: true },
    '-',
    plan ? { icon: 'check', label: 'Resolve', key: 'A', run: () => resolve(row) } : { icon: 'archive', label: 'Archive', key: 'A', run: () => archive(session) },
    { icon: 'trash', label: sure ? 'Delete for good?' : 'Delete', key: 'Backspace', danger: true, stay: !sure, run: () => sure ? remove(row) : setSure(true) }]
  const what = plan ? 'Thread actions' : 'Chat actions'
  return <Dots label={what} open={open} setOpen={setOpen}><Menu key={view} label={what} close={() => setOpen(false)} items={view === 'move' ? move : view === 'share' ? share : main} /></Dots>
}

export async function pinProject(p: Project): Promise<void> {
  if (await safe(api.call('updateProject', p.id, { pinned: !p.pinned })) === null) return
  set((st) => ({ projects: st.projects.map((x) => x.id === p.id ? { ...x, pinned: !p.pinned } : x) }))
}

export function ProjectMenu({ p, open, setOpen, only, showOnly }: { p: Project; open: boolean; setOpen: (v: boolean) => void; only: boolean; showOnly: (id: string | null) => void }) {
  return (
    <Dots label="Project actions" open={open} setOpen={setOpen}>
      <Menu label="Project actions" close={() => setOpen(false)} items={[
        { icon: 'plus', label: 'New chat', run: () => newChat(p.id) },
        { icon: 'pin', label: p.pinned ? 'Unpin' : 'Pin to the top', run: () => pinProject(p) },
        { icon: 'focus', label: only ? 'Show all projects' : 'Show only this project', run: () => showOnly(only ? null : p.id) },
        '-',
        { icon: 'gear', label: 'Project settings', run: () => set({ projectSettings: p.id }) }]} />
    </Dots>
  )
}

export function AccountMenu({ name, title, plans }: { name: string; title: string; plans: string }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const profile = useStore((s) => s.profile)
  const theme = useStore((s) => s.settings?.theme)
  const dark = theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : theme !== 'light'
  const settings = (settingsTab: string | null) => set({ settingsOpen: true, settingsTab })
  return (
    <div ref={ref as React.RefObject<HTMLDivElement>} className="sb-foot">
      <button type="button" className="si" title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {profile?.photo ? <img src={profile.photo} alt="" /> : <span className="sb-face" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>}
        <span className="tx">{name}{plans && <small> · {plans}</small>}<span className="sr-only">, account and settings</span></span><I n="gear" s={15} />
      </button>
      {open && <Menu label="Account" close={() => setOpen(false)} items={[
        { icon: 'gear', label: 'Settings', hint: '⌘,', run: () => settings(null) },
        { icon: 'plug', label: 'Connectors', run: () => settings('connectors') },
        { icon: 'cpu', label: 'Local models', run: () => settings('local-models') },
        { icon: 'gauge', label: 'Usage', run: () => set({ page: 'usage' }) },
        { icon: dark ? 'sun' : 'moon', label: dark ? 'Light mode' : 'Dark mode', run: () => safe(api.call('saveSettings', { theme: dark ? 'light' : 'dark' })) }]} />}
    </div>
  )
}


export function VersionNotice() {
  const found = useStore((s) => s.newVersion)
  useEffect(() => void api.call('newVersion').then((newVersion) => set({ newVersion })).catch(() => undefined), [])
  if (!found) return null
  return (
    <div className="si sb-version" role="status">
      <button type="button" className="row-main" title="Open the download page" onClick={() => void safe(api.call('openExternal', found.url))}><I n="bolt" s={16} /><span className="tx">Thunder {found.version} is out</span></button>
      <button type="button" className="ib" title="Not this version" aria-label="Hide this version" onClick={() => void safe(api.call('hideVersion'))}><I n="x" s={14} /></button>
    </div>
  )
}
