import { dollars, spendTip } from '../../shared/prices'
import { navigateGroup } from './navigation'
import { openMemory } from './SharedMemory'
import { openBrowser } from './Browser'
import { LogsPanel } from './Logs'
import { ReviewPane } from './ReviewPane'
import { ContextTab } from './ContextTab'
import { ThreadView, threadColor } from './Thread'
import { Resizer, usePanelWidth } from './resize'
import { useEffect, useRef, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { PlanCard } from './PlanCard'
import { canSteer } from '../../shared/waves'
import { estLine, fmtPct } from './Chat'
import { engineColor } from './Composer'
import { api, openSession, safe, set, useStore, useKept } from './store'
import { ChatView } from './Chat'
import { PathLabel, openFile } from './files'
import type { Plan, Session } from '../../shared/types'

function Sec({ title, count, children, defaultOpen = true, action }: { title: string; count?: number; children: React.ReactNode; defaultOpen?: boolean; action?: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="sec">
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <button type="button" className="sech" aria-expanded={open} onClick={() => setOpen(!open)}>
          <I n="chev" s={11} w={2.4} style={{ transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform .15s' }} />
          {title}
          {count !== undefined && count > 0 && <span style={{ color: 'var(--tx3)', fontWeight: 500 }}>· {count}</span>}
        </button>
        {action}
      </div>
      {open && <div style={{ padding: '2px 4px 8px' }}>{children}</div>}
    </div>
  )
}

export function Pulse({ color = 'var(--ac)' }: { color?: string }) {
  return <span className="dot pulse" style={{ background: color }} aria-label="In progress" role="img" />
}

function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}

function TaskRow({ p }: { p: Plan }) {
  const done = p.rows.filter((r) => r.status === 'done').length
  const sub = p.status === 'paused' ? 'Review wave' : p.status === 'draft' ? `Waiting for you · ${estLine(p)}` : p.status === 'running' ? (p.rows.length > 1 ? `${done} of ${p.rows.length} steps` : 'Working…') : p.resolvedAt ? 'Resolved' : p.status === 'done' ? 'Done' : p.status === 'cancelled' ? 'Stopped' : 'Problems'
  return (
    <button type="button" className="trow" onClick={() => set({ openPlanId: p.id })}>
      <span className={`dot${p.status === 'running' ? ' pulse' : ''}`} style={{ background: threadColor(p) }} />
      <span className="trow-main">
        <span className="trow-title">{p.pinned && <I n="pin" s={11} style={{ marginRight: 3, color: 'var(--tx3)' }} />}{p.title}</span>
        <span className="trow-sub">{sub}{p.remindAt ? ' · reminder set' : ''}</span>
      </span>
      <span className="trow-time">{ago(p.createdAt)}</span>
    </button>
  )
}

function Environment({ session }: { session: Session }) {
  const contextVersion = useStore((s) => s.contextVersion)
  const [ctx, setCtx] = useState<Awaited<ReturnType<typeof api.call<'projectContext'>>> | null>(null)
  const [items, setItems] = useState<{ id: string; kind: string; path: string }[]>([])
  const [over, setOver] = useState(false)
  useEffect(() => {
    void api.call('projectContext', session.projectId).then(setCtx)
    void api.call('contextItems', session.projectId).then(setItems)
  }, [session.projectId, contextVersion])
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setOver(false)
    const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
    if (paths.length) void safe(api.call('addContextPaths', session.projectId, paths)).then((r) => r && setItems(r))
  }
  const path = ctx?.project.path ?? ''
  return (
    <div className="sec" style={{ paddingTop: 8, outline: over ? '2px dashed var(--ac)' : 'none', borderRadius: 8 }} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <div className="sech" style={{ cursor: 'default' }}>Environment</div>
      <div className="erow" title="Runs on this Mac with your signed-in Claude Code and Codex"><I n="laptop" s={17} /><span className="tx">Local</span><span className="erow-r">This Mac</span></div>
      <div className="erow" title={path}><I n="folder" s={17} /><span className="tx">{path.split('/').pop()}</span>{ctx?.branch && <span className="erow-r mono">{ctx.branch}</span>}</div>
      <button type="button" className="erow" title="Add files and folders (pick several, or drop them here)" onClick={() => void safe(api.call('addContext', session.projectId)).then((r) => r && setItems(r))}>
        <I n="plus" s={17} /><span className="tx">Files and folders{items.length ? <span style={{ color: 'var(--tx3)' }}> · {items.length}</span> : null}</span><span className="erow-r">Add</span>
      </button>
      {items.map((i) => (
        <div key={i.id} style={{ paddingLeft: 26 }}>
          <PathLabel path={i.path} root={path} isDir={i.kind === 'folder'} right={<button type="button" className="ib pcopy" style={{ opacity: 1 }} aria-label={`Remove ${i.path}`} title="Remove" onClick={(e) => { e.stopPropagation(); void safe(api.call('unpin', i.id)).then(() => setItems(items.filter((x) => x.id !== i.id))) }}><I n="x" s={14} /></button>} />
        </div>
      ))}
      <OutputRow session={session} />
      <Instructions key={session.projectId} session={session} />
      <button className="erow" onClick={() => openMemory(session.id)}><I n="brain" s={17} /><span className="tx">Memory</span><span className="erow-r">Shared</span></button>
      {ctx?.memory.length ? (
        ctx.memory.map((m) => (
          <button key={m.name} type="button" className="erow" onClick={() => openFile(`${path}/${m.name}`)}>
            <I n="brain" s={17} /><span className="tx">{m.name}</span><span className="erow-r">{m.name === 'CLAUDE.md' ? 'Claude Code' : 'Codex'}</span>
          </button>
        ))
      ) : null}
    </div>
  )
}

function ContextSec({ session }: { session: Session; tick: number }) {
  return <ConnectorsRow session={session} />
}

function UsageDetails({ session }: { session: Session }) {
  const tick = useStore((s) => s.messages[session.id])
  const plans = useStore((s) => s.plans[session.id])
  const [stats, setStats] = useState<Awaited<ReturnType<typeof api.call<'sessionStats'>>> | null>(null)
  const engines = useStore((s) => s.engines)
  useEffect(() => {
    let current = true
    void safe(api.call('sessionStats', session.id)).then((r) => { if (current) setStats(r) })
    return () => { current = false }
  }, [session.id, tick, plans, session.status])
  return (
    <>
      {stats?.usage.length === 0 && <div style={{ fontSize: 12, color: 'var(--tx3)' }}>Nothing used in this chat yet.</div>}
      {stats?.usage.map((u) => (
        <div key={u.engine} className="it" title={stats.spend[u.engine] && `${dollars(stats.spend[u.engine])}\n${spendTip(stats.spend[u.engine])}`}>
          <span className="dot" style={{ background: engineColor(u.engine) }} />
          <span style={{ flexGrow: 1 }}>This chat on {u.engine === 'claude' ? 'Claude' : 'Codex'}</span>
          <span style={{ fontSize: 12, color: 'var(--tx2)' }}>{u.percent > 0 && u.percent < 0.1 ? '' : '≈'}{fmtPct(u.percent)}% of 5-hour</span>
        </div>
      ))}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
        {engines.filter((e) => e.signedIn).map((e) => {
          const w = [...e.windows].sort((a, b) => b.usedPercent - a.usedPercent)[0]
          const left = w ? Math.max(0, 100 - w.usedPercent) : 100
          return (
            <div key={e.engine}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--tx3)' }}>
                <span>{e.engine === 'claude' ? 'Claude' : 'Codex'} {w?.label ?? 'plan'}{w && !w.exact ? ' ≈' : ''}</span>
                <span>{e.state === 'exhausted' ? 'At limit' : w ? `${Math.round(left)}% left` : 'No reading yet'}{w?.resetsAt ? ` · resets ${new Date(w.resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</span>
              </div>
              {w && <div className="bar"><i style={{ width: `${left}%`, background: engineColor(e.engine) }} /></div>}
              {e.windows.filter((other) => other !== w).map((w2) => (
                <div key={w2.label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--tx3)', marginTop: 3 }}>
                  <span>{w2.label}{w2.exact ? '' : ' ≈'}</span>
                  <span>{Math.max(0, Math.round(100 - w2.usedPercent))}% left</span>
                </div>
              ))}
              {e.credits && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--tx3)', marginTop: 3 }}><span>{e.credits.label}</span><span>{e.credits.detail}</span></div>}
            </div>
          )
        })}
      </div>
    </>
  )
}

function ProjectThreads({ session }: { session: Session }) {
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id)
  const [draft, setDraft] = useKept(`new-thread:${session.id}`, '')
  const newRef = useRef<HTMLInputElement>(null)
  const newThread = useStore((s) => s.newThreadTick)
  useEffect(() => { if (newThread) newRef.current?.focus() }, [newThread])
  const needs = plans.filter((p) => !p.resolvedAt && (p.status === 'paused' || p.status === 'draft' || (p.status === 'running' && approvals.some((a) => a.subtaskId?.startsWith(`${p.id}/`))))).reverse()
  const pinned = plans.filter((p) => p.pinned && !p.resolvedAt && !needs.includes(p)).reverse()
  const active = plans.filter((p) => !p.pinned && !p.resolvedAt && !needs.includes(p)).reverse()
  const resolved = plans.filter((p) => p.resolvedAt).reverse()
  const start = () => {
    const t = draft.trim()
    if (!t) return
    void safe(api.call('send', session.id, t, [], undefined, null, [], { newThread: true }))
    setDraft('')
  }
  return (
    <div className="threads">
      <div className="thread-new card">
        <I n="plus" s={14} />
        <input ref={newRef} aria-label="Start a new thread" placeholder="Start a new thread…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) start() }} />
      </div>
      {!plans.length && <div className="empty" style={{ padding: '16px 8px' }}>Tasks you start here, or ask for in the project chat, run as threads.</div>}
      {needs.length > 0 && <Sec title="Needs you" count={needs.length}>{needs.map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {pinned.length > 0 && <Sec title="Pinned" count={pinned.length}>{pinned.map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {active.length > 0 && <Sec title="Threads" count={active.length}>{active.slice(0, 50).map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      {resolved.length > 0 && <Sec title="Resolved" count={resolved.length} defaultOpen={false}>{resolved.slice(0, 50).map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
      <EarlierSessions projectId={session.projectId} />
    </div>
  )
}

function EarlierSessions({ projectId }: { projectId: string | null }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof api.call<'externalSessions'>>>>([])
  useEffect(() => void api.call('externalSessions', projectId).then(setList).catch(() => setList([])), [projectId])
  if (!list.length) return null
  return (
    <Sec title="Earlier in Claude Code and Codex" count={list.length} defaultOpen={false}>
      {list.slice(0, 20).map((e) => (
        <button key={e.nativeId} type="button" className="si" title="Continue in Thunder" onClick={async () => { const s = await safe(api.call('importSession', { engine: e.engine, nativeId: e.nativeId, title: e.title }, projectId)); if (s) await openSession(s.id) }}>
          <span className="dot" style={{ background: engineColor(e.engine) }} />
          <span className="tx">{e.title}</span>
          <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{new Date(e.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
        </button>
      ))}
    </Sec>
  )
}

function ThreadDetail({ session, bare }: { session: Session; bare?: boolean }) {
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const openPlanId = useStore((s) => s.openPlanId)
  const open = plans.find((p) => p.id === openPlanId)
  if (!open) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {!bare && <button type="button" className="ib" title="Back" aria-label="Back" onClick={() => set({ openPlanId: null })}><I n="back" s={16} /></button>}
        <span style={{ fontWeight: 600, flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{open.title}</span>
        <span className="pill">v{open.version}</span>
      </div>
      <PlanCard plan={open} session={session} />
      {(canSteer(open) || open.status === 'running' && !open.rows.some((r) => r.role)) && <Steer key={open.id} plan={open} />}
    </div>
  )
}

function Steer({ plan }: { plan: Plan }) {
  const [t, setT] = useKept(`steer:${plan.id}`, '')
  const running = plan.status === 'running'
  // A thread with one step takes the message now and reads it when it is free. A plan has to finish first.
  const busy = running && plan.rows.length > 1
  const send = () => {
    if (!t.trim() || busy) return
    void safe(api.call('steerThread', plan.id, t.trim()))
    setT('')
  }
  return <>
    <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 6px 6px 12px', borderRadius: 12 }}>
      <input aria-label="Steer this thread" placeholder={running && !busy ? 'Line up what’s next…' : 'Follow up in this thread…'} value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} style={{ flexGrow: 1, border: 0, outline: 'none', background: 'none', fontSize: 13.5 }} />
      <button type="button" className="ib" style={{ background: t.trim() && !busy ? 'var(--sendb)' : 'var(--hv2)', color: t.trim() && !busy ? 'var(--sendf)' : 'var(--tx3)', width: 30, height: 30 }} aria-label="Send to thread" disabled={!t.trim() || busy} onClick={send}><I n="send" s={15} /></button>
    </div>
    {busy ? <span className="why-off">You can send this when all steps are done.</span> : !!plan.queued?.length && <span className="why-off">{plan.queued.length === 1 ? 'Your message goes' : `${plan.queued.length} messages go`} when this is done.</span>}
  </>
}

function RemoteRow({ session }: { session: Session }) {
  const st = useStore((s) => s.remote[session.id])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void api.call('remoteState', session.id).then((r) => set((s) => ({ remote: { ...s.remote, [session.id]: r } })))
  }, [session.id])
  const on = !!st?.running
  return (
    <>
      <div className="erow" title="Control this folder from claude.ai/code or the Claude app, through Claude Code's Remote Control">
        <I n="monitor" s={17} />
        <span className="tx">Remote Control</span>
        <label className="sw" aria-label="Remote Control">
          <input type="checkbox" checked={on} disabled={busy} onChange={async (e) => { setBusy(true); try { const r = await api.call('setRemote', session.id, e.target.checked); set((s) => ({ remote: { ...s.remote, [session.id]: r } })) } catch (err) { set((s) => ({ remote: { ...s.remote, [session.id]: { key: session.id, running: false, url: null, output: '', error: (err as Error).message, question: null } } })) } setBusy(false) }} />
          <span className="tr"><span className="kn" /></span>
        </label>
      </div>
      {on && st?.question && (
        <div style={{ fontSize: 12.5, color: 'var(--tx2)', padding: '0 4px 8px 33px', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          <span>Claude Code asks: {st.question} Your other devices can then control sessions in this folder.</span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('answerRemote', session.id, false))}>No</button>
            <button type="button" className="btn pr" style={{ height: 26 }} onClick={() => void safe(api.call('answerRemote', session.id, true))}>Enable</button>
          </span>
        </div>
      )}
      {on && !st?.question && (
        <div style={{ fontSize: 12, color: 'var(--tx3)', padding: '0 4px 6px 33px', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="dot" style={{ background: st?.connected ? 'var(--ok)' : 'var(--wn)' }} />
          {st?.connected ? 'Connected.' : 'Connecting…'}
          {st?.url && <a href={st.url} onClick={(e) => { e.preventDefault(); void api.call('openExternal', st.url!) }}>Open in claude.ai</a>}
        </div>
      )}
      {!on && st?.error && (
        <div style={{ fontSize: 12, color: 'var(--bd)', padding: '0 4px 6px 33px', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          {/not trusted/i.test(st.error) ? 'Claude Code needs you to trust this folder once. In Terminal, run claude here and accept, then turn this on again.' : st.error}
          {/not trusted/i.test(st.error) && <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => set({ terming: true })}>Open a terminal</button>}
          {/home folder/i.test(st.error) && <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('pickChatFolder', session.id)).then((p) => p && set((s) => ({ remote: { ...s.remote, [session.id]: { ...s.remote[session.id], error: null } } })))}>Change folder</button>}
        </div>
      )}
    </>
  )
}

function ChatContextItems({ session }: { session: Session }) {
  const key = `chat:${session.id}`
  const [items, setItems] = useState<{ id: string; kind: string; path: string }[]>([])
  const [over, setOver] = useState(false)
  const contextVersion = useStore((s) => s.contextVersion)
  useEffect(() => void api.call('contextItems', key).then(setItems), [key, contextVersion])
  return (
    <div
      style={{ outline: over ? '2px dashed var(--ac)' : 'none', borderRadius: 8 }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
        if (paths.length) void safe(api.call('addContextPaths', key, paths)).then((r) => r && setItems(r))
      }}
    >
      <button type="button" className="erow" title="Add files and folders (you can pick several, or drop them here)" onClick={() => void safe(api.call('addContext', key)).then((r) => r && setItems(r))}>
        <I n="plus" s={17} /><span className="tx">Files and folders{items.length ? <span style={{ color: 'var(--tx3)' }}> · {items.length}</span> : null}</span><span className="erow-r">Add</span>
      </button>
      {items.map((i) => (
        <div key={i.id} style={{ paddingLeft: 26 }}>
          <PathLabel path={i.path} isDir={i.kind === 'folder'} right={<button type="button" className="ib pcopy" style={{ opacity: 1 }} aria-label={`Remove ${i.path}`} title="Remove" onClick={(e) => { e.stopPropagation(); void safe(api.call('unpin', i.id)).then(() => setItems(items.filter((x) => x.id !== i.id))) }}><I n="x" s={14} /></button>} />
        </div>
      ))}
    </div>
  )
}

function Instructions({ session }: { session: Session }) {
  const project = session.projectId
  const name = useStore((s) => s.projects.find((p) => p.id === project)?.name)
  const [saved, setSaved] = useState<string | null>(null)
  // Undefined until something is typed. Closing keeps it; Cancel forgets it.
  const [typed, setTyped] = useKept<string | undefined>(`instructions:${project ?? session.id}`, undefined)
  const draft = typed ?? saved ?? ''
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const read = () => safe(project ? api.call('instructions', project) : api.call('chatInstructions', session.id)).then((now) => { setSaved(now); return now })
  useEffect(() => void read(), [project, session.id])
  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      if (project) await api.call('setInstructions', project, draft)
      else await api.call('setChatInstructions', session.id, draft)
      setSaved(draft)
      setTyped((now) => now === draft ? undefined : now)
      dialog.current?.close()
    } catch (e) { setError((e as Error).message) }
    finally { setSaving(false) }
  }
  return <>
    <button type="button" className="erow" aria-haspopup="dialog" onClick={async () => {
      // Not read yet, or it could not be read: try again before editing over it.
      if (saved === null && await read() === null) return
      setError('')
      dialog.current?.showModal()
      dialog.current?.querySelector('textarea')?.focus()
    }}>
      <I n="note" s={17} /><span className="tx">Instructions{saved && <span style={{ color: 'var(--tx3)' }}> · {saved.slice(0, 40)}</span>}</span><span className="erow-r">{saved ? 'Edit' : 'Add'}</span>
    </button>
    <dialog ref={dialog} className="instructions-dialog" aria-label="Instructions" onKeyDown={(e) => {
      e.stopPropagation()
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void save()
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 17 }}>{project ? 'Project instructions' : 'Chat instructions'}</strong>
        <button className="ib" aria-label="Close instructions" onClick={() => dialog.current?.close()}><I n="x" /></button>
      </div>
      <p style={{ color: 'var(--tx2)', margin: '4px 0 14px' }}>{project ? `Applies to every chat and thread in ${name}.` : 'Applies to this chat and its side chats.'}</p>
      <textarea aria-label="Instructions" className="inp" value={draft} onChange={(e) => setTyped(e.target.value)} placeholder="How should Thunder work on your requests?" />
      {error && <div role="alert">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <button className="btn gh" onClick={() => { setTyped(undefined); dialog.current?.close() }}>Cancel</button>
        <button className="btn pr" disabled={saving} onClick={() => void save()}>Save</button>
      </div>
    </dialog>
  </>
}

function ChatFolderRow({ session }: { session: Session }) {
  const [folder, setFolder] = useState('')
  const version = useStore((s) => s.contextVersion)
  useEffect(() => {
    let current = true
    void safe(api.call('chatFolder', session.id)).then((path) => { if (current && path) setFolder(path) })
    return () => { current = false }
  }, [session.id, version])
  return <button type="button" className="erow" title={`${folder.replace(/^\/Users\/[^/]+/, '~')}\nOn this Mac. Press to change it.`} onClick={() => void safe(api.call('pickChatFolder', session.id)).then((p) => p && setFolder(p))}>
    <I n="folder" s={17} /><span className="tx">{folder.split('/').filter(Boolean).pop() ?? '~'}</span><span className="erow-r">Change</span>
  </button>
}

function ConnectorsRow({ session, calm }: { session: Session; calm?: boolean }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.call<'connectorStatus'>>> | null>(null)
  useEffect(() => void api.call('connectorStatus', session.projectId, false).then(setRows).catch(() => {}), [session.projectId])
  const on = (rows ?? []).filter((r) => r.claude.state === 'connected' || r.codex.state === 'connected')
  return (
    <div className={calm ? undefined : 'sec'}>
      <button type="button" className="erow" style={calm ? undefined : { fontWeight: 600, color: 'var(--tx)' }} title={on.map((r) => r.label).join(', ')} onClick={() => set({ settingsOpen: true, settingsTab: 'connectors' })}>
        {calm && <I n="plug" s={17} />}<span className="tx">Connectors {!calm && <I n="chevr" s={14} style={{ verticalAlign: -2 }} />}</span>
        <span className="erow-r" style={{ fontWeight: 400, display: 'inline-flex', gap: 3, alignItems: 'center' }}>{rows ? (on.length ? <>{on.slice(0, on.length > 4 ? 3 : 4).map((r) => <ConnectorIcon key={r.id} name={r.id} size={16} />)}{on.length > 4 ? ` +${on.length - 3}` : ''}</> : 'None') : '…'}</span>
      </button>
    </div>
  )
}

function Outputs({ session, tick, calm }: { session: Session; tick: number; calm?: boolean }) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof api.call<'chatOutputs'>>>>([])
  const [more, setMore] = useState(false)
  useEffect(() => void api.call('chatOutputs', session.id).then(setItems), [session.id, tick])
  const shown = more ? items : items.slice(0, 4)
  return (
    <div className={calm ? undefined : 'sec'}>
      {calm ? <h3>Outputs</h3> : <div className="sech" style={{ cursor: 'default' }}>Outputs</div>}
      {items.length === 0 && (calm ? <p className="calm-none">Files it makes land here</p> : <div style={{ fontSize: 12.5, color: 'var(--tx3)', padding: '0 4px 6px' }}>Files and pull requests from this chat show up here.</div>)}
      {shown.map((o) => (
        o.kind === 'file' ? (
          <PathLabel key={o.target} path={o.target} right={<span className="erow-r">File</span>} />
        ) : (
          <button key={o.target} type="button" className="erow" title={o.target} onClick={() => void api.call('openExternal', o.target)}>
            <I n="pr" s={17} /><span className="tx">{o.label}</span><span className="erow-r">Pull request</span>
          </button>
        )
      ))}
      {items.length > 4 && <button type="button" className="erow" style={{ color: 'var(--tx3)' }} onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}
    </div>
  )
}

type View = 'home' | 'side' | 'task' | 'review' | 'logs' | 'usage'
const VIEW: Record<Exclude<View, 'home'>, string> = { side: 'Side chat', task: 'Task', review: 'Review', logs: 'Logs', usage: 'Usage' }

// The side of a plain chat: what came out, what it can use, what it knows. Anything else opens in its place.
function ChatPane({ session }: { session: Session }) {
  const [width, setWidth] = usePanelWidth('chat-pane', 288)
  const [sideWidth, setSideWidth] = usePanelWidth('chat-pane-open', 380)
  const pane = useStore((s) => s.pane)
  const sideId = useStore((s) => s.sideChat[session.id] ?? null)
  const side = useStore((s) => s.sessions.find((x) => x.id === sideId))
  const sideQuotes = useStore((s) => sideId ? s.quote[sideId] : undefined)
  const openPlanId = useStore((s) => s.openPlanId)
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const msgCount = useStore((s) => (s.messages[session.id] ?? []).length)
  const [view, setView] = useState<View>('home')
  const [wide, setWide] = useState(false)
  useEffect(() => { if (sideId) setView('side') }, [sideId, sideQuotes])
  useEffect(() => { setView((v) => openPlanId ? 'task' : v === 'task' ? 'home' : v) }, [openPlanId])
  if (!pane) return null
  const cur: View = view === 'side' && !side || view === 'task' && !plans.some((p) => p.id === openPlanId) ? 'home' : view
  const back = () => { setView('home'); setWide(false); set({ openPlanId: null }) }
  const tick = msgCount + plans.filter((p) => p.status === 'done').length + (session.status === 'idle' ? 1 : 0)
  const open = plans.filter((p) => ['running', 'draft', 'paused'].includes(p.status)).reverse()
  const finished = plans.filter((p) => !open.includes(p)).reverse()
  const home = cur === 'home'
  const [w, setW] = home ? [width, setWidth] : [sideWidth, setSideWidth]
  const row = (id: Exclude<View, 'home'>, icon: string, detail?: React.ReactNode) => <button type="button" className="erow" onClick={() => setView(id)}><I n={icon} s={17} /><span className="tx">{VIEW[id]}</span>{detail}</button>
  return (
    <aside className="pane calm" aria-label="Chat panel" style={{ width: wide && !home ? Math.min(window.innerWidth * 0.62, 1100) : w }}>
      {home ? <button type="button" className="ib calm-x nodrag" title="Close pane" aria-label="Close pane" onClick={() => set({ pane: null })}><I n="x" s={14} /></button> : <header className="drag">
        <button type="button" className="ib nodrag" title="Back" aria-label="Back to the panel" onClick={back}><I n="back" s={17} /></button>
        <b>{VIEW[cur]}</b>
        {cur === 'side' && side && side.status !== 'idle' && <span className="dot pulse" style={{ background: 'var(--ac)' }} />}
        {cur === 'side' && <button type="button" className="ib nodrag" title="Close side chat" aria-label="Close side chat" onClick={() => { set((s) => ({ sideChat: { ...s.sideChat, [session.id]: null } })); back() }}><I n="x" s={14} /></button>}
        <button type="button" className="ib nodrag" title={wide ? 'Collapse' : 'Expand'} aria-label={wide ? 'Collapse pane' : 'Expand pane'} aria-pressed={wide} onClick={() => setWide(!wide)}><I n={wide ? 'shrink' : 'expand'} s={15} /></button>
      </header>}
      {cur === 'side' && side ? <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}><ChatView key={side.id} session={side} compact /></div>
        : cur === 'review' ? <ReviewPane key={session.id} session={session} />
          : cur !== 'home' ? <div className="scroll calm-body">{cur === 'task' ? <ThreadDetail session={session} bare /> : cur === 'logs' ? <LogsPanel session={session} /> : <UsageDetails session={session} />}</div>
            : <div className="scroll calm-body">
              <Outputs session={session} tick={tick} calm />
              <OutputRow session={session} />
              {open.length > 0 && <Sec title="Tasks" count={open.length}>{open.map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
              {finished.length > 0 && <Sec title="Finished tasks" count={finished.length} defaultOpen={false}>{finished.slice(0, 20).map((p) => <TaskRow key={p.id} p={p} />)}</Sec>}
              <h3>Can use</h3>
              <button type="button" className="erow" onClick={() => openBrowser()}><I n="browser" s={17} /><span className="tx">Browser</span></button>
              <ChatFolderRow session={session} />
              <ChatContextItems session={session} />
              <ConnectorsRow session={session} calm />
              {!session.title.startsWith('Dia · ') && <button type="button" className="erow" onClick={() => set({ terming: true })}><I n="terminal" s={17} /><span className="tx">Terminal</span><span className="erow-r" aria-hidden="true">⌃`</span></button>}
              <RemoteRow session={session} />
              <h3>Knows</h3>
              <Instructions key={session.id} session={session} />
              <button type="button" className="erow" title="Shared by every chat and both providers" onClick={() => openMemory(session.id)}><I n="brain" s={17} /><span className="tx">Memory</span><span className="erow-r" aria-hidden="true">Shared</span></button>
              <h3>Look back</h3>
              {side && row('side', 'threads')}
              {row('review', 'pr')}
              {row('logs', 'logs')}
              {row('usage', 'gauge')}
            </div>}
      <Resizer side="left" label="Resize right panel" width={w} setWidth={setW} min={home ? 250 : 300} max={() => Math.min(760, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 600 : 0))} def={home ? 288 : 380} />
    </aside>
  )
}

export function Pane({ session }: { session: Session }) {
  return session.projectId ? <ProjectPane session={session} /> : <ChatPane session={session} />
}

function ProjectPane({ session }: { session: Session }) {
  const [pnw, setPnw] = usePanelWidth('pane', 380)
  const pane = useStore((s) => s.pane)
  const sideId = useStore((s) => s.sideChat[session.id] ?? null)
  const side = useStore((s) => s.sessions.find((x) => x.id === sideId))
  const openPlanId = useStore((s) => s.openPlanId)
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const needCount = useStore((s) => s.approvals.filter((a) => a.sessionId === session.id && a.subtaskId).length) + plans.filter((p) => ['draft', 'paused'].includes(p.status)).length
  const sideQuotes = useStore((s) => sideId ? s.quote[sideId] : undefined)
  const [tab, setTab] = useState<'threads' | 'context' | 'logs' | 'review' | 'side'>('threads')
  useEffect(() => {
    if (sideId) setTab('side')
  }, [sideId, sideQuotes])
  useEffect(() => {
    if (openPlanId) setTab('threads')
  }, [openPlanId])
  useEffect(() => {
    setTab('threads')
  }, [session.id])
  const [wide, setWide] = useState(false)
  if (!pane) return null
  const cur = tab === 'side' && !side ? ('threads') : tab
  const usageSession = cur === 'side' && side ? side : session
  const activeCount = plans.filter((p) => !p.resolvedAt && (['running', 'draft', 'paused'].includes(p.status))).length
  const showDetail = !!openPlanId && plans.some((p) => p.id === openPlanId) && cur !== 'side'
  const openPlan = plans.find((p) => p.id === openPlanId)
  const tabs: { id: typeof tab; label: string; icon: string; badge?: number; count?: number }[] = [{ id: 'threads', label: 'Threads', icon: 'threads', badge: needCount, count: activeCount }, { id: 'context', label: 'Context', icon: 'ctx' }, { id: 'review', label: 'Review', icon: 'pr' }, { id: 'logs', label: 'Logs', icon: 'logs' }]
  return (
    <aside className="rise pane" style={{ width: wide ? Math.min(window.innerWidth * 0.62, 1100) : pnw, maxWidth: '92vw', flexShrink: 0, borderLeft: '1px solid var(--ln)', display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>
      <div className="drag" style={{ height: 48, display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px', flexShrink: 0 }}>
        <div className="pane-tabs nodrag" role="tablist" onKeyDown={navigateGroup} aria-label="Pane">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" title={t.label} aria-label={t.label} aria-selected={cur === t.id} tabIndex={cur === t.id ? 0 : -1} className={`tabi nodrag ${cur === t.id ? 'on' : ''}`} onClick={() => { setTab(t.id); set({ openPlanId: null }) }}>
            <I n={t.icon} s={16} /><span>{t.label}</span>{t.count ? <span className="tab-count" style={t.badge ? { background: 'var(--wn)' } : undefined}>{t.count}</span> : t.badge ? <span className="dot" style={{ background: 'var(--wn)' }} /> : null}
          </button>
        ))}
        {side && (
          <button type="button" title="Side chat" aria-label="Side chat" role="tab" aria-selected={cur === 'side'} tabIndex={cur === 'side' ? 0 : -1} className={`tabi ${cur === 'side' ? 'on' : ''}`} onClick={() => setTab('side')}><I n="quote" s={16} /><span>Side chat</span>{side.status !== 'idle' && <span className="dot pulse" style={{ background: 'var(--ac)' }} />}</button>
        )}
        </div>
        {side && <button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title="Close side chat" aria-label="Close side chat" onClick={() => { set((s) => ({ sideChat: { ...s.sideChat, [session.id]: null } })); setTab('threads') }}><I n="x" s={14} /></button>}
        {<button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title="New thread" aria-label="New thread" onClick={() => { setTab('threads'); set((st) => ({ openPlanId: null, newThreadTick: (st.newThreadTick ?? 0) + 1 })) }}><I n="plus" s={16} /></button>}
        <button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title={wide ? 'Collapse' : 'Expand'} aria-label={wide ? 'Collapse pane' : 'Expand pane'} aria-pressed={wide} onClick={() => setWide(!wide)}><I n={wide ? 'shrink' : 'expand'} s={15} /></button>
        <button type="button" className="ib nodrag" style={{ minWidth: 28, height: 28 }} title="Close pane" aria-label="Close pane" onClick={() => set({ pane: null })}><I n="close" s={16} /></button>
      </div>
      {cur === 'side' && side ? (
        <div style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <ChatView key={side.id} session={side} compact />
        </div>
      ) : cur === 'review' ? (
        <ReviewPane key={session.id} session={session} />
      ) : showDetail && cur === 'threads' && openPlan ? (
        <ThreadView key={openPlan.id} session={session} plan={openPlan} />
      ) : (
        <div className="scroll" style={{ flexGrow: 1, minHeight: 0, padding: '0 12px 16px' }}>
          {showDetail ? <ThreadDetail session={session} /> : cur === 'threads' ? <ProjectThreads session={session} /> : cur === 'logs' ? <LogsPanel session={session} /> : <><ContextTab session={session} /><Sec title="Environment" defaultOpen={false}><Environment session={session} /><ContextSec session={session} tick={0} /></Sec></>}
        </div>
      )}
      {!(showDetail && cur === 'threads') && (
        <footer className="usage-dock scroll">
          <Sec title="Usage" defaultOpen={false}>
            <UsageDetails key={usageSession.id} session={usageSession} />
          </Sec>
        </footer>
      )}
      <Resizer side="left" label="Resize right panel" width={pnw} setWidth={setPnw} min={300} max={() => Math.min(760, window.innerWidth * 0.92 - (window.innerWidth >= 1180 ? 600 : 0))} def={380} />
    </aside>
  )
}

function OutputRow({ session }: { session: Session }) {
  const [out, setOut] = useState<{ path: string; isDefault: boolean } | null>(null)
  useEffect(() => { void api.call('outputFolder', session.id).then(setOut).catch(() => {}) }, [session.id, session.projectId])
  if (!out) return null
  const short = out.path.replace(/^\/Users\/[^/]+/, '~')
  return (
    <div className="erow out-row" title={`Generated files are saved here${out.isDefault ? ' (default)' : ''}: ${short}`}>
      <I n="archive" s={17} />
      <button type="button" className="tx out-name" onClick={() => void safe(api.call('setOutputFolder', session.id, 'pick')).then((r) => r && setOut(r))}>
        Output <span style={{ color: 'var(--tx3)' }}>· {short.split('/').slice(-2).join('/')}</span>
      </button>
      <span className="out-acts">
        <button type="button" className="ib sm" title="Show in Finder" aria-label="Show output folder in Finder" onClick={() => void safe(api.call('reveal', out.path))}><I n="folder" s={13} /></button>
        {!out.isDefault && <button type="button" className="ib sm" title="Reset to default" aria-label="Reset output folder" onClick={() => void safe(api.call('setOutputFolder', session.id, 'reset')).then((r) => r && setOut(r))}><I n="refresh" s={13} /></button>}
        <button type="button" className="erow-r out-change" onClick={() => void safe(api.call('setOutputFolder', session.id, 'pick')).then((r) => r && setOut(r))}>Change</button>
      </span>
    </div>
  )
}
