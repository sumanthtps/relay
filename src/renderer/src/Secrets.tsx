import type { ApprovalRequest } from '../../shared/types'

export function SecretRows({ list }: { list: NonNullable<ApprovalRequest['secrets']> }) {
  return <ul className="secret-rows" aria-label="Possible secrets">{list.map((f) => <li key={f.id}><b>{f.kind}</b><span className="mono" title={f.file}>{f.file}{f.file === 'Commit message' ? '' : `, line ${f.line}`}</span></li>)}</ul>
}
