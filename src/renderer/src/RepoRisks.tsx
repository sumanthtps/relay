import { useEffect, useState } from 'react'
import { I } from './icons'
import { api, safe, toast } from './store'
import type { RepoRisk } from '../../shared/repoRisk'
import type { ApprovalRequest } from '../../shared/types'
import './repo-risks.css'

function Risks({ list, allowed }: { list: RepoRisk[]; allowed?: string[] }) {
  return <ul className="risks scroll" tabIndex={0} aria-label="What it does by itself">{list.map((r) => <li key={r.id}>
    <b>{r.title}</b>{allowed && <em>{allowed.includes(r.id) ? 'Allowed' : 'Will ask'}</em>}
    <code>{r.detail}</code><small>{r.file}</small>
  </li>)}</ul>
}

export function RiskCard({ a }: { a: ApprovalRequest }) {
  const { folder, list, changed } = a.risks!
  const decide = (d: 'allow_once' | 'deny') => void safe(api.call('resolveApproval', a.id, d))
  return (
    <div className="card rise risk-card" role="group" aria-label="Safety check">
      <h4><I n="shield" s={16} />{changed ? `${folder} has something new that acts by itself` : `Open ${folder}?`}</h4>
      <p>{changed ? 'Nothing has run yet. Allow it only if you expected this.' : `Nothing has run yet. Once ${a.engine === 'claude' ? 'Claude' : 'Codex'} opens this folder, these happen without asking.`}</p>
      <Risks list={list} />
      <div className="risk-foot">
        <button type="button" className="btn dn" onClick={() => decide('deny')}>Don’t open</button>
        <button type="button" className="btn pr" onClick={() => decide('allow_once')}>{changed ? 'Allow' : 'Open it'}</button>
      </div>
    </div>
  )
}

export function RepoSafety({ projectId }: { projectId: string }) {
  const [found, setFound] = useState<{ list: RepoRisk[]; allowed: string[] } | null>(null)
  const load = () => safe(api.call('projectRisks', projectId)).then(setFound)
  useEffect(() => { void load() }, [projectId])
  if (!found) return null
  const some = found.list.some((r) => found.allowed.includes(r.id))
  return <>
    <div className="srow-d">{found.list.length ? 'These act by themselves once Claude or Codex opens the project. Thunder asks first, and again when one changes.' : 'Nothing here acts by itself or hides text. Thunder looks again before every chat.'}</div>
    {found.list.length > 0 && <Risks list={found.list} allowed={found.allowed} />}
    {some && <button type="button" className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => void safe(api.call('forgetRisks', projectId)).then(() => { toast('Thunder will ask again'); void load() })}>Ask me again</button>}
  </>
}
