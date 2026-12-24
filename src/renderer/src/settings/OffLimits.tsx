import { useEffect, useMemo, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { DiaApp } from '../../../shared/dia-light'
import { api, safe } from '../store'

// The apps Dia never looks at or touches.
export function OffLimits({ apps, save }: { apps: DiaApp[]; save: (apps: DiaApp[]) => void }) {
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [all, setAll] = useState<(DiaApp & { icon: string })[]>()
  const wanted = adding || apps.length > 0
  useEffect(() => { if (wanted && !all) void safe(api.call('diaMacApps')).then((x) => setAll(x ?? [])) }, [wanted, all])
  const icon = (id: string) => all?.find((a) => a.id === id)?.icon
  const picture = (a: DiaApp) => icon(a.id) ? <img src={icon(a.id)} alt="" width={20} height={20} /> : <i aria-hidden="true">{a.name[0]}</i>
  const left = useMemo(() => (all ?? []).filter((a) => !apps.some((x) => x.id === a.id) && a.name.toLowerCase().includes(query.trim().toLowerCase())), [all, apps, query])
  const close = () => { setAdding(false); setQuery('') }
  return <div className="st-off">
    <div>
      {apps.length > 0 && <div role="list" aria-label="Apps she never touches">{apps.map((a) => <span key={a.id} role="listitem">{picture(a)}{a.name}
        <button type="button" className="ib" aria-label={`Let her use ${a.name} again`} title="Remove" onClick={() => save(apps.filter((x) => x.id !== a.id))}><X size={13} /></button></span>)}</div>}
      {!adding && <button type="button" className="btn" onClick={() => setAdding(true)}><Plus size={14} />Add an app</button>}
    </div>
    {adding && <section onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close() } }}>
      <header><input className="inp" autoFocus aria-label="Find an app" placeholder="Find an app" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="btn" onClick={close}>Done</button></header>
      <div>{left.map((a) => <button key={a.id} type="button" onClick={() => save([...apps, { id: a.id, name: a.name }])}>{picture(a)}{a.name}</button>)}
        {!all && <p>Finding your apps</p>}{all && !left.length && <p>No app by that name.</p>}</div>
    </section>}
  </div>
}
