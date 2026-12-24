import { useEffect, useRef, useState } from 'react'
import { I } from './icons'
import { Modal } from './Modal'
import { SecretRows } from './Secrets'
import { usePopover } from './popover'
import './review.css'
import { DiffToolbar, FileDiffCard, useDiffOptions } from './DiffView'
import { ReviewSettings, useReviewConfig } from './ReviewSettings'
import { Preflight } from './ReviewPanels'
import type { ReviewMode } from '../../core/codereview'
import { matchPath } from '../../shared/reviewDiff'
import { engineColor } from './Composer'
import { api, safe, set, toast, useStore, useKept } from './store'
import type { Session } from '../../shared/types'

type Git = Awaited<ReturnType<typeof api.call<'gitState'>>>
type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>

function BranchMenu({ session, git, reload }: { session: Session; git: Git; reload: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const ref = usePopover(open, setOpen)
  const go = async (b: string, create = false) => {
    setOpen(false)
    const ok = await safe(api.call('gitSwitch', session.id, b, create))
    if (ok !== undefined) { toast(create ? `Created ${b}` : `On ${b}`); reload() }
  }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="rv-branch" aria-haspopup="menu" aria-expanded={open} title={git.branch ?? ''} onClick={() => setOpen(!open)}><I n="pr" s={13} />{git.branch ?? 'Branch'}<I n="chev" s={12} /></button>
      {open && <div className="pop rise" role="menu" style={{ top: 30, left: 0, minWidth: 220 }}>
        {git.branches.map((b) => <button key={b} type="button" role="menuitemradio" aria-checked={b === git.branch} className={b === git.branch ? 'ck' : ''} onClick={() => void go(b)}><I n="pr" s={13} />{b}</button>)}
        <div className="pop-sep" />
        <div style={{ padding: '4px 6px' }}><input className="inp" style={{ height: 26, fontSize: 12, width: '100%' }} placeholder="New branch name" aria-label="New branch name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void go(name.trim(), true) }} /></div>
      </div>}
    </span>
  )
}

function CommitMenu({ session, git, reload }: { session: Session; git: Git; reload: () => void }) {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useKept(`commit:${session.id}`, '')
  const [busy, setBusy] = useState<string | null>(null)
  const ref = usePopover(open, setOpen)
  const commit = async () => {
    setBusy('commit')
    const sha = await safe(api.call('gitCommit', session.id, msg))
    setBusy(null)
    if (sha) { toast(`Committed ${sha}`); setMsg(''); setOpen(false); reload() }
  }
  const [held, setHeld] = useState<NonNullable<Awaited<ReturnType<typeof api.call<'gitPush'>>>['held']> | null>(null)
  const push = async (seen?: string[]) => {
    if (!seen && !confirm(`Push ${git.branch} to origin?`)) return
    setBusy('push')
    const r = await safe(api.call('gitPush', session.id, seen))
    setBusy(null)
    if (!r) return
    setOpen(false)
    setHeld(r.held ?? null)
    if (!r.held) { toast('Pushed'); reload() }
  }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={open} disabled={!!busy} onClick={() => setOpen(!open)}><I n="check" s={12} />{busy === 'push' ? 'Pushing…' : 'Commit'}<I n="chev" s={11} /></button>
      {open && <div className="pop rise rv-commit" role="menu" style={{ top: 32, right: 0 }}>
        <textarea className="inp" rows={3} placeholder="Commit message" aria-label="Commit message" value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void commit() }} />
        <button type="button" role="menuitem" disabled={!msg.trim() || !git.files.length || !!busy} onClick={() => void commit()}><I n="check" s={13} />Commit {git.files.length} file{git.files.length === 1 ? '' : 's'}<kbd>⌘↩</kbd></button>
        <button type="button" role="menuitem" disabled={!!busy} onClick={() => void push()}><I n="send" s={13} />Push{git.ahead ? ` (${git.ahead} ahead)` : ''}</button>
      </div>}
      {held && <Modal label="Possible secrets" close={() => setHeld(null)}><div className="secret-modal">
        <h2>{held.length === 1 ? 'This looks like a secret' : `These ${held.length} look like secrets`}</h2>
        <SecretRows list={held} />
        <p>Nothing was pushed. Deleting the line is not enough, because the commit still holds it.</p>
        <div><button type="button" className="btn" disabled={!!busy} onClick={() => void push(held.map((f) => f.id))}>{busy ? 'Pushing…' : 'Push anyway'}</button><button type="button" className="btn pr" autoFocus onClick={() => setHeld(null)}>Don’t push</button></div>
      </div></Modal>}
    </span>
  )
}

export function ReviewPane({ session }: { session: Session }) {
  const { cfg, setCfg, editGuidance } = useReviewConfig()
  const [setup, setSetup] = useState(false)
  const [opts, setOpts] = useDiffOptions()
  const [query, setQuery] = useState('')
  const [git, setGit] = useState<Git | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [prior, setPrior] = useState<Review[]>([])
  const [open, setOpen] = useState<Set<string>>(new Set())
  const catalog = useStore((s) => s.catalog)
  const crTick = useStore((s) => s.crTick)
  const folderTick = useStore((s) => s.contextVersion)
  const status = session.status
  const first = useRef(true)
  const asked = useRef(0)
  const load = () => {
    const n = ++asked.current
    void api.call('gitState', session.id).then((g) => {
      if (n !== asked.current) return
      setGit(g)
      setErr(null)
      if (first.current) { first.current = false; setOpen(new Set(g.files.slice(0, 3).map((f) => f.path))) }
    }).catch((e) => { if (n === asked.current) setErr((e as Error).message) })
  }
  useEffect(load, [session.id, status, folderTick])
  useEffect(() => {
    let current = true
    void api.call('crLatestLocal', session.id).then((r) => { if (current) setReview(r) }).catch(() => {})
    return () => { current = false }
  }, [session.id, crTick, folderTick])
  const [scope, setScope] = useState<'all' | 'unstaged' | 'staged' | 'branch' | 'commit'>('all')
  useEffect(() => {
    if (!setup) return
    let live = true
    void api.call('crList').then((reviews) => { if (live) setPrior(reviews) }).catch(() => {})
    return () => { live = false }
  }, [setup, crTick])
  const [security, setSecurity] = useState(false)
  const [options, setOptions] = useState<ReviewMode>({})
  const mode = { ...options, scope, security }
  const viewKey = `thunder:viewed:${session.id}`
  const [viewed, setViewed] = useState<Record<string, number>>(() => { try { return JSON.parse(localStorage.getItem(viewKey) ?? '{}') } catch { return {} } })
  const sig = (f: { path: string; added: number; removed: number }) => f.added * 100003 + f.removed
  const markViewed = (f: { path: string; added: number; removed: number }, v: boolean) => {
    const next = { ...viewed }
    if (v) next[f.path] = sig(f); else delete next[f.path]
    setViewed(next)
    localStorage.setItem(viewKey, JSON.stringify(next))
    if (v) setOpen((s) => { const n = new Set(s); n.delete(f.path); return n })
  }
  const stage = async (path: string, on: boolean) => { if (await safe(api.call('gitStage', session.id, path, on)) !== null) load() }
  const revert = async (path: string) => {
    if (!confirm(`Discard all changes to ${path}? This cannot be undone.`)) return
    if (await safe(api.call('gitRevert', session.id, path)) !== null) load()
  }
  const startReview = async () => {
    const r = await safe(api.call('crStartLocal', session.id, mode))
    if (r) { setOptions({}); setReview(r); setOpen(new Set(git?.files.map((f) => f.path) ?? [])) }
  }
  if (err) return <div className="empty" style={{ padding: 16 }}>{err}</div>
  if (!git) return <div className="empty" style={{ padding: 16 }}>Reading changes…</div>
  if (!git.repo) return <div className="empty" style={{ padding: 16 }}>This folder isn't a git repository.</div>
  const paths = git.files.map((f) => f.path)
  const visible = git.files.filter((f) => f.path.toLowerCase().includes(query.toLowerCase().trim()))
  const comments = review?.status === 'done' ? review.comments.map((c) => ({ c, path: matchPath(paths, c.file) })) : []
  const running = review?.status === 'running'
  return (
    <div className="rv">
      {setup && cfg && <><button className="cr-shade" aria-label="Dismiss settings" onClick={() => setSetup(false)} /><ReviewSettings cfg={cfg} setCfg={setCfg}
        scopes={[git.root, git.remote].filter((s): s is string => !!s)} close={() => setSetup(false)} editGuidance={editGuidance}
        reviews={prior} onOpenReview={(id) => set({ page: 'review', reviewId: id })}
        run={{ mode: options, onChange: setOptions, preflight: <Preflight urls={[]} mode={mode} sessionId={session.id} disabled={running} /> }} /></>}
      <div className="rv-top">
        <BranchMenu session={session} git={git} reload={load} />
        <span className="rv-add">+{git.added.toLocaleString()}</span><span className="rv-del">-{git.removed.toLocaleString()}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="ib sm" title="Refresh" aria-label="Refresh changes" onClick={load}><I n="refresh" s={13} /></button>
        <select className="rv-scope" aria-label="What to review" value={scope} disabled={running} onChange={(e) => setScope(e.target.value as typeof scope)}>
          <option value="all">All changes</option>
          <option value="unstaged">Unstaged</option>
          <option value="staged">Staged</option>
          <option value="branch">Branch vs base</option>
          <option value="commit">Last commit</option>
        </select>
        <button type="button" className={'ib sm' + (security ? ' on' : '')} aria-pressed={security} title={security ? 'Security review on' : 'Security review off'} aria-label="Security review" onClick={() => setSecurity(!security)}><I n="shield" s={14} /></button>
        <button type="button" className={`btn sm ${running ? '' : 'gh'}`} disabled={running || (!git.files.length && scope === 'all')} title="Review with your reviewers" onClick={() => void startReview()}>{running ? <><span className="pc-ic spin" />Reviewing</> : <><I n="pr" s={12} />Review</>}</button>
        <button className="ib sm" title="Review settings" aria-label="Review settings" onClick={() => setSetup(true)}><I n="sliders" /></button>
        <CommitMenu session={session} git={git} reload={load} />
        <button type="button" className="btn gh sm" disabled={!git.remote} title={git.remote ? 'Open or create a draft pull request' : 'No GitHub remote'} onClick={() => { if (confirm('Open the pull request for this branch, creating a draft one if needed?')) void safe(api.call('gitOpenPr', session.id)) }}>Open PR</button>
      </div>
      <div className="rv-sub mono">{git.remote ?? git.root?.split('/').pop()}{git.upstream ? <> · {git.upstream}</> : null}{git.ahead || git.behind ? <> · {git.ahead}↑ {git.behind}↓</> : null}</div>
      {review && (
        <div className="rv-review">
          {review.reviewers.map((x, i) => <span key={i} className={`cr-run ${x.status}`}>{x.status === 'running' ? <span className="pc-ic spin" /> : x.status === 'done' ? <I n="check" s={11} /> : <I n="x" s={11} />}<span className="dot" style={{ background: engineColor(catalog.find((m) => m.id === x.model)?.engine ?? 'claude'), width: 6, height: 6 }} />{catalog.find((m) => m.id === x.model)?.label ?? x.model}{x.status === 'done' ? ` · ${x.found}` : ''}</span>)}
          {running && <><span className="rv-rsum">{review.stage}</span><button className="btn gh sm" onClick={() => void safe(api.call('crStop', review.id))}>Stop</button></>}
          {review.history && <span className="rv-rsum">{review.history.lookups.reduce((sum, item) => sum + item.checked.length, 0)} related PRs · {review.history.sources.length} comments used{review.history.lookups.some((item) => item.partial) && ' · Partial history'}</span>}
          {review.status === 'done' && <span className="rv-rsum">{review.comments.filter((c) => !c.resolved).length} open · {review.comments.filter((c) => c.resolved).length} resolved</span>}
          <button className="btn sm" title="Open the diff captured when this review started" onClick={() => set({ page: 'review', reviewId: review.id })}>Open review<I n="chevr" /></button>
          {review.status === 'failed' && <span className="rv-rsum" style={{ color: 'var(--bd)' }}>{review.error}</span>}
        </div>
      )}
      {!!git.files.length && <div className="rv-controls">
        <DiffToolbar opts={opts} setOpts={setOpts} />
        <label className="cr-search"><I n="search" /><input type="search" aria-label="Filter changed files" placeholder={`Filter ${git.files.length} changed files`} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      </div>}
      <div className="rv-files scroll">
        {git.files.length === 0 && <div className="empty" style={{ padding: 16 }}>No changes in the working tree.</div>}
        {!visible.length && !!git.files.length && <div className="rv-none">No matching files</div>}
        {visible.map((f) => <FileDiffCard key={f.path} {...f} opts={opts}
          viewed={viewed[f.path] === sig(f)} onViewed={(v) => markViewed(f, v)}
          actions={<span className="rv-factions">
            <button type="button" className={'ib sm' + (f.staged === 'all' ? ' on' : '')} title={f.staged === 'all' ? 'Unstage file' : 'Stage file'} aria-label={(f.staged === 'all' ? 'Unstage ' : 'Stage ') + f.path} onClick={() => void stage(f.path, f.staged !== 'all')}><I n={f.staged === 'all' ? 'check' : 'plus'} s={13} /></button>
            <button type="button" className="ib sm" title="Discard changes" aria-label={'Discard changes to ' + f.path} onClick={() => void revert(f.path)}><I n="trash" s={13} /></button>
          </span>} comments={comments.filter((x) => x.path === f.path).map((x) => x.c)} review={review?.status === 'done' ? review : null} open={open.has(f.path)} toggle={() => setOpen((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n })} />)}
        {git.truncated && <div className="rv-none">Showing the first 200 changed files.</div>}
      </div>
    </div>
  )
}
