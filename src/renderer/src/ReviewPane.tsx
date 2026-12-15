import { useEffect, useMemo, useRef, useState } from 'react'
import { I } from './icons'
import { usePopover } from './popover'
import { Comment, parseDiff } from './CodeReview'
import { engineColor } from './Composer'
import { api, safe, toast, useStore } from './store'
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
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const ref = usePopover(open, setOpen)
  const commit = async () => {
    setBusy('commit')
    const sha = await safe(api.call('gitCommit', session.id, msg))
    setBusy(null)
    if (sha) { toast(`Committed ${sha}`); setMsg(''); setOpen(false); reload() }
  }
  const push = async () => {
    if (!confirm(`Push ${git.branch} to origin?`)) return
    setBusy('push')
    const r = await safe(api.call('gitPush', session.id))
    setBusy(null)
    if (r !== undefined) { toast('Pushed'); setOpen(false); reload() }
  }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={open} disabled={!!busy} onClick={() => setOpen(!open)}><I n="check" s={12} />{busy === 'push' ? 'Pushing…' : 'Commit'}<I n="chev" s={11} /></button>
      {open && <div className="pop rise rv-commit" role="menu" style={{ top: 32, right: 0 }}>
        <textarea className="inp" rows={3} placeholder="Commit message" aria-label="Commit message" value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void commit() }} />
        <button type="button" role="menuitem" disabled={!msg.trim() || !git.files.length || !!busy} onClick={() => void commit()}><I n="check" s={13} />Commit {git.files.length} file{git.files.length === 1 ? '' : 's'}<kbd>⌘↩</kbd></button>
        <button type="button" role="menuitem" disabled={!!busy} onClick={() => void push()}><I n="send" s={13} />Push{git.ahead ? ` (${git.ahead} ahead)` : ''}</button>
      </div>}
    </span>
  )
}

function FileDiff({ f, review, open, toggle }: { f: Git['files'][number]; review: Review | null; open: boolean; toggle: () => void }) {
  const files = useMemo(() => parseDiff(f.diff), [f.diff])
  const hunks = files.get(f.path) ?? [...files.values()][0] ?? []
  const comments = (review?.comments ?? []).filter((c) => c.file === f.path || f.path.endsWith(c.file) || c.file.endsWith(f.path))
  const placed = new Set<string>()
  return (
    <section className="rv-file">
      <button type="button" className="rv-fhead" aria-expanded={open} onClick={toggle}>
        <span className="rv-path mono" title={f.path}>{f.path}</span>
        {f.status !== 'modified' && <span className={`rv-st ${f.status}`}>{f.status === 'untracked' ? 'new' : f.status}</span>}
        {comments.length > 0 && <span className="rv-cc" title={`${comments.length} review comment${comments.length > 1 ? 's' : ''}`}><I n="quote" s={11} />{comments.length}</span>}
        <span style={{ flex: 1 }} />
        <span className="rv-add">+{f.added}</span><span className="rv-del">-{f.removed}</span>
        <I n={open ? 'chev' : 'chevr'} s={13} />
      </button>
      {open && (
        <table className="cr-diff rv-table"><tbody>
          {hunks.map((h, hi) => [
            hi > 0 ? <tr key={`gap${hi}`} className="gap"><td colSpan={4}>⋯</td></tr> : null,
            ...h.flatMap((l, li) => {
              const here = l.n ? comments.filter((c) => c.line === l.n && !placed.has(c.id)) : []
              here.forEach((c) => placed.add(c.id))
              return [
                <tr key={`${hi}:${li}`} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}><td className="ln">{l.o ?? ''}</td><td className="ln">{l.n ?? ''}</td><td className="sg">{l.t === ' ' ? '' : l.t}</td><td className="cd">{l.text}</td></tr>,
                ...here.map((c) => <tr key={c.id} className="rv-crow"><td colSpan={4}><Comment r={review!} c={c} inline selected={false} onSelect={() => {}} files={files} /></td></tr>)
              ]
            })
          ])}
          {comments.filter((c) => !placed.has(c.id)).map((c) => <tr key={c.id} className="rv-crow"><td colSpan={4}><Comment r={review!} c={c} inline selected={false} onSelect={() => {}} files={files} /></td></tr>)}
          {!hunks.length && <tr><td colSpan={4} className="rv-none">Binary or empty change</td></tr>}
        </tbody></table>
      )}
    </section>
  )
}

export function ReviewPane({ session }: { session: Session }) {
  const [git, setGit] = useState<Git | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const catalog = useStore((s) => s.catalog)
  const crTick = useStore((s) => s.crTick)
  const status = session.status
  const first = useRef(true)
  const load = () => {
    void api.call('gitState', session.id).then((g) => {
      setGit(g)
      setErr(null)
      if (first.current) { first.current = false; setOpen(new Set(g.files.slice(0, 3).map((f) => f.path))) }
    }).catch((e) => setErr((e as Error).message))
  }
  useEffect(load, [session.id, status])
  useEffect(() => { void api.call('crLatestLocal', session.id).then(setReview).catch(() => {}) }, [session.id, crTick])
  const startReview = async () => {
    const r = await safe(api.call('crStartLocal', session.id))
    if (r) { setReview(r); setOpen(new Set(git?.files.map((f) => f.path) ?? [])) }
  }
  if (err) return <div className="empty" style={{ padding: 16 }}>{err}</div>
  if (!git) return <div className="empty" style={{ padding: 16 }}>Reading changes…</div>
  if (!git.repo) return <div className="empty" style={{ padding: 16 }}>This folder isn't a git repository.</div>
  const running = review?.status === 'running'
  return (
    <div className="rv">
      <div className="rv-top">
        <BranchMenu session={session} git={git} reload={load} />
        <span className="rv-add">+{git.added.toLocaleString()}</span><span className="rv-del">-{git.removed.toLocaleString()}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="ib sm" title="Refresh" aria-label="Refresh changes" onClick={load}><I n="refresh" s={13} /></button>
        <button type="button" className={`btn sm ${running ? '' : 'gh'}`} disabled={running || !git.files.length} title="Review these changes with your reviewers" onClick={() => void startReview()}>{running ? <><span className="pc-ic spin" />Reviewing</> : <><I n="pr" s={12} />Review</>}</button>
        <CommitMenu session={session} git={git} reload={load} />
        <button type="button" className="btn gh sm" disabled={!git.remote} title={git.remote ? 'Open or create a draft pull request' : 'No GitHub remote'} onClick={() => { if (confirm('Open the pull request for this branch, creating a draft one if needed?')) void safe(api.call('gitOpenPr', session.id)) }}>Open PR</button>
      </div>
      <div className="rv-sub mono">{git.remote ?? git.root?.split('/').pop()}{git.upstream ? <> · {git.upstream}</> : null}{git.ahead || git.behind ? <> · {git.ahead}↑ {git.behind}↓</> : null}</div>
      {review && (
        <div className="rv-review">
          {review.reviewers.map((x, i) => <span key={i} className={`cr-run ${x.status}`}>{x.status === 'running' ? <span className="pc-ic spin" /> : x.status === 'done' ? <I n="check" s={11} /> : <I n="x" s={11} />}<span className="dot" style={{ background: engineColor(catalog.find((m) => m.id === x.model)?.engine ?? 'claude'), width: 6, height: 6 }} />{catalog.find((m) => m.id === x.model)?.label ?? x.model}{x.status === 'done' ? ` · ${x.found}` : ''}</span>)}
          {review.status === 'done' && <span className="rv-rsum">{review.comments.filter((c) => !c.resolved).length} open · {review.comments.filter((c) => c.resolved).length} resolved</span>}
          {review.status === 'failed' && <span className="rv-rsum" style={{ color: 'var(--bd)' }}>{review.error}</span>}
        </div>
      )}
      <div className="rv-files scroll">
        {git.files.length === 0 && <div className="empty" style={{ padding: 16 }}>No changes in the working tree.</div>}
        {git.files.map((f) => <FileDiff key={f.path} f={f} review={review?.status === 'done' ? review : null} open={open.has(f.path)} toggle={() => setOpen((s) => { const n = new Set(s); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n })} />)}
        {git.truncated && <div className="rv-none">Showing the first 200 changed files.</div>}
      </div>
    </div>
  )
}
