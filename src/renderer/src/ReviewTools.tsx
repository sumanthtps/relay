import { useEffect, useRef, useState } from 'react'
import type { CodeReview, ReviewComment } from '../../core/codereview'
import { githubCommentBody } from '../../shared/githubReviewMarkdown'
import { I } from './icons'
import { api, safe, toast } from './store'

export function copyReviewText(text: string, feedback: string) {
  void safe(api.call('copyText', text)).then((result) => { if (result !== null) toast(feedback) })
}

export function reviewReport(review: CodeReview) {
  const findings = review.comments.map((c) => c.anchor ? `### Inline comment\n\n${c.file} · ${c.anchor.side === 'LEFT' ? 'old' : 'new'} ${c.anchor.start}–${c.anchor.end}\n\n${c.detail}` : githubCommentBody(c, true))
  const links = review.local ? '' : [review.pr, ...(review.related ?? [])].map((p) => p.url).join('\n\n')
  return [`# ${review.pr.title.replace(/[\r\n]+/g, ' ')}`, links, review.summary, ...findings].filter(Boolean).join('\n\n')
}

export function findingLineLink(review: CodeReview, finding: ReviewComment, path: string) {
  if (review.local || !finding.line || finding.anchor?.side === 'LEFT' || !path) return null
  const targets = [review.pr, ...(review.related ?? [])]
  const key = (p: CodeReview['pr']) => `${p.repo}#${p.number}/`
  const target = targets.length === 1 ? targets[0] : targets.find((p) => path.startsWith(key(p)))
  if (!target?.commit) return null
  const file = targets.length === 1 ? path : path.slice(key(target).length)
  const location = file.split('/').map(encodeURIComponent).join('/')
  const lines = finding.anchor && finding.anchor.start !== finding.line ? `L${finding.anchor.start}-L${finding.line}` : `L${finding.line}`
  return `https://github.com/${target.owner}/${target.repo}/blob/${encodeURIComponent(target.commit)}/${location}#${lines}`
}

export function ReviewToolDialog({ kind, paths, initialPath, close, jump }: {
  kind: 'jump' | 'keys'; paths: string[]; initialPath: string; close: () => void
  jump: (path: string, line: number, side: 'LEFT' | 'RIGHT') => boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [path, setPath] = useState(paths.includes(initialPath) ? initialPath : paths[0] ?? '')
  const [line, setLine] = useState('')
  const [side, setSide] = useState<'LEFT' | 'RIGHT'>('RIGHT')
  const [error, setError] = useState(false)
  const title = kind === 'jump' ? 'Jump to line' : 'Review shortcuts'
  useEffect(() => { dialog.current?.showModal() }, [])
  const dismiss = () => { dialog.current?.close(); close() }
  return <dialog ref={dialog} className="cr-preview cr-tool-dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); dismiss() }} onKeyDown={(e) => e.stopPropagation()}>
    <div className="cr-pr-title">{title}<button className="ib" aria-label="Close review tool" onClick={dismiss}><I n="x" /></button></div>
    {kind === 'keys' ? <dl className="cr-review-keys">
      {[['J / K', 'Next or previous finding'], ['/', 'Search the current navigator tab'], ['G', 'Jump to a changed line'], ['X', 'Toggle the selected finding in the publish draft'], ['Esc', 'Close the active dialog']].map(([key, description]) =>
        <div key={key}><dt><kbd>{key}</kbd></dt><dd>{description}</dd></div>)}
    </dl> : <form className="cr-jump-form" onSubmit={(e) => {
      e.preventDefault()
      if (jump(path, Number(line), side)) dismiss()
      else setError(true)
    }}>
      <label>File<select className="inp" aria-label="File" value={path} onChange={(e) => { setPath(e.target.value); setError(false) }}>
        {paths.map((p) => <option key={p}>{p}</option>)}
      </select></label>
      <div>
        <label>Line number<input className="inp" autoFocus type="number" min={1} value={line} onChange={(e) => { setLine(e.target.value); setError(false) }} required /></label>
        <label>Revision<select className="inp" aria-label="Revision" value={side} onChange={(e) => { setSide(e.target.value as typeof side); setError(false) }}>
          <option value="RIGHT">After changes</option><option value="LEFT">Before changes</option>
        </select></label>
      </div>
      {error && <p role="alert" className="cr-error">That line is outside the available diff hunks.</p>}
      <button className="btn pr" type="submit" disabled={!path || !line}>Jump</button>
    </form>}
  </dialog>
}
