import { useState } from 'react'
import { I } from './icons'
import { Markdown } from './md'
import { api, safe, toast } from './store'
import { matchPath, type DLine } from '../../shared/reviewDiff'

export type Review = NonNullable<Awaited<ReturnType<typeof api.call<'crGet'>>>>
export type Finding = Review['comments'][number]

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

export function Comment({ r, c, selected, onSelect, files, inline }: { r: Review; c: Review['comments'][number]; selected: boolean; onSelect: (v: boolean) => void; files: Map<string, DLine[][]>; inline?: boolean }) {
  const [edit, setEdit] = useState(false)
  const [d, setD] = useState({ title: c.title, detail: c.detail, suggestion: c.suggestion ?? '' })
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState('')
  const [copied, setCopied] = useState(false)
  const target = destination(r, c)
  const remoteReply = !!(c.published && c.githubId)
  const [sending, setSending] = useState(false)
  const lines = snippet(files, c.file, c.line)
  const changed = lines.filter((l) => l.t !== ' ')
  const affected = `${c.file}${c.line ? `:${c.line}` : ''}\n${(changed.length ? changed : lines).map((l) => `${l.t === ' ' ? ' ' : l.t} ${l.text}`).join('\n')}`
  const publish = async () => {
    if (!target || !confirm(`Post this comment on ${target.owner}/${target.repo}#${target.number} as you?`)) return
    setBusy(true)
    const url = await safe(api.call('crPublishOne', r.id, c.id))
    setBusy(false)
    if (url) toast('Comment posted')
  }
  const sendReply = async () => {
    if (sending || !reply.trim()) return
    if (remoteReply && !confirm('Post this reply on GitHub as you?')) return
    setSending(true)
    if (await safe(api.call('crReply', r.id, c.id, reply))) setReply('')
    setSending(false)
  }
  if (c.resolved) return (
    <div className="cr-thread resolved" data-finding={c.id}>
      <div className="cr-file mono">{c.file}{c.line ? `:${c.line}` : ''}</div>
      <div className="cr-resolved"><I n="check" s={13} />{c.title}<span style={{ flex: 1 }} /><button type="button" className="btn gh sm" onClick={() => void api.call('crResolve', r.id, c.id, false)}>Unresolve</button></div>
    </div>
  )
  return (
    <div data-finding={c.id} className={`cr-thread${inline ? ' inline' : ''}`}>
      {!inline && <div className="cr-file mono">{c.file}</div>}
      {!inline && lines.length > 0 && <DiffBlock lines={lines} />}
      <div className="cr-body-c">
        <div className="cr-c-head">
          {!c.published && !r.local && target && <input type="checkbox" aria-label="Include in review" checked={selected} onChange={(e) => onSelect(e.target.checked)} />}
          <span className={`cr-priority ${c.severity}`}>{priority(c)} · {c.severity}</span>
          {c.line && <span className="mono">L{c.line}</span>}
          {!target && <span>PR path missing</span>}
          <span style={{ flex: 1 }} />
          {lines.length > 0 && <button type="button" className="ib sm" title="Copy affected code" aria-label="Copy affected code" onClick={() => { void api.call('copyText', affected); setCopied(true); setTimeout(() => setCopied(false), 1200) }}><I n={copied ? 'check' : 'copy'} /></button>}
          {!c.published && <button type="button" className="ib sm" title="Edit" aria-label="Edit comment" onClick={() => { setD({ title: c.title, detail: c.detail, suggestion: c.suggestion ?? '' }); setEdit(!edit) }}><I n="edit" s={13} /></button>}
          {r.local?.sessionId && !c.resolved && <button type="button" className="btn sm" title="Send this finding to the chat so the agent fixes it" onClick={() => {
            const where = `${c.file}${c.line ? ':' + c.line : ''}`
            void safe(api.call('send', r.local!.sessionId!, `Fix this review finding in ${where}.\n\n${c.title}\n${c.detail}${c.suggestion ? '\n\nSuggested fix: ' + c.suggestion : ''}\n\nKeep the change small, then run the relevant tests.`)).then((ok) => { if (ok !== null) toast('Sent to the chat') })
          }}><I n="bolt" s={12} />Fix in chat</button>}
          {r.local || !target ? null : c.published ? (
            <button type="button" className="btn gh sm" onClick={() => void api.call('openExternal', c.published!)}>On GitHub <I n="link" s={12} /></button>
          ) : (
            <button type="button" className="btn sm" disabled={busy || edit} onClick={() => void publish()}>{busy ? 'Posting…' : 'Publish'}</button>
          )}
        </div>
        {edit ? (
          <div className="cr-edit">
            <input className="inp" value={d.title} aria-label="Title" onChange={(e) => setD({ ...d, title: e.target.value })} />
            <textarea className="inp" value={d.detail} aria-label="Detail" onChange={(e) => setD({ ...d, detail: e.target.value })} />
            <textarea className="inp" value={d.suggestion} placeholder="Suggestion (optional)" aria-label="Suggestion" onChange={(e) => setD({ ...d, suggestion: e.target.value })} />
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button type="button" className="btn gh sm" onClick={() => setEdit(false)}>Cancel</button>
              <button type="button" className="btn pr sm" disabled={!d.title.trim() || !d.detail.trim()} onClick={() => void safe(api.call('crUpdateComment', r.id, c.id, { ...d, suggestion: d.suggestion || null })).then((saved) => saved && setEdit(false))}>Save</button>
            </div>
          </div>
        ) : (
          <>
            <div className="cr-title">{c.title}</div>
            <div className="cr-detail"><Markdown text={c.detail} /></div>
            {c.suggestion && <div className="cr-suggestion"><b>Suggestion</b><Markdown text={c.suggestion} /></div>}
            <div className="cr-meta-l">
              {c.reviewers.map((x, i) => <span key={i} className="cr-chip">{x}</span>)}
              <span>{c.reviewers.length}/{r.reviewers.length} reviewers</span>
              {c.confidence != null && <span title="Estimated from agreement among reviewers">· {Math.round(c.confidence * 100)}% confidence</span>}
            </div>
          </>
        )}
        {(c.replies ?? []).map((x, i) => <div key={i} className="cr-reply-item"><span className="cr-me">You</span>{x.text}{x.url && <button type="button" className="linkish" onClick={() => void api.call('openExternal', x.url!)}><I n="link" s={11} /></button>}</div>)}
      </div>
      <div className="cr-reply">
        <input className="inp" disabled={sending} placeholder={remoteReply ? 'Reply on GitHub…' : 'Reply in Thunder…'} aria-label="Reply" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void sendReply()} />
        {reply.trim() && <button type="button" disabled={sending} aria-label="Send reply" className="ib" onClick={() => void sendReply()}><I n="send" /></button>}
        <button type="button" className="btn gh sm" aria-label="Resolve conversation" title="Resolve in Thunder" onClick={() => void safe(api.call('crResolve', r.id, c.id, true))}><I n="check" />Resolve</button>
      </div>
    </div>
  )
}

