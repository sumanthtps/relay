import { useEffect, useState } from 'react'
import { I } from '../icons'
import { api, openSession, safe, toast, useStore, useKept } from '../store'
import type { CodeReview, ReviewComment } from '../../../core/codereview'
import type { QueueReviewer } from '../../../core/pullQueues'
import { Care } from './Care'
import { useRoom } from './ctx'
import { SetsButton } from './Sets'
import { Commits, CopyReview, DepthPick, Glance, Later, Merging, PlanUsed } from './Extras'
import { Lost, useAsked } from './Lost'
import type { PrThread } from '../../../core/codereview'
import { ago, commentsOf, fileName, level, openComment, says, stateOf, toLookAt, together, type Isle } from './model'
import { Dot, openLink, takeBack, Words } from './Notes'
import { CheckRows, Head, Item, reviewerName, Switch } from './Setup'

export function Faces({ list, me }: { list: QueueReviewer[]; me: string }) {
  if (!list.length) return null
  const text = list.map((v) => says(v, me))
  return <span className="isle-faces" role="img" aria-label={text.join('. ')} title={text.join('\n')}>{list.slice(0, 5).map((v) => <i key={v.name} className={v.state}>{v.name === me ? 'You' : v.name.slice(0, 2)}</i>)}{list.length > 5 && <i>+{list.length - 5}</i>}</span>
}

export async function askPerson(url: string, name: string, done: () => void) {
  toast(`Asking ${name} on GitHub, as you`, () => void takeBack(`ask:${url}:${name}`))
  if (await safe(api.call('crAskPerson', url, name))) { toast(`${name} is asked`); done() }
}

function People({ isle }: { isle: Isle }) {
  const { me, refresh } = useRoom()
  const [people, setPeople] = useState<string[] | null>(null)
  const [find, setFind] = useState('')
  const said = { approved: 'Approved', changes: 'Asked for changes', commented: 'Commented', waiting: 'Not reviewed yet' }
  if (!isle.reviewers.length && !isle.mine) return null
  const list = (people ?? []).filter((p) => p !== me && !isle.reviewers.some((v) => v.name === p) && p.toLowerCase().includes(find.toLowerCase()))
  return <><h4>Reviewers</h4>
    {isle.reviewers.map((v) => <Item key={v.name} lead={<Faces list={[v]} me={me} />} title={v.name === me ? 'You' : v.name} sub={`${said[v.state]}${v.at ? `, ${ago(Date.parse(v.at)).toLowerCase()}` : ''}`}>{isle.mine && v.state !== 'approved' && /^[\w-]+$/.test(v.name) && <button type="button" className="btn sm" title="Asks for a review again on GitHub, as you" onClick={() => void askPerson(isle.url, v.name, refresh)}>{v.state === 'waiting' ? 'Remind' : 'Ask again'}</button>}</Item>)}
    {isle.mine && (people ? <>{people.length > 8 && <input className="isle-find" aria-label="Find a person" placeholder="Find" autoFocus value={find} onChange={(e) => setFind(e.target.value)} />}<div className="isle-more">{list.slice(0, 12).map((p) => <button key={p} type="button" className="btn sm" onClick={() => { setPeople(null); void askPerson(isle.url, p, refresh) }}>{p}</button>)}{!list.length && <small>Nobody else to ask here.</small>}</div></>
      : <div className="isle-more"><button type="button" className="btn sm" onClick={() => void safe(api.call('crPeople', isle.url)).then(setPeople)}><I n="plus" s={13} />Ask someone</button></div>)}</>
}

function Builds({ id }: { id: string }) {
  const asked = useAsked(id, () => api.call('crChecks', id)), groups = asked.value, runs = groups?.flatMap((g) => g.runs) ?? []
  const lost = <Lost {...asked} what="The checks could not be loaded." why={asked.why ?? groups?.find((g) => g.error)?.why} />
  if (!runs.length) return lost
  const bad = runs.filter((r) => ['failure', 'timed_out', 'action_required', 'startup_failure'].includes(r.conclusion ?? '')), waiting = runs.filter((r) => r.status !== 'completed')
  return <><h4>On GitHub</h4>{lost}{bad.map((r) => <button key={r.id} type="button" className="isle-li" onClick={() => { if (r.url) openLink(r.url) }}><span className="lead no"><I n="x" s={16} /></span><span>{r.name}</span><span className="end">Failed</span></button>)}
    <Item lead={<span className={bad.length ? '' : 'yes'}><I n={bad.length ? 'none' : waiting.length ? 'clock' : 'check'} s={16} /></span>} title={waiting.length ? `${waiting.length} still running` : `${runs.length - bad.length} of ${runs.length} passed`} /></>
}

// Says plainly how much of the change a reviewer saw.
function ReadSoFar({ r, go }: { r: CodeReview; go: (path: string) => void }) {
  const ignored = new Set(r.coverage?.filter((f) => f.status === 'ignored' || f.status === 'outside-selection' && !r.mode?.onlyNew).map((f) => f.path)), files = (r.files ?? []).filter((f) => !ignored.has(f.path)), unread = files.filter((f) => !f.read)
  if (!files.length || !r.reviewers.length) return null
  if (!unread.length) return <p className="isle-sofar">{files.length === 1 ? 'The changed file was read.' : `All ${files.length} files were read.`}{ignored.size ? ` ${ignored.size} left out on purpose.` : ''}</p>
  return <details className="isle-unread"><summary>No reviewer read {unread.length} of {files.length} files.</summary>{unread.map((f) => <button key={f.path} type="button" className="isle-li" onClick={() => go(f.path)}><span className="lead" /><span>{fileName(f.path)}<small>{f.why}</small></span></button>)}</details>
}

function Running({ isle }: { isle: Isle }) {
  const r = isle.review!, catalog = useStore((s) => s.catalog), merging = r.consolidator?.status === 'running', at = r.reviewers.filter((x) => x.status === 'running').length
  const words = ['No reviewer is', 'One reviewer is', 'Two reviewers are', 'Three reviewers are', 'Four reviewers are', 'Five reviewers are', 'Six reviewers are']
  return <><h3 role="status">{merging ? `${reviewerName(r.consolidator!.model, catalog)} is checking what they found.` : r.files?.length && at ? `${words[at]} reading.` : `${r.stage}.`}</h3>
    {r.reviewers.map((x) => <Item key={x.model} dim={x.status === 'failed' || x.status === 'skipped'} lead={<Dot local={x.local} />} title={reviewerName(x.model, catalog)}
      sub={x.status === 'failed' ? x.error || 'Stopped' : <span className={`isle-bar${x.status === 'running' && x.progress === undefined ? ' busy' : ''}`}><i style={{ width: `${x.status === 'done' ? 100 : (x.progress ?? 0) * 100}%` }} /></span>}>
      {x.status === 'done' ? x.found ? `${x.found} found` : 'Nothing found' : x.status === 'skipped' ? 'Nothing for it here' : x.local ? 'On this Mac' : x.reads === 'risky' ? 'Risky files' : x.reads === 'part' ? `${x.files} of ${isle.review!.files?.length ?? x.files} files` : 'Every file'}</Item>)}
    <div className="isle-row"><button type="button" className="btn" onClick={() => void safe(api.call('crStop', r.id))}>Stop</button></div></>
}

export function MainPane({ read }: { read: () => void }) {
  const room = useRoom(), { isle, isles, leaves, me, seen, go, pane, start, again, since } = room, r = isle!.review
  const catalog = useStore((s) => s.catalog)
  const [sure, setSure] = useState(false)
  useEffect(() => setSure(false), [r?.id])
  const i = isle!
  if (!r) return <><h3>{i.title}</h3>{room.lost.open.why === undefined ? <p role="status">Opening the pull request</p> : <Lost {...room.lost.open} />}<People isle={i} />{i.mine && i.url && <Care url={i.url} />}</>
  const comments = commentsOf(i), found = comments.filter((c) => !c.aside && !c.fixedBy).sort((a, b) => +!openComment(a) - +!openComment(b) || level(a) - level(b)), aside = comments.filter((c) => c.aside && openComment(c)), count = toLookAt(i).length
  const unread = leaves.filter((l) => l.kind !== 'quiet' && seen(l.path) < 1).length, all = leaves.filter((l) => l.kind !== 'quiet').length
  const fixed = comments.filter((c) => c.fixedBy), waiting = room.threads.filter((t) => !t.resolved && t.comments.length && !comments.some((c) => t.comments.some((x) => x.id === c.githubId))), answered = waiting.filter((t) => t.answered)
  const said = (t: PrThread) => <button key={t.id} type="button" className="isle-li" onClick={() => go({ file: i.tag + t.path, line: t.line, id: t.id })}><span className="lead"><Dot tone={t.answered ? 4 : 'no'} /></span><span>{t.comments[0]!.body.slice(0, 160)}<small>{t.comments[0]!.author}</small></span><span className="end">{fileName(t.path)}</span></button>
  const row = (c: ReviewComment) => <button key={c.id} type="button" className={`isle-li${c.disposition === 'false-positive' ? ' x' : ''}`} onClick={() => go({ file: c.file, line: c.line, id: c.id })}><span className="lead"><Dot tone={level(c)} /></span><span><Words text={c.title} /></span><span className="end">{c.sending ? 'Sending' : c.resolved ? 'Resolved' : c.published ? 'On GitHub' : c.disposition === 'false-positive' ? 'Dropped' : fileName(c.file)}</span></button>
  const urls = [r.pr, ...(r.related ?? [])].map((p) => p.url), group = r.related?.length ? together(r) : []
  const names = [...new Set((r.checks ?? []).map((c) => c.group))]
  const localOnly = r.reviewers.filter((x) => x.local).map((x) => reviewerName(x.model, catalog))

  const asked = () => {
    const sets = r?.mode?.sets ?? []
    if (!r?.asks?.length && !sets.length) return null
    const notes = new Set((room.cfg.apps[i.repo]?.notes ?? []).map((n) => n.text))
    return <><h4>You asked</h4>{sets.map((s) => <Item key={s.id} lead={<I n="note" s={16} />} title={s.name} sub={s.text.length > 140 ? `${s.text.slice(0, 140)}…` : s.text} />)}{r!.asks?.map((a) => <Item key={a.id} lead={<I n={a.status === 'reading' || a.status === 'waiting' ? 'refresh' : a.status === 'failed' ? 'warn' : 'chat'} s={16} />} title={a.text} sub={a.answer ? <Words text={a.answer} /> : a.status === 'sent' ? 'Every reviewer has it' : r!.status === 'running' ? 'They read this next' : 'Reading again'}>
      {i.repo.includes('/') && !a.file && <button type="button" className="btn sm" disabled={notes.has(a.text)} title={`Use this in every review of ${i.repo}`} onClick={() => void safe(api.call('crAddNote', i.repo, a.text)).then((c) => { room.putCfg(c); if (c) toast('Used in every review of this app') })}>{notes.has(a.text) ? 'Kept' : 'Keep'}</button>}</Item>)}</>
  }
  const linked = () => {
    if (!group.length) return null
    return <><h4>Read together</h4>{group.map((p, n) => { const other = isles.find((x) => x.key === p.url.toLowerCase()); return <button key={p.url} type="button" className="isle-li" aria-current={other === i} disabled={!other} onClick={() => other && room.open(other.key)}><span className="lead ord">{n + 1}</span><span>{other?.title ?? p.title}<small>{p.repo} #{p.number}</small></span><span className="end">{other === i ? 'Open now' : other ? stateOf({ ...other, mine: false }, me).text : ''}</span></button> })}
      <div className="isle-row"><button type="button" className="btn sm" title="Starts a separate review of each one" onClick={() => urls.forEach((u) => start([u], []))}>Read apart</button>{r?.order && <small>Merge in this order</small>}</div></>
  }

  if (r.status === 'running') return <><Running isle={i} />{asked()}{linked()}</>
  return <>
    {r.status === 'failed' ? <><h3>{r.error === 'Stopped' ? 'You stopped this review.' : 'This review stopped.'}</h3>{r.error !== 'Stopped' && <p role="alert">{r.error}</p>}</> : <h3 className={(r.summary || i.title).length > 180 ? 'long' : ''}><Words text={r.quick ? i.title : r.summary || (count ? i.title : 'Nothing stood out.')} /></h3>}
    {r.sendError && <p role="alert">{r.sendError}</p>}
    {!r.quick && r.status === 'done' && r.reviewers.filter((x) => x.status === 'failed').map((x) => <p key={x.model} role="alert">{reviewerName(x.model, catalog)} did not read this. {x.error}</p>)}
    {!r.quick && r.status === 'done' && <ReadSoFar r={r} go={(file) => go({ file, line: null })} />}
    {!r.quick && r.status === 'done' && <PlanUsed />}
    {r.consolidator?.status === 'failed' && r.status === 'done' && <p role="alert">What they found was not checked. {r.consolidator.error}</p>}
    <Lost {...room.lost.diff} />{room.lost.rest.map((l) => <Lost key={l.what} {...l} />)}
    {since && !!since.lines && <div className="isle-new"><span>{since.lines} {since.lines === 1 ? 'line' : 'lines'} changed since this was read{since.answered.length ? `. ${since.answered.length === 1 ? 'One comment was' : `${since.answered.length} comments were`} answered by a change` : ''}.</span><button type="button" className="btn sm pr" onClick={() => again(true)}>Read the new part</button></div>}
    <div className="isle-row">
      {r.status === 'failed' ? <button type="button" className="btn pr" onClick={() => again()}>Try again</button>
        : <button type="button" className={`btn${r.quick && !i.mine ? '' : ' pr'}`} onClick={read}>{unread && unread < all ? 'Keep reading' : 'Read it'}</button>}
      {r.quick && r.status === 'done' && <button type="button" className={`btn${i.mine ? '' : ' pr'}`} onClick={() => start(urls, [])}>Start the reviewers</button>}
      {!!r.walk?.length && r.status === 'done' && <button type="button" className="btn" onClick={room.walk}>Walk with Dia</button>}
      {!i.mine && !r.local && r.status === 'done' && !r.quick && !r.sent && <button type="button" className="btn" onClick={() => pane('send')}>{count ? 'Send review' : 'Approve'}</button>}
      {r.local?.sessionId && <button type="button" className="btn" onClick={() => void openSession(r.local!.sessionId)}>Open the chat</button>}
    </div>
    {r.quick && r.status === 'done' && <><DepthPick id={r.id} /><div className="isle-row"><SetsButton /></div></>}
    {found.some((c) => !c.unsettled) && <><h4>Found</h4>{found.filter((c) => !c.unsettled).map(row)}</>}
    {found.some((c) => c.unsettled) && <><h4>Worth a look, not proven</h4>{found.filter((c) => c.unsettled).map(row)}</>}
    {fixed.length > 0 && <><h4>Fixed since the last review</h4>{fixed.map((c) => <button key={c.id} type="button" className="isle-li" onClick={() => go({ file: c.file, line: c.line, id: c.id })}><span className="lead yes"><I n="check" s={16} /></span><span><Words text={c.title} /><small><Words text={c.fixedBy!} /></small></span><span className="end">{fileName(c.file)}</span></button>)}</>}
    {!!r.dropped?.length && <details className="isle-checks"><summary className="isle-li"><span className="lead"><I n="none" s={16} /></span><span>{r.dropped.length} left out after checking the code</span></summary>{r.dropped.map((x, n) => <button key={n} type="button" className="isle-li" onClick={() => go({ file: x.file, line: x.line })}><span className="lead" /><span><Words text={x.title} /><small><Words text={x.why} /></small></span></button>)}</details>}
    {aside.length > 0 && <><h4>Only {localOnly.join(' and ') || 'a local model'} said this</h4>{aside.map(row)}</>}
    {waiting.length > answered.length && <><h4>Open on GitHub</h4>{waiting.filter((t) => !t.answered).map(said)}</>}
    {answered.length > 0 && <details className="isle-checks"><summary className="isle-li"><span className="lead"><I n="chat" s={16} /></span><span>{answered.length === 1 ? 'One bot comment already has an answer' : `${answered.length} bot comments already have an answer`}</span></summary>{answered.map(said)}</details>}
    <Glance />{i.url && <Commits />}{i.url && <Merging key={`merge ${i.url}`} />}
    {asked()}{linked()}<People isle={i} />{i.mine && i.url && <Care key={i.url} url={i.url} />}
    {names.length > 0 && <><h4>Checks</h4>{names.map((name) => { const rows = r.checks!.filter((c) => c.group === name), told = rows.filter((c) => c.state !== 'none'), bad = told.filter((c) => c.state === 'no').length; return rows.some((c) => c.custom) ? <CheckRows key={name} rows={rows} /> : <details key={name} className="isle-checks"><summary className="isle-li"><span className={`lead ${bad ? 'no' : told.length ? 'yes' : ''}`}><I n={bad ? 'x' : told.length ? 'check' : 'none'} s={16} /></span><span>{name}</span><span className="end">{told.length ? `${told.filter((c) => c.state === 'yes').length} of ${told.length} hold` : 'Does not apply'}</span></summary><CheckRows rows={rows} /></details> })}</>}
    {!r.local && <div className="isle-more"><button type="button" className="btn sm" onClick={() => pane('setup')}><I n="plus" s={13} />Add a check</button></div>}
    <Builds id={r.id} />
    {!r.local && <><h4>What it knows</h4><button type="button" className="isle-li" onClick={() => pane('know')}><span className="lead"><I n="book" s={16} /></span><span>{i.repo.split('/')[1]}<small>{room.cfg.apps[i.repo]?.sources.filter((s) => s.on).map((s) => s.name).join(', ') || 'Nothing added yet'}</small></span><span className="end">{r.knew?.length ? `${r.knew.length} used` : ''}</span></button></>}
    <div className="isle-row last"><Later key={i.key} />{!r.quick && r.status === 'done' && <CopyReview />}</div>
    {!r.quick && <div className="isle-row">{r.status === 'done' && <button type="button" className="btn gh sm" onClick={() => again()}>Read all of it again</button>}<button type="button" className="btn gh sm" onClick={() => { if (!sure) return setSure(true); void safe(api.call('crDelete', r.id)).then(() => { room.shut(); room.refresh() }) }}>{sure ? 'Delete for good' : 'Delete this review'}</button></div>}
  </>
}

const EVENTS = [['COMMENT', 'Comment'], ['APPROVE', 'Approve'], ['REQUEST_CHANGES', 'Ask for changes']] as const
export function SendPane({ sent }: { sent: () => void }) {
  const { isle, leaves, seen, shown, cfg, setCfg, go } = useRoom(), r = isle!.review!
  const list = (r.comments ?? []).filter((c) => openComment(c) && !c.sending)
  const [off, setOff] = useState<string[]>(() => list.filter((c) => c.aside || c.unsettled).map((c) => c.id))
  const chosen = list.filter((c) => !off.includes(c.id))
  const [event, setEvent] = useState<(typeof EVENTS)[number][0]>(isle!.mine ? 'COMMENT' : chosen.some((c) => c.severity === 'high') ? 'REQUEST_CHANGES' : chosen.length ? 'COMMENT' : 'APPROVE')
  const [first] = useState(chosen.length || r.quick ? r.quick ? '' : r.summary : 'Looks good.')
  const [text, setText] = useKept(`summary:${r.id}`, first)
  const [share, setShare] = useState(false)
  const unread = leaves.filter((l) => l.kind !== 'quiet' && seen(l.path) < 1).length
  const send = async () => {
    const wait = api.call('crSendReview', r.id, event, chosen.map((c) => c.id), text, share ? cfg.slackChannel : undefined)
    sent()
    toast(event === 'APPROVE' && !chosen.length ? 'Approving as you' : 'Sending your review', () => void takeBack(r.id))
    const done = await safe(wait)
    if (done) setText(undefined)
    if (done) toast(done.left.length ? `Sent. ${done.left.length === 1 ? 'One comment stays' : `${done.left.length} comments stay`} here because its lines changed.` : 'On GitHub')
  }
  return <><Head title="Send review" />
    {!isle!.mine && <div className="isle-seg" role="group" aria-label="Verdict">{EVENTS.map(([k, label]) => <button key={k} type="button" aria-pressed={event === k} onClick={() => setEvent(k)}>{label}</button>)}</div>}
    <textarea className="isle-area" rows={5} aria-label="Summary" placeholder="Summary" value={text} onChange={(e) => setText(e.target.value)} />
    {list.map((c) => <Item key={c.id} dim={off.includes(c.id)} lead={<Dot tone={level(c)} />} title={<button type="button" className="isle-plain" onClick={() => go({ file: c.file, line: c.line, id: c.id })}><Words text={c.title} /></button>} sub={`${fileName(c.file)}${c.fix ? shown.has(c.id) ? ', with the fix' : ', with a suggested fix' : ''}`}><Switch on={!off.includes(c.id)} label={`Include ${c.title}`} flip={() => setOff((o) => o.includes(c.id) ? o.filter((x) => x !== c.id) : [...o, c.id])} /></Item>)}
    <Item title="Share the summary in Slack" sub={share ? <input className="isle-find" aria-label="Slack channel" placeholder="#channel" value={cfg.slackChannel} onChange={(e) => setCfg({ slackChannel: e.target.value })} /> : undefined}><Switch on={share} label="Share the summary in Slack" flip={() => setShare(!share)} /></Item>
    {!!r.related?.length && <p>Goes to {event === 'APPROVE' ? 'all' : 'the commented ones of'} {r.related.length + 1} pull requests.</p>}
    {unread > 0 && <p>You have not read {unread === 1 ? 'one file' : `${unread} files`}.</p>}
    <div className="isle-row"><button type="button" className="btn pr" title="Posts as you, in one message" disabled={(share && !cfg.slackChannel.trim()) || (event !== 'APPROVE' && !text.trim())} onClick={() => void send()}><I n="send" s={15} />Send as you</button></div></>
}
