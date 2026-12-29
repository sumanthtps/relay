import { useMemo, useState } from 'react'
import { I } from '../icons'
import { api, safe, toast, useStore } from '../store'
import { localModelName } from '../../../shared/localModels'
import { splitDiffByFile } from '../../../shared/reviewDiff'
import { instantFacts, untested } from '../../../shared/reviewFacts'
import { asMarkdown, DEPTHS, LATER, laterAt, planUse, tokens, type Depth } from '../../../shared/reviewReport'
import { useRoom } from './ctx'
import { Lost, useAsked } from './Lost'
import { ago, fileName } from './model'
import { openLink, Tool } from './Notes'
import { Head, Item } from './Setup'

const SAYS: Record<Depth, string> = { light: 'One reviewer reads the code, not the tests or docs.', normal: 'Your reviewers share the files. The riskiest part is read twice.', deep: 'All the code is read twice or more.' }

export function DepthPick({ id }: { id?: string }) {
  const { cfg, setCfg } = useRoom()
  const plans = cfg.reviewers.filter((r) => !localModelName(r.model)).length
  const guess = useAsked(id ?? null, () => api.call('crGuess', id!), JSON.stringify([cfg.reviewers, cfg.consolidator, cfg.oneReadsAll, cfg.ignore]))
  return <div className="isle-depth"><div className="isle-seg" role="group" aria-label="How deep to read">{(Object.keys(DEPTHS) as Depth[]).map((d) => <button key={d} type="button" aria-pressed={cfg.depth === d} onClick={() => setCfg({ depth: d })}>{DEPTHS[d]}</button>)}</div>
    <small role="status">{cfg.depth === 'deep' && plans < 2 ? 'This needs a second reviewer on your plans.' : SAYS[cfg.depth]}{guess.value ? ` Roughly ${tokens(guess.value[cfg.depth])}.` : ''}</small></div>
}

export function PlanUsed() {
  const r = useRoom().isle!.review!, catalog = useStore((s) => s.catalog)
  const used = planUse(r, (id) => catalog.find((m) => m.id === id)?.engine ?? null)
  if (!used.length) return null
  return <p className="isle-sofar">{r.mode?.depth && r.mode.depth !== 'normal' ? `${DEPTHS[r.mode.depth]} review. ` : ''}Used {used.map((u) => `${tokens(u.tokens)} of ${u.engine === 'claude' ? 'Claude' : 'ChatGPT'}`).join(' and ')}.</p>
}

export function Glance() {
  const { isle, leaves, go, diff } = useRoom(), r = isle!.review!, tag = isle!.tag
  const facts = useMemo(() => instantFacts(splitDiffByFile(diff).filter((f) => !tag || f.path.startsWith(tag)).map((f) => f.diff).join(''), r.files ?? []), [diff, r.files, tag])
  const bare = useMemo(() => untested((r.files ?? []).filter((f) => leaves.some((l) => l.path === f.path))), [r.files, leaves])
  const uses = (r.uses ?? []).filter((u) => !tag || u.file.startsWith(tag))
  if (!facts.length && !bare.length && !uses.length) return null
  return <><h4>At a glance</h4>
    {facts.map((f) => <button key={f.kind + f.text} type="button" className="isle-li" onClick={() => go({ file: f.file, line: f.line })}><span className={`lead ${f.tone}`}><I n={f.tone ? 'warn' : 'none'} s={16} /></span><span>{f.text}</span><span className="end">{fileName(f.file)}</span></button>)}
    {uses.map((u) => <details key={u.name} className="isle-checks"><summary className="isle-li"><span className={`lead ${u.how === 'gone' ? 'no' : ''}`}><I n="link" s={16} /></span><span><code>{u.name}</code> {u.how === 'gone' ? 'was removed, but its name is still used' : 'changed, and other files use it'}</span><span className="end">{u.at.length}</span></summary>
      {u.at.map((x) => <div key={x.file + x.line} className="isle-li"><span className="lead" /><span>{x.file}, line {x.line}<small><code>{x.text}</code></small></span></div>)}</details>)}
    {bare.length > 0 && <details className="isle-checks"><summary className="isle-li" title="Looks for a test file with the same name in this change"><span className="lead"><I n="flask" s={16} /></span><span>{bare.length === 1 ? 'One file changed without a test of its own' : `${bare.length} files changed without a test of their own`}</span></summary>
      {bare.map((path) => <button key={path} type="button" className="isle-li" onClick={() => go({ file: path, line: null })}><span className="lead" /><span>{fileName(path)}<small>{path}</small></span></button>)}</details>}</>
}

const STATE = {
  ready: ['check', 'yes', 'Nothing stops it from merging'], conflict: ['x', 'no', 'It conflicts with'], behind: ['none', '', 'It is behind'], draft: ['none', '', 'It is still a draft'],
  closed: ['none', '', 'It is closed'], waiting: ['clock', '', 'GitHub still needs a review or a check'], unknown: ['clock', '', 'GitHub is still working out whether it can merge']
} as const
export function Merging() {
  const { isle, leaves } = useRoom(), url = isle!.url
  const mine = leaves.map((l) => l.path.slice(isle!.tag.length))
  const got = useAsked(url && mine.length ? url : null, () => api.call('crStanding', url, mine), isle!.review?.pr.commit)
  if (!got.value) return <Lost {...got} what="Thunder could not check whether it can merge." />
  const { state, base, others } = got.value, [icon, tone, says] = STATE[state]
  return <><h4>Merging</h4><Item lead={<span className={tone}><I n={icon} s={16} /></span>} title={state === 'conflict' || state === 'behind' ? `${says} ${base}` : says} />
    {others.length > 0 && <details className="isle-checks"><summary className="isle-li"><span className="lead"><I n="pr" s={16} /></span><span>{others.length === 1 ? 'Another open pull request changes' : `${others.length} other open pull requests change`} the same files</span></summary>
      {others.map((o) => <button key={o.number} type="button" className="isle-li" title="Open on GitHub" onClick={() => openLink(o.url)}><span className="lead" /><span>{o.title}<small>#{o.number}{o.author && ` from ${o.author}`}, {o.files.slice(0, 3).map(fileName).join(', ')}{o.files.length > 3 ? ` and ${o.files.length - 3} more` : ''}</small></span></button>)}</details>}</>
}

export function Commits() {
  const { commits, readCommit } = useRoom()
  if (!commits.value) return <Lost {...commits} what="The commits could not be loaded." />
  if (commits.value.length < 2) return null
  return <details className="isle-checks isle-commits"><summary className="isle-li"><span className="lead"><I n="history" s={16} /></span><span>Read one commit at a time</span><span className="end">{commits.value.length}</span></summary>
    {commits.value.map((c) => <button key={c.sha} type="button" className="isle-li" onClick={() => readCommit(c.sha)}><span className="lead" /><span>{c.title}<small>{c.author}{c.at && `, ${ago(Date.parse(c.at)).toLowerCase()}`}</small></span></button>)}</details>
}

export function Later() {
  const { isle, cfg, putCfg } = useRoom(), i = isle!, until = cfg.later[i.key]?.until
  const [open, setOpen] = useState(false)
  if (!i.url) return null
  const put = async (at: number | null) => { const next = await safe(api.call('crLater', i.url, i.title, at)); if (next) { putCfg(next); setOpen(false) } }
  const day = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  if (until && until > Date.now()) return <div className="isle-new"><span>Put aside until {day(until)}</span><button type="button" className="btn sm" onClick={() => void put(null)}>Bring it back</button></div>
  return open ? <div className="isle-row" role="group" aria-label="Remind me">{LATER.map(([label, days]) => <button key={label} type="button" className="btn sm" title={day(laterAt(days))} onClick={() => void put(laterAt(days)).then(() => toast('Thunder will remind you'))}>{label}</button>)}<Tool icon="x" label="Close" onClick={() => setOpen(false)} /></div>
    : <button type="button" className="btn gh sm" onClick={() => setOpen(true)}><I n="clock" s={14} />Remind me later</button>
}

export function CopyReview() {
  const r = useRoom().isle!.review!
  return <button type="button" className="btn gh sm" title="As Markdown, for a message or a document" onClick={() => void navigator.clipboard.writeText(asMarkdown(r)).then(() => toast('Copied'), () => toast('It could not be copied'))}><I n="copy" s={14} />Copy the review</button>
}

export function Saved({ text, put }: { text: string; put: (text: string) => void }) {
  const { cfg, setCfg } = useRoom(), words = text.trim()
  const [open, setOpen] = useState(false)
  return <><Tool icon="note" label="Saved replies" on={open} onClick={() => setOpen(!open)} />
    {open && <div className="isle-saved" role="group" aria-label="Saved replies">{cfg.replies.map((x) => <div key={x}><button type="button" className="isle-plain" onClick={() => { put(words ? `${text.trimEnd()}\n${x}` : x); setOpen(false) }}>{x}</button><Tool icon="x" label={`Remove: ${x}`} onClick={() => { const all = cfg.replies; setCfg({ replies: all.filter((y) => y !== x) }); toast('Removed', () => setCfg({ replies: all })) }} /></div>)}
      {words && !cfg.replies.includes(words) ? <button type="button" className="btn sm" disabled={cfg.replies.length >= 30} onClick={() => setCfg({ replies: [...cfg.replies, words.slice(0, 4000)] })}><I n="plus" s={13} />Save what you wrote</button> : !cfg.replies.length && <small>Write something, then save it here to use again.</small>}</div>}</>
}

const KEYS = [['J', 'Next problem'], ['K', 'Previous problem'], ['N', 'Next file'], ['B', 'Previous file'], ['M', 'Mark the file as read, or not read'], ['/', 'Find in the changes'], ['P', 'Prove the open problem with a test'], ['F', 'Show its fix in the code'], ['X', 'Drop it'], ['⇧ click', 'On a line number, comment on several lines'], ['Esc', 'Go back'], ['?', 'Show this list']]
export const KeysPane = () => <><Head title="Keys while you read" />{KEYS.map(([key, says]) => <Item key={key} title={says}><kbd className="isle-key">{key}</kbd></Item>)}</>

