import { createContext, useContext, useEffect, useState } from 'react'
import { I } from './icons'
import { Markdown } from './md'
import { takeBack } from './isles/Notes'
import { api, safe, toast } from './store'
import { matchPath, type DLine } from '../../shared/reviewDiff'
import type { ReviewGuidanceEntry } from '../../shared/reviewGuidance'
import { copyReviewText, findingLineLink } from './ReviewTools'
import { isManualFinding } from '../../shared/reviewNotes'

export type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>
export type Finding = Review['comments'][number]
export const isOpenFinding = (c: Finding) => !c.resolved && !c.published && c.disposition !== 'false-positive'

export function priority(c: Finding) {
  return c.priority ?? (c.severity === 'high' ? 'P1' : c.severity === 'medium' ? 'P2' : 'P3')
}

function snippet(files: Map<string, DLine[][]>, file: string, line: number | null): DLine[] {
  const hunks = files.get(file) ?? files.get(matchPath([...files.keys()], file) ?? '')
  if (!hunks || !line) return []
  for (const h of hunks) {
    const i = h.findIndex((x) => x.n === line)
    if (i < 0) continue
    let start = i
    while (start > 0 && i - start < 4 && (h[start - 1]!.t !== ' ' || i - start < 2)) start--
    return h.slice(start, Math.min(h.length, i + 2))
  }
  return []
}

function DiffBlock({ lines }: { lines: DLine[] }) {
  return (
    <table className="cr-diff"><tbody>
      {lines.map((l, i) => (
        <tr key={i} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : ''}>
          <td className="ln">{l.o ?? ''}</td><td className="ln">{l.n ?? ''}</td><td className="sg">{l.t === ' ' ? '' : l.t}</td><td className="cd">{l.text}</td>
        </tr>
      ))}
    </tbody></table>
  )
}

export function destination(r: Review, c: Finding) {
  if (!r.related?.length) return r.pr
  return [r.pr, ...r.related].find((p) => c.file.startsWith(`${p.repo}#${p.number}/`))
}

type Draft = { edit: boolean; d: { title: string; detail: string; suggestion: string }; reply: string }
export const CommentDrafts = createContext<{ drafts: Map<string, Draft>; remember: (entry: ReviewGuidanceEntry) => void } | null>(null)

export function Comment({ r, c, selected, onSelect, files, inline, onResolved, moved }: { r: Review; c: Review['comments'][number]; selected: boolean; onSelect: (v: boolean) => void; files: Map<string, DLine[][]>; inline?: boolean; onResolved?: () => void; moved?: boolean }) {
  const controls = useContext(CommentDrafts)
  const drafts = controls?.drafts
  const draft = drafts?.get(c.id)
  const [edit, setEdit] = useState(draft?.edit ?? false)
  const [d, setD] = useState(draft?.d ?? { title: c.title, detail: c.detail, suggestion: c.suggestion ?? '' })
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState(draft?.reply ?? '')
  useEffect(() => {
    if (edit || reply) drafts?.set(c.id, { edit, d, reply })
    else drafts?.delete(c.id)
  }, [c.id, drafts, edit, d, reply])
  const [copied, setCopied] = useState(false)
  const target = destination(r, c)
  const manual = isManualFinding(c)
  const remember = controls && !manual && c.disposition !== 'false-positive' && (target || r.local) && <button
    type="button" className="ib sm" aria-label="Save finding to Custom memory" title="Save finding to Custom memory" onClick={() => controls.remember({
      id: crypto.randomUUID(), title: c.title, text: (c.suggestion || c.detail).slice(0, 1500),
      scope: r.local?.github || r.local?.cwd || `${target!.owner}/${target!.repo}`, origin: 'custom', on: true,
      source: { reviewId: r.id, label: r.pr.title, file: c.file, url: c.published || target?.url || undefined }
    })}><I n="brain" s={14} /></button>
  const remoteReply = !!(c.published && (c.githubId || c.githubReviewId))
  const [sending, setSending] = useState(false)
  const lines = c.anchor?.side === 'LEFT' ? [] : snippet(files, c.file, c.line)
  const lineLink = findingLineLink(r, c, matchPath([...files.keys()], c.file) ?? c.file)
  const changed = lines.filter((l) => l.t !== ' ')
  const affected = `${c.file}${c.line ? `:${c.line}` : ''}\n${(changed.length ? changed : lines).map((l) => `${l.t === ' ' ? ' ' : l.t} ${l.text}`).join('\n')}`
  const publish = async () => {
    if (!target) return
    setBusy(true)
    toast('Sending as you', () => void takeBack(`${r.id}:${c.id}`))
    const url = await safe(api.call('crSend', r.id, c.id))
    setBusy(false)
    if (url) toast('Comment posted')
  }
  const sendReply = async () => {
    if (sending || !reply.trim()) return
    setSending(true)
    if (remoteReply) toast('Sending as you', () => void takeBack(`reply:${c.id}`))
    if (await safe(api.call('crReply', r.id, c.id, reply))) setReply('')
    setSending(false)
  }
  if (c.resolved) return (
    <div className="cr-thread resolved" data-finding={c.id}>
      <div className="cr-file mono">{c.file}{c.line ? `:${c.line}` : ''}</div>
      <div className="cr-resolved"><I n="check" s={13} />{c.title}{moved && <span className="cr-stale-label">Anchor changed</span>}<span style={{ flex: 1 }} />{remember}
        {lineLink && <button type="button" className="ib sm" title="Copy GitHub line link" aria-label="Copy GitHub line link" onClick={() => copyReviewText(lineLink, 'GitHub line link copied')}><I n="link" s={13} /></button>}
        <button type="button" className="btn gh sm" onClick={() => void safe(api.call('crResolve', r.id, c.id, false))}>Unresolve</button></div>
    </div>
  )
  return (
    <div data-finding={c.id} className={`cr-thread${inline ? ' inline' : ''}`}>
      {!inline && c.file && <div className="cr-file mono">{c.file}</div>}
      {!inline && lines.length > 0 && <DiffBlock lines={lines} />}
      <div className="cr-body-c">
        <div className="cr-c-head">
          {isOpenFinding(c) && !r.local && target && <input type="checkbox" aria-label="Include in review" checked={selected} onChange={(e) => onSelect(e.target.checked)} />}
          {manual ? <span className="cr-chip">Your comment</span> : <span className={`cr-priority ${c.severity}`}>{priority(c)} · {c.severity}</span>}
          {c.originalNote !== undefined && c.line === null && <span>General comment</span>}
          {c.line && <span className="mono">{c.anchor?.side === 'LEFT' ? 'Old ' : ''}L{c.anchor?.start !== undefined && c.anchor.start !== c.line ? `${c.anchor.start}–` : ''}{c.line}</span>}
          {moved && <span className="cr-stale-label">Anchor changed</span>}
          {!target && <span>PR path missing</span>}
          <span style={{ flex: 1 }} />
          {lines.length > 0 && <button type="button" className="ib sm" title="Copy affected code" aria-label="Copy affected code" onClick={() => { void api.call('copyText', affected); setCopied(true); setTimeout(() => setCopied(false), 1200) }}><I n={copied ? 'check' : 'copy'} /></button>}
          {lineLink && <button type="button" className="ib sm" title="Copy GitHub line link" aria-label="Copy GitHub line link" onClick={() => copyReviewText(lineLink, 'GitHub line link copied')}><I n="link" s={13} /></button>}
          {remember}
          {!c.published && <button type="button" className="ib sm" title="Edit" aria-label="Edit comment" onClick={() => { setD({ title: c.title, detail: c.detail, suggestion: c.suggestion ?? '' }); setEdit(!edit) }}><I n="edit" s={13} /></button>}
          {manual && !c.published && <button type="button" className="ib sm" title="Delete comment draft" aria-label="Delete comment draft" onClick={() => void safe(api.call('crDeleteInline', r.id, c.id))}><I n="trash" s={13} /></button>}
          {r.local?.sessionId && isOpenFinding(c) && <button type="button" className="btn sm" title="Send this finding to the chat so the agent fixes it" onClick={() => {
            const where = `${c.file}${c.line ? ':' + c.line : ''}`
            void safe(api.call('send', r.local!.sessionId!, `Fix this review finding in ${where}.\n\n${c.title}\n${c.detail}${c.suggestion ? '\n\nSuggested fix: ' + c.suggestion : ''}\n\nKeep the change small, then run the relevant tests.`)).then((ok) => { if (ok !== null) toast('Sent to the chat') })
          }}><I n="bolt" s={12} />Fix in chat</button>}
          {r.local || !target ? null : c.published ? (
            <button type="button" className="btn gh sm" onClick={() => void api.call('openExternal', c.published!)}>On GitHub <I n="link" s={12} /></button>
          ) : !manual && (
            <button type="button" className="btn sm" disabled={busy || edit || moved || c.disposition === 'false-positive'} onClick={() => void publish()}>{busy ? 'Posting…' : 'Publish'}</button>
          )}
        </div>
        {edit ? (
          <div className="cr-edit">
            {!manual && <input className="inp" value={d.title} aria-label="Title" onChange={(e) => setD({ ...d, title: e.target.value })} />}
            <textarea className="inp" value={d.detail} aria-label="Detail" onChange={(e) => setD({ ...d, detail: e.target.value })} />
            {!manual && <textarea className="inp" value={d.suggestion} placeholder="Suggestion (optional)" aria-label="Suggestion" onChange={(e) => setD({ ...d, suggestion: e.target.value })} />}
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button type="button" className="btn gh sm" onClick={() => setEdit(false)}>Cancel</button>
              <button type="button" className="btn pr sm" disabled={!d.title.trim() || !d.detail.trim()} onClick={() => void safe(api.call('crUpdateComment', r.id, c.id, { ...d, title: manual ? d.detail.trim().split('\n', 1)[0]!.slice(0, 100) : d.title, suggestion: d.suggestion || null })).then((saved) => saved && setEdit(false))}>Save</button>
            </div>
          </div>
        ) : (
          <>
            {!manual && <div className="cr-title">{c.title}</div>}
            <div className="cr-detail"><Markdown text={c.detail} /></div>
            {c.originalNote !== undefined && c.originalNote !== c.detail && <details className="cr-original-note">
              <summary>Original note</summary><div>{c.originalNote}</div>
            </details>}
            {c.suggestion && <div className="cr-suggestion"><b>Suggestion</b><Markdown text={c.suggestion} /></div>}
            {!manual && <div className="cr-meta-l">
              {c.reviewers.map((x, i) => <span key={i} className="cr-chip">{x}</span>)}
              <span>{c.reviewers.length}/{r.reviewers.length} reviewers</span>
              {c.confidence != null && <span title="Estimated from agreement among reviewers">· {Math.round(c.confidence * 100)}% confidence</span>}
            </div>}
          </>
        )}
        {(c.replies ?? []).map((x, i) => <div key={i} className="cr-reply-item"><span className="cr-me">You</span>{x.text}{x.url && <button type="button" className="linkish" onClick={() => void api.call('openExternal', x.url!)}><I n="link" s={11} /></button>}</div>)}
      </div>
      <div className="cr-reply">
        {!manual && <select className="inp cr-disposition" aria-label="Finding disposition" value={c.disposition ?? ''} onChange={(e) => void safe(api.call('crDisposition', r.id, c.id, (e.target.value || null) as Finding['disposition'] ?? null))}>
          <option value="">Disposition</option><option value="confirmed">Confirmed</option><option value="false-positive">False positive</option><option value="needs-verification">Needs verification</option>
        </select>}
        <input className="inp" disabled={sending} placeholder={remoteReply ? 'Reply on GitHub…' : 'Reply in Thunder…'} aria-label="Reply" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void sendReply()} />
        {reply.trim() && <button type="button" disabled={sending} aria-label="Send reply" className="ib" onClick={() => void sendReply()}><I n="send" /></button>}
        <button type="button" className="btn gh sm" aria-label="Resolve conversation" title="Resolve in Thunder" disabled={busy || edit || sending} onClick={async () => {
          setBusy(true)
          const saved = await safe(api.call('crResolve', r.id, c.id, true))
          setBusy(false)
          if (saved) onResolved?.()
        }}><I n="check" />{onResolved ? 'Resolve & next' : 'Resolve'}</button>
      </div>
    </div>
  )
}

