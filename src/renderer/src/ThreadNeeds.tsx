import { I } from './icons'
import { ApprovalCard } from './Chat'
import { NeedActions } from './river/views'
import { api, safe, set, useKept } from './store'
import { canSteer } from '../../shared/waves'
import type { Need } from '../../shared/sidebar'
import type { Plan } from '../../shared/types'

// What a thread asked the person for when it finished. An answer goes to that thread, which then carries on.
export function ThreadAsk({ plan, reply }: { plan: Plan; reply?: boolean }) {
  const [text, setText] = useKept(`thread:${plan.id}`, '')
  const send = async () => {
    const t = text.trim()
    if (t && await safe<unknown>(api.call('steerThread', plan.id, t)) !== null) setText('')
  }
  return (
    <div className="tn-ask">
      {plan.asks!.map((x) => <p key={x}>{x}</p>)}
      <form onSubmit={(e) => { e.preventDefault(); void send() }}>
        {reply && canSteer(plan) && <input className="inp" aria-label={`Answer ${plan.title}`} placeholder="Answer" value={text} onChange={(e) => setText(e.target.value)} />}
        {reply && text.trim() ? <button type="submit" className="btn pr">Send</button>
          : <button type="button" className="btn" title="Takes it off your list without answering" onClick={() => void safe(api.call('updateThread', plan.id, { asks: [] }))}><I n="check" s={14} />Done</button>}
      </form>
    </div>
  )
}

const SHOWN = 3
const open = (id: string) => set({ openPlanId: id, pane: 'panel', browsing: false })

// The end of a project's chat: everything its threads wait for, answered right there.
export function ThreadNeeds({ list, all, showAll }: { list: Need[]; all: boolean; showAll: () => void }) {
  return (
    <section className="tn" aria-label="Threads that need you">
      <h3>Needs you</h3>
      {(all ? list : list.slice(0, SHOWN)).map((n) => {
        const p = n.plans[0]!
        return <div key={n.key} className="tn-one" role="group" aria-label={n.ask}>
          <button type="button" className="thread-link" title={`Open “${p.title}”`} onClick={() => open(p.id)}><span aria-hidden="true">↳</span><span className="tt">{p.title}</span></button>
          {n.approvals.length ? n.approvals.map((a) => <ApprovalCard key={a.id} a={a} />)
            : n.plans.length > 1 ? <div className="rv2-row"><button type="button" className="btn pr" title={p.status === 'draft' ? 'Claude and Codex will both try' : 'Claude and Codex both tried'} onClick={() => open(p.id)}>{p.status === 'draft' ? 'Race' : 'Compare'}</button></div>
              : <NeedActions plan={p} asks={[]} bare open={open} />}
        </div>
      })}
      {!all && list.length > SHOWN && <button type="button" className="btn gh" onClick={showAll}>{list.length - SHOWN} more</button>}
    </section>
  )
}
