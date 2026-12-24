import { useEffect, useState } from 'react'
import { FileDiffCard, useDiffOptions } from '../DiffView'
import { I } from '../icons'
import { SecretRows } from '../Secrets'
import { api, safe, useStore } from '../store'
import type { CareWork } from '../../../core/prCare'
import { ago } from './model'
import { openLink } from './Notes'
import { Item, Switch } from './Setup'

const LOOK: Record<CareWork['status'], [icon: string, tone: string, says: string]> = {
  working: ['refresh', '', 'Working'], done: ['check', 'yes', 'Pushed'], held: ['shield', 'no', 'Waiting for you'], left: ['none', '', 'Left for you'], failed: ['x', 'no', 'Not done']
}

function Work({ w, decide }: { w: CareWork; decide: (id: string, send: boolean) => void }) {
  const [open, setOpen] = useState(w.status === 'held')
  const [opts] = useDiffOptions()
  const [icon, tone, says] = LOOK[w.status]
  return <details className="isle-care" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary className="isle-li"><span className={`lead ${tone}`}><I n={icon} s={16} /></span><span>{w.title}<small>{says}, {ago(w.at).toLowerCase()}</small></span><span className="end"><I n="chev" s={13} /></span></summary>
    {open && <div>
      <p>{w.text}</p>
      {w.status === 'held' && <><p><b>This push looks like it contains {w.secrets?.length === 1 ? 'a secret' : 'secrets'}, so nothing was sent.</b></p><SecretRows list={w.secrets ?? []} />
        <div className="isle-row"><button type="button" className="btn pr sm" onClick={() => decide(w.id, false)}>Don’t push</button><button type="button" className="btn sm" onClick={() => decide(w.id, true)}>Push anyway</button></div></>}
      {w.files?.map((f) => <FileDiffCard key={f.path} {...f} review={null} comments={[]} opts={{ ...opts, mode: 'unified', wrap: true }} open toggle={() => {}} />)}
      {w.url && <button type="button" className="btn sm" onClick={() => openLink(w.url!)}>Open on GitHub</button>}
    </div>}
  </details>
}

export function Care({ url }: { url: string }) {
  const tick = useStore((s) => s.crTick)
  const [care, setCare] = useState<Awaited<ReturnType<typeof api.call<'crCare'>>> | null>(null)
  const [wait, setWait] = useState(false)
  useEffect(() => { let live = true; void api.call('crCare', url).then((c) => { if (live) setCare(c) }).catch(() => {}); return () => { live = false } }, [url, tick])
  if (!care) return null
  const ask = async (work: Promise<typeof care>) => { setWait(true); const c = await safe(work); setWait(false); if (c) setCare(c) }
  const stuck = care.on && !care.busy && care.work.some((w) => w.status === 'left' || w.status === 'failed')
  return <><h4>Look after it</h4>
    <Item title="Fix what comes up" sub="Failed checks, conflicts and small comments. It pushes to your branch and never merges."><Switch on={care.on} disabled={wait} label="Look after this pull request" flip={() => void ask(api.call('crSetCare', url, !care.on))} /></Item>
    {care.note && <p role="status">{care.note}</p>}
    {care.on && !care.work.length && !care.note && <p role="status">{care.busy || !care.lookedAt ? 'Looking now' : 'Nothing to fix. Thunder looks every five minutes while it is open.'}</p>}
    {care.work.map((w) => <Work key={w.id + w.status} w={w} decide={(id, send) => void ask(api.call('crCareDecide', url, id, send))} />)}
    {stuck && <div className="isle-more"><button type="button" className="btn sm" onClick={() => void safe(api.call('crCareAgain', url))}>Try again</button></div>}
  </>
}
