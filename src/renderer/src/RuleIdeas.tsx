import { useEffect, useState } from 'react'
import { api, safe, toast } from './store'
import type { RuleIdea } from '../../shared/rules'

const HEARD = ['', '', 'twice', 'three times', 'four times', 'five times']

function Idea({ projectId, x, done }: { projectId: string; x: RuleIdea; done: (instructions: string | null) => void }) {
  const [text, setText] = useState(x.text)
  const settle = async (rule: string | null) => {
    const now = await safe(api.call('settleRule', projectId, x.id, rule))
    if (now === null) return
    if (rule) toast('Claude and Codex both follow this from now on')
    done(rule ? now : null)
  }
  return <form className="tn-ask" aria-label="Suggested rule" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void settle(text.trim()) }}>
    <p>You’ve said this {HEARD[x.times] ?? `${x.times} times`}. Make it a rule here?</p>
    <div className="rule-row"><input className="inp" aria-label="Rule" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="btn" disabled={!text.trim()}>Add rule</button>
      <button type="button" className="btn gh" title="Thunder won’t suggest this one again" onClick={() => void settle(null)}>No</button></div>
  </form>
}

export function RuleIdeas({ projectId, stamp, one, onAdd }: { projectId: string; stamp?: unknown; one?: boolean; onAdd?: (instructions: string) => void }) {
  const [list, setList] = useState<RuleIdea[]>([])
  useEffect(() => {
    let current = true
    void api.call('ruleIdeas', projectId).then((l) => { if (current) setList(l) }, () => {})
    return () => { current = false }
  }, [projectId, stamp])
  if (!list.length) return null
  return <div className="rules">{(one ? list.slice(0, 1) : list).map((x) => <Idea key={x.id} projectId={projectId} x={x} done={(now) => { setList((l) => l.filter((y) => y.id !== x.id)); if (now !== null) onAdd?.(now) }} />)}</div>
}
