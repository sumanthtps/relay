import { sources, type DiaRun, type DiaSettings, type Reads, type Source, type Unread } from '../../../shared/dia'
import { clock, dayWord } from '../../../shared/dia-day'
import { set } from '../store'
import { Row, Two, Words } from './bits'
import { openRun } from './run'
import { sourceName } from './text'

const open = (tab: string) => set({ settingsOpen: true, settingsTab: tab })
// The step that puts it right. Trying again is one button for all of them.
function Fix({ u }: { u: Unread }) {
  if (u.fix === 'choose') return <button className="btn" onClick={() => open('dia-ai')}>Choose apps</button>
  if (u.fix === 'connect') return <button className="btn" onClick={() => open('connectors')}>Open Connectors</button>
  return null
}
export const troubles = (s: DiaSettings, reads: Reads = {}) => s.sources.flatMap((id) => reads[id]?.trouble ?? [])
export const Unreads = ({ rows }: { rows: Unread[] }) => <><h3>What I couldn’t read</h3>{rows.map((u) => <Row key={u.source} title={sourceName(u.source)} sub={u.why}><Fix u={u} /></Row>)}</>

/* What she may read, when she last did, and what stopped her. */
export function Apps({ s, reads = {}, running, now, close }: { s: DiaSettings; reads?: Reads; running?: DiaRun; now: number; close: () => void }) {
  const bad = troubles(s, reads), others = sources.filter((id) => !s.sources.includes(id))
  const when = (t: number) => `${dayWord(t, now)} at ${clock(t)}`
  const line = (id: Source) => {
    const r = reads[id], last = r?.at ? `Last read ${when(r.at)}${r.found ? '' : ', nothing new'}` : 'Not read yet'
    return <Row key={id} title={sourceName(id)} sub={r?.trouble ? `${r.trouble.why} ${last}.` : last}>{r?.trouble && <Fix u={r.trouble} />}</Row>
  }
  return <Two left={<>
    <Words text={bad.length ? `I couldn’t read ${bad.map((u) => sourceName(u.source)).join(' and ')}.` : 'These are the apps I read for you.'} />
    <p>{s.enabled || s.ai ? `I check them every ${s.every === 1 ? 'hour' : `${s.every ?? 3} hours`} while Thunder is open, and when you ask about them.` : 'I look in them when you ask about them.'}</p>
    <div className="day-row"><button className="btn pr" disabled={!!running} onClick={() => void openRun('pending')}>{running ? 'Checking…' : 'Check now'}</button><button className="btn" onClick={close}>Close</button></div>
  </>} right={<>{s.sources.map(line)}{others.length > 0 && <Row title="Other apps" sub={others.map(sourceName).join(', ')}><button className="btn" onClick={() => open('dia-ai')}>Choose apps</button></Row>}</>} />
}
