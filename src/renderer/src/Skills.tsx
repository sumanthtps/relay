import { useEffect, useState } from 'react'
import type { AddedSkill, Session, SkillHit, SkillText } from '../../shared/types'
import { api, safe, set, toast, useStore } from './store'
import { I } from './icons'

const count = (n: number) => `${n.toLocaleString()} install${n === 1 ? '' : 's'}`
const fine = (r: string) => /^(safe|low|none)$/i.test(r)

function Checks({ hit }: { hit: SkillHit }) {
  if (!hit.checks.length) return <em className="warn">Not checked</em>
  const bad = hit.checks.filter((c) => !fine(c.risk))
  return <em className={bad.length ? 'warn' : 'ok'} title={hit.checks.map((c) => `${c.by}: ${c.risk}`).join('\n')}><I n={bad.length ? 'warn' : 'check'} s={13} />{bad.length ? `${bad.map((c) => c.by).join(' and ')} found a risk` : `${hit.checks.length} check${hit.checks.length === 1 ? '' : 's'} passed`}</em>
}

// Nothing can be added or used until its text has been on screen.
export function SkillCards({ hits, session }: { hits: SkillHit[]; session: Session | null }) {
  const [open, setOpen] = useState<string | null>(null)
  const [texts, setTexts] = useState<Record<string, SkillText>>({})
  const [added, setAdded] = useState<Record<string, boolean>>({})
  const read = async (h: SkillHit) => {
    const key = `${h.source}/${h.id}`
    if (open === key) return setOpen(null)
    setOpen(key)
    const t = await safe(api.call('skillText', h.source, h.id))
    if (t) setTexts((x) => ({ ...x, [key]: t }))
    else setOpen(null)
  }
  return <ul className="skill-cards" aria-label="Skills">{hits.map((h) => {
    const key = `${h.source}/${h.id}`
    const text = texts[key]
    const have = h.have || added[key]
    return <li key={key}>
      <div><b>{h.name}</b><span>{h.source}, {count(h.installs)}</span><Checks hit={h} />
        {have ? <span className="have">Added</span> : <button type="button" className="btn" aria-expanded={open === key} onClick={() => void read(h)}>{open === key ? 'Close' : 'Read it'}</button>}</div>
      {open === key && !have && (text ? <>
        {text.scripts.length > 0 && <p className="warn">It can run {text.scripts.length} script{text.scripts.length === 1 ? '' : 's'}: {text.scripts.slice(0, 5).join(', ')}</p>}
        <pre tabIndex={0} aria-label={`Text of ${h.name}`}>{text.text}</pre>
        <div className="acts">{text.files.length > 1 && <span>{text.files.length} files</span>}
          {session && <button type="button" className="btn gh" onClick={() => void safe(api.call('skillOnce', h.source, h.id, text.sha)).then((p) => { if (!p) return; set({ attach: { sessionId: session.id, paths: [p] } }); setOpen(null); toast('Goes with your next message only') })}>Use once</button>}
          <button type="button" className="btn pr" onClick={() => void safe(api.call('addSkill', h.source, h.id, text.sha)).then((r) => { if (r) { setAdded((a) => ({ ...a, [key]: true })); toast(`Added ${h.name} for Claude and Codex`) } })}>Add</button></div>
      </> : <p>Getting its text…</p>)}
    </li>
  })}</ul>
}

// Shown when the same request comes back a third time. Found on this Mac, without a model.
export function RepeatCard({ session }: { session: Session }) {
  const r = useStore((s) => s.repeats[session.id])
  const [hits, setHits] = useState<SkillHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<{ name: string; description: string; body: string } | null>(null)
  if (!r) return null
  const close = () => set((s) => ({ repeats: { ...s.repeats, [session.id]: null } }))
  const words = r.words.join(' ')
  if (draft) return <form className="repeat-card rise" aria-label="Your skill" onSubmit={async (e) => {
    e.preventDefault()
    setBusy(true)
    const ok = await safe(api.call('makeSkill', draft))
    setBusy(false)
    if (ok) { close(); toast(`Saved. Type /${draft.name} to use it.`) }
  }}>
    <strong>Made from your three requests</strong>
    <input className="inp" aria-label="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
    <input className="inp" aria-label="When to use it" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
    <textarea className="inp" rows={6} aria-label="Instructions" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
    <div className="acts"><button type="button" className="btn gh" onClick={close}>Discard</button><button className="btn pr" disabled={busy}>Save</button></div>
  </form>
  return <section className="repeat-card rise" aria-label="Suggestion">
    <strong>You have asked for this three times</strong>
    <div className="repeat-strand">
      <div>{r.texts.map((t, i) => <span key={i} style={{ animationDelay: `${i * 90}ms` }} title={t}>{t}</span>)}</div>
      <svg viewBox="0 0 70 84" aria-hidden="true"><path d="M0 14C40 14 30 42 62 42" /><path d="M0 42H62" /><path d="M0 70C40 70 30 42 62 42" /><circle cx="63" cy="42" r="4" /></svg>
      <b>{r.have ? r.have.name : 'One skill'}<small>{r.have?.description || 'Does it in one go'}</small></b>
    </div>
    {hits && (hits.length ? <SkillCards hits={hits} session={session} /> : <p>Nothing in the directory fits.</p>)}
    <div className="acts">
      <button type="button" className="btn gh" title="Say no twice, and it stops suggesting this" onClick={() => { void safe(api.call('refuseRepeat', r.words)); close() }}>Not now</button>
      <button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); const d = await safe(api.call('draftSkill', r.texts)); setBusy(false); if (d) setDraft(d) }}>{busy ? 'Working…' : 'Make my own'}</button>
      {r.have ? <button type="button" className="btn pr" onClick={() => { set({ fill: { sessionId: session.id, text: `${r.have!.invoke.trim()} ` } }); close() }}>Use it</button>
        : !hits && <button type="button" className="btn pr" disabled={busy} title={`Searches skills.sh for: ${words}`} onClick={async () => { setBusy(true); const h = await safe(api.call('findSkills', words)); setBusy(false); if (h) setHits(h) }}>Look for one</button>}
    </div>
  </section>
}

export function SkillDirectory() {
  const [words, setWords] = useState('')
  const [hits, setHits] = useState<SkillHit[] | null>(null)
  const [mine, setMine] = useState<AddedSkill[]>([])
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<{ skill: AddedSkill; text: SkillText } | null>(null)
  useEffect(() => { void safe(api.call('addedSkills')).then((m) => m && setMine(m)) }, [hits])
  const wrap = async <T,>(p: Promise<T>) => { setBusy(true); const r = await safe(p); setBusy(false); return r }
  return <section className="skill-directory" aria-label="Find a skill">
    <h2>Find a skill</h2>
    <form onSubmit={(e) => { e.preventDefault(); if (words.trim()) void wrap(api.call('findSkills', words)).then((h) => h && setHits(h)) }}>
      <input className="inp" type="search" aria-label="What should it do?" placeholder="What should it do?" value={words} onChange={(e) => setWords(e.target.value)} />
      <button className="btn" disabled={busy || !words.trim()} title="Only these words are sent to skills.sh">Search</button>
    </form>
    {hits && (hits.length ? <SkillCards hits={hits} session={null} /> : <p>Nothing in the directory fits.</p>)}
    {mine.length > 0 && <>
      <h3>Added from the directory<button type="button" className="btn gh" disabled={busy} onClick={() => void wrap(api.call('skillUpdates')).then((m) => { if (!m) return; setMine(m); if (!m.some((s) => s.update)) toast('All up to date') })}>Check for updates</button></h3>
      <ul className="skill-cards">{mine.map((s) => <li key={s.id}>
        <div><b>{s.id}</b><span>{s.source}{s.edited ? ', changed by you' : ''}</span>
          {s.update && !s.edited && <button type="button" className="btn" onClick={() => void wrap(api.call('skillText', s.source, s.id)).then((text) => text && setFresh({ skill: s, text }))}>Read the update</button>}
          <button type="button" className="ib sm" title="Remove" aria-label={`Remove ${s.id}`} onClick={() => void wrap(api.call('removeSkill', s.id)).then((m) => { if (m) { setMine(m); toast('Moved to the Bin') } })}><I n="trash" s={14} /></button></div>
        {fresh?.skill.id === s.id && <><pre tabIndex={0} aria-label="New text">{fresh.text.text}</pre><div className="acts"><button type="button" className="btn gh" onClick={() => setFresh(null)}>Not now</button><button type="button" className="btn pr" onClick={() => void wrap(api.call('addSkill', s.source, s.id, fresh.text.sha)).then((m) => { if (m) { setMine(m); setFresh(null); toast('Updated') } })}>Update</button></div></>}
      </li>)}</ul>
    </>}
  </section>
}
