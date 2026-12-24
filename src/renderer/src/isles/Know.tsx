import { useEffect, useState } from 'react'
import { ConnectorIcon, I } from '../icons'
import { api, safe, toast, useKept } from '../store'
import { MAX_SOURCES, SOURCE_NAMES, type AppNote, type SourceKind } from '../../../shared/reviewApps'
import { instructionsFor, scopeMatches } from '../../../shared/reviewGuidance'
import { useRoom } from './ctx'
import { ago } from './model'
import { Tool } from './Notes'
import { Head, Item, Switch } from './Setup'

const SourceIcon = ({ kind }: { kind: SourceKind }) => kind === 'repo' ? <I n="fork" s={17} /> : <ConnectorIcon name={kind} size={17} />

export function KnowPane() {
  const { cfg, putCfg, setCfg, isle, isles } = useRoom()
  const here = isle?.repo.includes('/') ? isle.repo : null
  const repos = here ? [here] : [...new Set([...Object.keys(cfg.apps), ...isles.map((i) => i.repo).filter((r) => r.includes('/'))])]
  const [picked, setPicked] = useState('')
  const [link, setLink] = useKept('know:link', '')
  const [syncing, setSyncing] = useState(false)
  const repo = here ?? (repos.includes(picked) ? picked : repos[0] ?? ''), app = cfg.apps[repo], sources = app?.sources ?? []
  const [note, setNote] = useKept(`know:${repo}`, '')
  const review = isle?.review, x = (i: number) => sources.length < 2 ? 180 : 30 + (i * 300) / (sources.length - 1)
  const sync = async (name = repo) => { setSyncing(true); putCfg(await safe(api.call('crSyncApp', name))); setSyncing(false) }
  const add = async () => {
    if (!link.trim()) return
    const isRepo = /github\.com\//i.test(link), done = await safe(api.call('crAddSource', isRepo && !here ? '' : repo, link.trim()))
    if (!done) return
    setLink('')
    putCfg(done.config)
    setPicked(done.repo)
    void sync(done.repo)
  }
  const older = [...instructionsFor(cfg).map((e) => ({ e, kind: 'instruction' as const })), ...cfg.memories.map((e) => ({ e, kind: 'memory' as const }))].filter(({ e }) => !e.archived && e.on && (!repo || scopeMatches(e.scope, [repo])))
  const putAway = async (kind: 'instruction' | 'memory', id: string, on: boolean) => { if (await safe(api.call('crEditGuidance', kind, { action: 'state', id, on })) !== null) putCfg(await safe(api.call('crConfig'))) }
  const forget = async (n: AppNote) => { putCfg(await safe(api.call('crForgetNote', repo, n.id))); toast('Forgotten', () => void safe(api.call('crRestoreNote', repo, n)).then(putCfg)) }
  useEffect(() => { setSyncing(false) }, [repo])
  return <><Head title={here ? `What it knows about ${here.split('/')[1]}` : 'What it knows'} />
    {!here && repos.length > 1 && <div className="isle-more" role="group" aria-label="App">{repos.map((r) => <button key={r} type="button" className={`btn sm${r === repo ? ' pr' : ''}`} aria-pressed={r === repo} onClick={() => setPicked(r)}>{r.split('/')[1]}</button>)}</div>}
    {sources.length > 0 && <div className={`isle-roots${syncing ? ' sync' : ''}`} aria-hidden="true"><svg viewBox="0 0 360 128">{sources.map((s, i) => <path key={s.id} className={s.on ? '' : 'off'} d={`M${x(i)} 44C${x(i)} 84 180 66 180 104`} />)}<path className="land" d="M118 118c12-3 17-19 31-19 9 0 12-11 24-11 15 0 18 14 30 15 13 1 20 11 39 15z" /></svg>{sources.map((s, i) => <i key={s.id} className={s.on ? '' : 'off'} style={{ left: `${x(i) / 3.6}%` }}><SourceIcon kind={s.kind} /></i>)}</div>}
    <form className="isle-link" onSubmit={(e) => { e.preventDefault(); void add() }}><input aria-label="Link to a source" placeholder={repo ? 'Paste a repo, Notion, Slack or Linear link' : 'Paste a GitHub repo link'} spellCheck={false} value={link} onChange={(e) => setLink(e.target.value)} disabled={sources.length >= MAX_SOURCES && !!here} /><button className="ib" title="Add" aria-label="Add this source" disabled={!link.trim()}><I n="send" s={16} /></button></form>
    {sources.map((s) => <Item key={s.id} dim={!s.on} lead={<SourceIcon kind={s.kind} />} title={s.name} sub={syncing && s.on ? 'Reading what changed' : s.error ? <span role="alert">{s.error}</span> : !s.on ? 'Not used' : `${SOURCE_NAMES[s.kind]}${s.syncedAt ? `, ${ago(s.syncedAt).toLowerCase()}` : ', not read yet'}`}>
      <Tool icon="trash" label={`Remove ${s.name}`} onClick={() => { const before = cfg.apps; void safe(api.call('crEditSource', repo, s.id, null)).then(putCfg); toast('Removed', () => setCfg({ apps: before })) }} />
      <Switch on={s.on} label={s.name} flip={() => void safe(api.call('crEditSource', repo, s.id, !s.on)).then(putCfg)} /></Item>)}
    {sources.some((s) => s.on) && <div className="isle-more"><button type="button" className="btn sm" disabled={syncing} onClick={() => void sync()}><I n="refresh" s={13} />{syncing ? 'Syncing' : 'Sync now'}</button></div>}
    {!!review?.asked?.length && <><h4>What was asked</h4>{review.asked.map((a) => <Item key={a.key} lead={<ConnectorIcon name="linear" size={16} />} title={a.title} sub={a.points.join('. ')}><small>{a.key}</small></Item>)}</>}
    <h4>What it learned</h4>
    {app?.notes.map((n) => <Item key={n.id} title={n.text} sub={n.kind === 'you' ? 'From you' : n.source}><Tool icon="x" label={`Forget: ${n.text}`} onClick={() => void forget(n)} /></Item>)}
    {older.map(({ e, kind }) => <Item key={e.id} title={e.text.length > 220 ? e.text.slice(0, 220) + '…' : e.text} sub={e.scope ? 'From you' : 'From you, every app'}><Tool icon="x" label={`Turn off: ${e.title ?? e.text.slice(0, 60)}`} onClick={() => { void putAway(kind, e.id, false); toast('Turned off', () => void putAway(kind, e.id, true)) }} /></Item>)}
    {repo ? <form className="isle-link" onSubmit={(e) => { e.preventDefault(); if (note.trim()) void safe(api.call('crAddNote', repo, note)).then((c) => { putCfg(c); if (c) setNote('') }) }}><input aria-label="New note" placeholder="Tell it something about this app" value={note} onChange={(e) => setNote(e.target.value)} /><button className="ib" title="Add" aria-label="Add this note" disabled={!note.trim()}><I n="send" s={16} /></button></form> : null}
    <p>Reviewers get only the notes a change needs. Nothing from Slack, Notion or Linear is quoted on GitHub.</p></>
}
