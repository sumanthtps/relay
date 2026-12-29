import { RuleIdeas } from './RuleIdeas'
import { RepoSafety } from './RepoRisks'
import { Modal } from './Modal'
import './project-settings.css'
import { Fragment, useEffect, useState } from 'react'
import { ConnectorIcon, I } from './icons'
import { Dropdown } from './Dropdown'
import { H, Row, Seg, Toggle, modelOptions } from './Settings'
import { api, getState, safe, set, toast, useStore } from './store'
import { openFile } from './files'
import type { Effort, OrchestratorMode, PermMode } from '../../shared/types'
import { CHECK_KINDS, CHECK_NAMES, type CheckCommand } from '../../shared/checks'
import { localModelInfo } from '../../shared/localModels'

type Meta = Awaited<ReturnType<typeof api.call<'projectMeta'>>>

const COLORS = ['', '#6E7BF2', '#E3A17A', '#4FB286', '#D9677A', '#C9A227', '#8E7CC3', '#4AA3C9']
const ICONS = ['', '📁', '🚀', '🧪', '📊', '🛠️', '📚', '🎯', '💡', '🧠']
const NAV = [
  { id: 'general', label: 'General', icon: 'folder' },
  { id: 'instructions', label: 'Instructions', icon: 'doc' },
  { id: 'folders', label: 'Folders and output', icon: 'archive' },
  { id: 'defaults', label: 'New threads', icon: 'sliders' },
  { id: 'checks', label: 'Checks', icon: 'check' },
  { id: 'connectors', label: 'Connectors', icon: 'plug' },
  { id: 'memory', label: 'Memory', icon: 'brain' },
  { id: 'danger', label: 'Archive and delete', icon: 'trash' }
] as const

export function ProjectIcon({ projectId, size = 26 }: { projectId: string; size?: number }) {
  const meta = useStore((s) => s.projectMeta[projectId])
  useEffect(() => { if (!meta) void api.call('projectMeta', projectId).then((m) => set((s) => ({ projectMeta: { ...s.projectMeta, [projectId]: m } }))) }, [projectId, meta])
  const color = meta?.color || 'var(--ac)'
  return (
    <span className="bi" style={{ background: meta?.color ? `${meta.color}26` : 'var(--acb)', color, width: size, height: size, fontSize: size * 0.55 }} aria-hidden="true">
      {meta?.icon ? meta.icon : <I n="folder" s={size * 0.58} />}
    </span>
  )
}

export function ProjectSettings() {
  const projectId = useStore((s) => s.projectSettings)
  const project = useStore((s) => s.projects.find((p) => p.id === s.projectSettings))
  const catalog = useStore((s) => s.catalog)
  const localModels = useStore((s) => s.localModels)
  const [tab, setTab] = useState<(typeof NAV)[number]['id']>('general')
  const [meta, setMeta] = useState<Meta | null>(null)
  const [name, setName] = useState('')
  const [instr, setInstr] = useState('')
  const [items, setItems] = useState<{ id: string; kind: string; path: string }[]>([])
  const [out, setOut] = useState<{ path: string; isDefault: boolean } | null>(null)
  const [conns, setConns] = useState<Awaited<ReturnType<typeof api.call<'connectorStatus'>>>>([])
  const session = useStore((s) => s.sessions.find((x) => x.projectId === s.projectSettings && !x.parentId))
  useEffect(() => {
    if (!projectId) return
    setTab((getState().projectSettingsTab as any) ?? 'general')
    set({ projectSettingsTab: undefined })
    void safe(api.call('projectMeta', projectId)).then((m) => { if (m) setMeta(m); else if (getState().projectSettings === projectId) set({ projectSettings: null }) })
    void api.call('instructions', projectId).then(setInstr)
    void api.call('contextItems', projectId).then(setItems)
    void api.call('connectorStatus', projectId, false).then(setConns).catch(() => {})
    if (session) void api.call('outputFolder', session.id).then(setOut)
    setName(project?.name ?? '')
  }, [projectId])
  if (!projectId || !project || !meta) return null
  const save = async (patch: Partial<Meta>) => {
    const m = await safe(api.call('setProjectMeta', projectId, patch))
    if (m) { setMeta(m); set((s) => ({ projectMeta: { ...s.projectMeta, [projectId]: m } })) }
  }
  const repos = async (change: Promise<Meta | null>) => {
    const m = await safe(change)
    if (m) { setMeta(m); set((s) => ({ projectMeta: { ...s.projectMeta, [projectId]: m } })) }
  }
  const close = () => set({ projectSettings: null })
  const d = meta.defaults
  const on = conns.filter((c) => c.claude.state === 'connected' || c.codex.state === 'connected')
  return (
    <Modal label={`${project.name} settings`} close={close}>
      <div className="settings-dlg proj-dlg rise" style={{ maxWidth: 900, height: 'min(640px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="settings-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><ProjectIcon projectId={projectId} size={24} />{project.name} settings</span><button type="button" className="ib" aria-label="Close" onClick={close}><I n="x" s={16} /></button></div>
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <nav className="settings-nav" aria-label="Project settings sections">
            {NAV.map((n) => <button key={n.id} type="button" className={`si ${tab === n.id ? 'on' : ''}`} aria-current={tab === n.id} onClick={() => setTab(n.id)}><I n={n.icon} /><span className="tx">{n.label}</span></button>)}
          </nav>
          <div className="settings-body scroll">
            {tab === 'general' && <>
              <H>General</H>
              <Row label="Name"><input className="inp" style={{ width: 240 }} value={name} aria-label="Project name" onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name !== project.name) void safe(api.call('updateProject', projectId, { name: name.trim() })).then(() => set((s) => ({ projects: s.projects.map((p) => (p.id === projectId ? { ...p, name: name.trim() } : p)) }))) }} /></Row>
              <Row label="Icon"><div className="pick-row">{ICONS.map((i) => <button key={i || 'none'} type="button" className={`pick ${meta.icon === i ? 'on' : ''}`} aria-label={i ? `Icon ${i}` : 'Default icon'} onClick={() => void save({ icon: i })}>{i || <I n="folder" s={14} />}</button>)}</div></Row>
              <Row label="Color"><div className="pick-row">{COLORS.map((c) => <button key={c || 'none'} type="button" className={`pick ${meta.color === c ? 'on' : ''}`} aria-label={c ? `Color ${c}` : 'Default color'} onClick={() => void save({ color: c })}><span className="dot" style={{ width: 12, height: 12, background: c || 'var(--ac)' }} /></button>)}</div></Row>
              <Row label="Pinned in the sidebar"><Toggle label="Pin project" on={project.pinned} onChange={(v) => void safe(api.call('updateProject', projectId, { pinned: v })).then(() => set((s) => ({ projects: s.projects.map((p) => (p.id === projectId ? { ...p, pinned: v } : p)) })))} /></Row>
            </>}
            {tab === 'instructions' && <>
              <H>Instructions</H>
              <div className="srow-d" style={{ marginBottom: 8 }}>One set of rules for Claude and Codex. Added to every chat and thread here, after your global instructions.</div>
              <textarea className="inp" aria-label="Project instructions" style={{ width: '100%', minHeight: 260, padding: 10, fontFamily: 'var(--font)', lineHeight: 1.5 }} value={instr} onChange={(e) => setInstr(e.target.value)} onBlur={() => void safe(api.call('setInstructions', projectId, instr)).then(() => toast('Instructions saved'))} />
              <RuleIdeas projectId={projectId} onAdd={setInstr} />
            </>}
            {tab === 'folders' && <>
              <H>Folders and output</H>
              <Row label="Working folder" hint={project.path.replace(/^\/Users\/[^/]+/, '~')}><button type="button" className="btn sm" onClick={() => void api.call('revealPath', project.path)}>Show in Finder</button></Row>
              {(meta.repos ?? []).map((r) => <Row key={r.name} label={r.name} hint={`Repository · ${r.path.replace(/^\/Users\/[^/]+/, '~')}`}><button type="button" className="ib sm" title="Remove from this project" aria-label={`Remove repository ${r.name}`} onClick={() => void repos(api.call('removeRepo', projectId, r.name))}><I n="x" s={13} /></button></Row>)}
              <Row label="Another repository" hint="One thread can then change it together with this one, and merge both at once"><button type="button" className="btn sm" onClick={() => void repos(api.call('addRepo', projectId))}>Add…</button></Row>
              {items.map((i) => <Row key={i.id} label={i.path.split('/').pop() ?? i.path} hint={`${i.kind === 'folder' ? 'Linked folder' : 'File'} · ${i.path.replace(/^\/Users\/[^/]+/, '~')}`}><button type="button" className="ib sm" aria-label={`Remove ${i.path}`} onClick={() => void safe(api.call('unpin', i.id)).then(() => setItems(items.filter((x) => x.id !== i.id)))}><I n="x" s={13} /></button></Row>)}
              <Row label="Link folders or files" hint="Added to the context of every chat and thread in this project"><button type="button" className="btn sm" onClick={() => void safe(api.call('addContext', projectId)).then((r) => r && setItems(r))}>Add…</button></Row>
              {out && session && <Row label="Output folder" hint={`${out.path.replace(/^\/Users\/[^/]+/, '~')}${out.isDefault ? ' (default)' : ''}`}>
                {!out.isDefault && <button type="button" className="btn gh sm" onClick={() => void safe(api.call('setOutputFolder', session.id, 'reset')).then((r) => r && setOut(r))}>Reset</button>}
                <button type="button" className="btn sm" onClick={() => void safe(api.call('setOutputFolder', session.id, 'pick')).then((r) => r && setOut(r))}>Change…</button>
              </Row>}
            </>}
            {tab === 'defaults' && <>
              <H>New threads</H>
              <div className="srow-d" style={{ marginBottom: 4 }}>Used by this project's chat and the threads it starts. They override your global defaults here.</div>
              <Row label="Model"><Dropdown label="Model" value={d.model ?? session?.model ?? ''} options={modelOptions([...catalog, ...localModels.map((model) => localModelInfo(model.name))])} onChange={(v) => void save({ defaults: { ...d, model: v } })} align="right" /></Row>
              <Row label="Effort"><Seg<Effort> value={(d.effort ?? session?.effort ?? 'medium') as Effort} options={[{ v: 'low', l: 'Low' }, { v: 'medium', l: 'Medium' }, { v: 'high', l: 'High' }]} onChange={(v) => void save({ defaults: { ...d, effort: v } })} /></Row>
              <Row label="Routing" hint="Direct answers in one session, Auto plans when it helps, Plan always plans"><Seg<OrchestratorMode> value={(d.mode ?? session?.mode ?? 'auto') as OrchestratorMode} options={[{ v: 'off', l: 'Direct' }, { v: 'auto', l: 'Auto' }, { v: 'on', l: 'Plan' }]} onChange={(v) => void save({ defaults: { ...d, mode: v } })} /></Row>
              <Row label="Permissions"><Seg<PermMode> value={(d.permMode ?? session?.permMode ?? 'auto') as PermMode} options={[{ v: 'manual', l: 'Ask' }, { v: 'auto', l: 'Auto-run' }, { v: 'plan', l: 'Read-only' }, { v: 'full', l: 'Full access' }]} onChange={(v) => void save({ defaults: { ...d, permMode: v } })} /></Row>
            </>}
            {tab === 'checks' && <><H>Safety</H><RepoSafety projectId={projectId} /></>}
            {tab === 'checks' && <ChecksPage projectId={projectId} own={project.path.split('/').pop()!} meta={meta} setMeta={setMeta} />}
            {tab === 'connectors' && <>
              <H>Connectors</H>
              <div className="srow-d" style={{ marginBottom: 4 }}>Turn a connector off to keep it out of this project. Connect new ones in Settings, under Connectors.</div>
              {on.length === 0 && <Row label="No connectors are connected yet"><button type="button" className="btn sm" onClick={() => set({ projectSettings: null, settingsOpen: true, settingsTab: 'connectors' })}>Connect one</button></Row>}
              {on.map((c) => <Row key={c.id} label={c.label}><ConnectorIcon name={c.id} size={18} /><Toggle label={`Use ${c.label} in this project`} on={!meta.disabledConnectors.includes(c.id)} onChange={(v) => void save({ disabledConnectors: v ? meta.disabledConnectors.filter((x) => x !== c.id) : [...meta.disabledConnectors, c.id] })} /></Row>)}
            </>}
            {tab === 'memory' && <>
              <H>Memory</H>
              <div className="srow-d" style={{ marginBottom: 4 }}>Rules in either file reach both Claude and Codex, so you write them once.</div>
              {(['CLAUDE.md', 'AGENTS.md'] as const).map((f) => <Row key={f} label={f} hint={f === 'CLAUDE.md' ? 'Claude Code loads this one' : 'Codex loads this one'}><button type="button" className="btn sm" onClick={async () => { const p = await safe(api.call('ensureMemoryFile', projectId, f)); if (p) { close(); openFile(p) } }}>Open</button></Row>)}
              <Row label="Your Thunder memory" hint="Facts Thunder keeps about you across projects"><button type="button" className="btn sm" onClick={() => set({ projectSettings: null, settingsOpen: true, settingsTab: 'personal' })}>Manage</button></Row>
            </>}
            {tab === 'danger' && <>
              <H>Archive and delete</H>
              <Row label={meta.archived ? 'Unarchive project' : 'Archive project'} hint="Archived projects leave the sidebar. Find them in Projects."><button type="button" className="btn sm" onClick={() => void save({ archived: !meta.archived }).then(() => { if (!meta.archived) close() })}>{meta.archived ? 'Unarchive' : 'Archive'}</button></Row>
              <Row label="Remove project" hint="Removes it from Thunder. Its chats stay as plain chats, and no files are deleted."><button type="button" className="btn dn sm" onClick={() => { if (confirm(`Remove ${project.name} from Thunder? No files are deleted.`)) void safe(api.call('removeProject', projectId)).then((gone) => { if (gone === null) return; close(); set((s) => ({ river: s.river === projectId ? undefined : s.river, projects: s.projects.filter((p) => p.id !== projectId), currentProjectId: s.currentProjectId === projectId ? null : s.currentProjectId })) }) }}>Remove</button></Row>
            </>}
          </div>
        </div>
      </div>
    </Modal>
  )
}

function ChecksPage({ projectId, own, meta, setMeta }: { projectId: string; own: string; meta: Meta; setMeta: (m: Meta) => void }) {
  const [found, setFound] = useState<CheckCommand[]>([])
  const key = (c: { kind: string; repo?: string }) => `${c.repo ?? ''}/${c.kind}`
  const fill = (list: CheckCommand[]) => Object.fromEntries(list.map((s) => [key(s), s.command]))
  const [text, setText] = useState<Record<string, string>>(() => fill(meta.checks?.steps ?? []))
  useEffect(() => {
    void safe(api.call('findChecks', projectId)).then((list) => {
      if (!list) return
      setFound(list)
      if (!meta.checks) setText(fill(list))
    })
  }, [projectId])
  const all = [undefined, ...(meta.repos ?? []).map((r) => r.name)].map((repo) => ({ repo, rows: CHECK_KINDS.map((kind) => ({ kind, ...(repo ? { repo } : {}) })) }))
  const steps = all.flatMap((g) => g.rows).flatMap((c) => text[key(c)]?.trim() ? [{ ...c, command: text[key(c)]!.trim() }] : [])
  const save = async (on: boolean) => { const m = await safe(api.call('setChecks', projectId, on, steps)); if (m) setMeta(m) }
  return <>
    <H>Checks</H>
    <Row label="Check after every edit" hint="These run on this Mac without asking, in the thread's own copy. They use none of your plans. Only what fails goes back to the thread, at most twice."><Toggle label="Check after every edit" on={!!meta.checks?.on} onChange={(v) => void save(v)} /></Row>
    <Row label="Point out changes you didn’t ask for" hint="A light model reads each thread's finished changes. It uses a little of your plan."><Toggle label="Point out changes you didn’t ask for" on={meta.extras !== false} onChange={(v) => void safe(api.call('setProjectMeta', projectId, { extras: v })).then((m) => m && setMeta(m))} /></Row>
    {all.map((g) => <Fragment key={g.repo ?? ''}>
      {all.length > 1 && <h3 className="proj-repo"><I n="folder" s={14} />{g.repo ?? own}</h3>}
      {g.rows.map((c) => { const label = `${g.repo ? `${g.repo} ` : ''}${CHECK_NAMES[c.kind]}`; return <Row key={c.kind} label={CHECK_NAMES[c.kind]}><input className="inp mono" style={{ width: 300 }} spellCheck={false} aria-label={`${label} command`} placeholder={found.find((f) => key(f) === key(c))?.command ?? 'None'} value={text[key(c)] ?? ''} onChange={(e) => setText({ ...text, [key(c)]: e.target.value })} onBlur={() => { if (meta.checks) void save(meta.checks.on) }} /></Row> })}
    </Fragment>)}
  </>
}
