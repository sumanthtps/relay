import { sources, type DiaRun, type DiaSettings, type Reads, type Source, type Unread } from '../../../shared/dia'
import { clock, dayWord } from '../../../shared/dia-day'
import { Copy, X } from 'lucide-react'
import { SLACK_ADD, type SlackDrafts } from '../../../shared/slack'
import { api, safe, set } from '../store'
import { Icon, Row, Two, Words } from './bits'
import { openRun } from './run'
import { copyText, openLink, sourceName } from './text'

const open = (tab: string) => set({ settingsOpen: true, settingsTab: tab })
// The step that puts it right. Trying again is one button for all of them.
function Fix({ u }: { u: Unread }) {
  if (u.fix === 'choose') return <button className="btn" onClick={() => open('dia-ai')}>Choose apps</button>
  if (u.fix === 'connect') return <button className="btn" onClick={() => open('connectors')}>Open Connectors</button>
  return null
}
export const troubles = (s: DiaSettings, reads: Reads = {}) => s.sources.flatMap((id) => reads[id]?.trouble ?? [])
export const Unreads = ({ rows }: { rows: Unread[] }) => <><h3>What I couldn’t read</h3>{rows.map((u) => <Row key={u.source} title={sourceName(u.source)} sub={u.why}><Fix u={u} /></Row>)}</>

/* Replies waiting in Slack as drafts. Only you send them. */
const flip = (on: boolean) => void safe(api.call('diaConfigure', { slackDrafts: on }))
export const freshDrafts = (slack?: SlackDrafts) => slack?.on ? slack.drafts.filter((d) => !d.opened).length : 0
function SlackReplies({ slack, now }: { slack: SlackDrafts; now: number }) {
  const line = !slack.on ? 'When someone sends you a direct message, I write a reply and leave it there as a draft. I never send it.'
    : slack.state === 'add' ? 'Slack isn’t in your ChatGPT yet. Add it there, then check again.'
    : slack.state === 'trouble' ? slack.why
    : slack.checked ? `Looked at ${clock(slack.checked)}. ${slack.drafts.length ? 'You send them in Slack.' : 'No new messages to answer.'}` : 'Looking in Slack…'
  return <div className="day-slack" role="group" aria-label="Slack replies">
    <Row title="Draft replies in Slack" sub={line}><div className="day-acts">
      {slack.on && slack.state === 'add' && <button className="btn pr" onClick={() => openLink(SLACK_ADD)}>Add Slack</button>}
      {slack.on && <button className="btn" disabled={slack.busy} onClick={() => void safe(api.call('slackCheck'))}>{slack.busy ? 'Checking…' : 'Check'}</button>}
      <button className="btn" onClick={() => flip(!slack.on)}>{slack.on ? 'Turn off' : 'Turn on'}</button></div>
    </Row>
    {slack.on && slack.drafts.map((d) => <Row key={d.id} title={d.who} sub={<><span className="said">{d.text}</span>{`${d.saved ? 'Saved in Slack' : 'Written'} ${dayWord(d.at, now)} at ${clock(d.at)}.${d.saved ? '' : ` ${d.why} Copy this one if you want it.`}`}</>}><div className="day-acts">
      {d.link && <button className="btn" onClick={() => { openLink(d.link); void safe(api.call('slackOpened', d.id)) }}>Open</button>}
      <Icon label={`Copy the reply to ${d.who}`} onClick={() => void copyText(d.text, 'Reply')}><Copy size={15} /></Icon>
      <Icon label={`Remove the reply to ${d.who} from this list`} onClick={() => void safe(api.call('slackForget', d.id))}><X size={15} /></Icon></div>
    </Row>)}
  </div>
}

/* What she may read, when she last did, and what stopped her. */
export function Apps({ s, reads = {}, slack, running, now, close }: { s: DiaSettings; reads?: Reads; slack?: SlackDrafts; running?: DiaRun; now: number; close: () => void }) {
  const bad = troubles(s, reads), others = sources.filter((id) => !s.sources.includes(id))
  const when = (t: number) => `${dayWord(t, now)} at ${clock(t)}`
  const line = (id: Source) => {
    const r = reads[id], last = r?.at ? `Last read ${when(r.at)}${r.found ? '' : ', nothing new'}` : 'Not read yet'
    return <Row key={id} title={sourceName(id)} sub={r?.trouble ? `${r.trouble.why} ${last}.` : last}>{r?.trouble && <Fix u={r.trouble} />}</Row>
  }
  return <Two left={<>
    <Words text={bad.length ? `I couldn’t read ${bad.map((u) => sourceName(u.source)).join(' and ')}.` : s.sources.length ? 'These are the apps I read for you.' : 'Choose the apps I may read.'} />
    <p>{s.enabled || s.ai ? `I check them every ${s.every === 1 ? 'hour' : `${s.every ?? 3} hours`} while Thunder is open, and when you ask about them.` : 'I look in them when you ask about them.'}</p>
    <div className="day-row"><button className="btn pr" disabled={!!running} onClick={() => void openRun('pending')}>{running ? 'Checking…' : 'Check now'}</button><button className="btn" onClick={close}>Close</button></div>
  </>} right={<>{slack && <SlackReplies slack={slack} now={now} />}{s.sources.map(line)}{others.length > 0 && <Row title="Other apps" sub={others.map(sourceName).join(', ')}><button className="btn" onClick={() => open('dia-ai')}>Choose apps</button></Row>}</>} />
}
