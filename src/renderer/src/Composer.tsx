import { useEffect, useRef, useState } from 'react'
import { I } from './icons'
import { usePopover } from './popover'
import { api, getState, safe, set, toast, useStore } from './store'
import type { Effort, ModelInfo, OrchestratorMode, PermMode, Session } from '../../shared/types'

const EFFORT_LABEL: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const TIER_LABEL = { light: 'Light', mid: 'Mid', heavy: 'Heavy' }

export function engineColor(engine: string): string {
  return engine === 'claude' ? 'var(--cl)' : 'var(--cx)'
}

function Ring({ fraction, danger, tip, used = 0 }: { fraction: number; danger: boolean; tip: string; used?: number }) {
  const r = 7
  const c = 2 * Math.PI * r
  const f = Math.max(0, Math.min(1, fraction))
  return (
    <span title={tip} role="img" aria-label={tip} style={{ display: 'inline-flex', width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
      <svg width="18" height="18" viewBox="0 0 18 18" className="ring">
        <circle cx="9" cy="9" r={r} fill="none" stroke="var(--hv2)" strokeWidth="2.4" />
        <circle cx="9" cy="9" r={r} fill="none" strokeOpacity={1} stroke={danger || used >= 90 ? 'var(--bd)' : used >= 75 ? 'var(--wn)' : used >= 50 ? 'var(--ac)' : 'var(--ok)'} strokeWidth="2.4" strokeDasharray={`${f * c} ${c}`} strokeLinecap="round" />
      </svg>
    </span>
  )
}

export function ModelPicker({ session, onPick, label }: { session: Pick<Session, 'model' | 'engine'>; onPick: (m: ModelInfo) => void; label?: string }) {
  const catalog = useStore((s) => s.catalog)
  const engines = useStore((s) => s.engines)
  const [open, setOpen] = useState(false)
  const pref = usePopover(open, setOpen)
  const current = catalog.find((m) => m.id === session.model)
  const groups: { engine: 'claude' | 'codex'; name: string }[] = [
    { engine: 'claude', name: 'Claude Code' },
    { engine: 'codex', name: 'Codex' }
  ]
  return (
    <span ref={pref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ color: 'var(--tx2)', fontSize: 13 }} aria-haspopup="menu" aria-expanded={open} title={label ?? 'Model'} onClick={() => setOpen(!open)}>
        <span className="dot" style={{ background: engineColor(session.engine) }} />
        {current?.label ?? session.model}
        <I n="chev" s={11} w={2.4} />
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: 36, left: 0, minWidth: 250 }}>
          {label && <div className="ph">{label}</div>}
          {groups.map((g) => {
            const st = engines.find((e) => e.engine === g.engine)
            const ok = st && (st.state === 'available' || st.state === 'near_limit')
            return (
              <div key={g.engine}>
                <div className="ph" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className="dot" style={{ background: engineColor(g.engine) }} />
                  {g.name}
                  {!ok && <span style={{ color: 'var(--wn)', fontWeight: 500 }}>· {st ? st.state.replace('_', ' ') : 'unknown'}</span>}
                </div>
                {catalog
                  .filter((m) => m.engine === g.engine)
                  .map((m) => (
                    <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === session.model} className={m.id === session.model ? 'ck' : ''} onClick={() => { onPick(m); setOpen(false) }}>
                      <span style={{ flexGrow: 1 }}>{m.label}</span>
                      <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{TIER_LABEL[m.tier]}</span>
                      <span style={{ width: 14 }}>{m.id === session.model ? <I n="check" s={13} /> : null}</span>
                    </button>
                  ))}
              </div>
            )
          })}
        </div>
      )}
    </span>
  )
}

export function EffortPicker({ value, efforts, onPick, compact, iconOnly }: { value: Effort; efforts: Effort[]; onPick: (e: Effort) => void; compact?: boolean; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false)
  const pref = usePopover(open, setOpen)
  return (
    <span ref={pref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ fontSize: compact ? 12 : 13, color: 'var(--tx3)', height: compact ? 24 : 30 }} aria-haspopup="menu" aria-expanded={open} title="Reasoning effort" onClick={() => setOpen(!open)}>
        <I n="bolt" s={compact ? 14 : 16} />
        {!iconOnly && EFFORT_LABEL[value]}
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: compact ? 28 : 36, left: 0, minWidth: 170 }}>
          <div className="ph">Effort</div>
          {efforts.map((e) => (
            <button key={e} type="button" role="menuitemradio" aria-checked={e === value} className={e === value ? 'ck' : ''} onClick={() => { onPick(e); setOpen(false) }}>
              <span style={{ flexGrow: 1 }}>{EFFORT_LABEL[e]}</span>
              {e === value && <I n="check" s={13} />}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

export const PERM_MODES: { id: PermMode; label: string; icon: string; hint: string }[] = [
  { id: 'manual', label: 'Ask first', icon: 'hand', hint: 'Asks before every edit and command that changes something' },
  { id: 'acceptEdits', label: 'Auto (safe)', icon: 'accept', hint: 'Reads, search, web, read-only connectors, read-only commands and edits in the project run without asking. Other commands, connector writes and outside files ask.' },
  { id: 'plan', label: 'Plan mode', icon: 'map', hint: 'Read-only: looks around and proposes a plan, changes nothing' },
  { id: 'auto', label: 'Auto-approve', icon: 'rocket', hint: 'No prompts, except destructive commands and files outside the project' }
]

export function PermPicker({ session, iconOnly }: { session: Session; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false)
  const pref = usePopover(open, setOpen)
  const cur = PERM_MODES.find((m) => m.id === session.permMode) ?? PERM_MODES[0]
  const danger = cur.id === 'auto'
  return (
    <span ref={pref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ fontSize: 13, color: danger ? 'var(--wn)' : 'var(--tx3)' }} aria-haspopup="menu" aria-expanded={open} title={`Permissions: ${cur.hint} (⇧⇥ to switch)`} onClick={() => setOpen(!open)}>
        <I n={cur.icon} s={16} />
        {!iconOnly && cur.label}
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: 36, left: 0, minWidth: 280 }}>
          <div className="ph">Permissions · ⇧⇥</div>
          {PERM_MODES.map((m) => (
            <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === cur.id} className={m.id === cur.id ? 'ck' : ''} style={{ alignItems: 'flex-start', padding: '7px 10px' }} onClick={() => { void safe(api.call('updateSession', session.id, { permMode: m.id })); setOpen(false) }}>
              <I n={m.icon} s={14} style={{ marginTop: 3, color: m.id === 'auto' ? 'var(--wn)' : undefined }} />
              <span style={{ display: 'flex', flexDirection: 'column', flexGrow: 1 }}>
                <span>{m.label}</span>
                <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{m.hint}</span>
              </span>
              {m.id === cur.id && <I n="check" s={13} style={{ marginTop: 3 }} />}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

function LimitBanner({ session, isProject }: { session: Session; isProject: boolean }) {
  const engines = useStore((s) => s.engines)
  const catalog = useStore((s) => s.catalog)
  const relevant = engines.filter((e) => e.signedIn && (isProject || e.engine === session.engine))
  const t = (ms: number | null) => (ms ? new Date(ms).toLocaleString([], ms - Date.now() > 20 * 3600_000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' }) : 'later')
  const name = (e: string) => (e === 'claude' ? 'Claude' : 'Codex')
  for (const e of relevant) {
    if (e.state === 'exhausted') {
      const other = engines.find((x) => x.engine !== e.engine && (x.state === 'available' || x.state === 'near_limit'))
      const tier = catalog.find((m) => m.id === session.model)?.tier ?? 'mid'
      const alt = other ? catalog.find((m) => m.engine === other.engine && m.tier === tier) : null
      return (
        <div className="limitbar bad" role="alert">
          <I n="shield" s={15} />
          <span style={{ flexGrow: 1 }}>{name(e.engine)} has reached its limit. Resets {t(e.resetsAt)}.{alt ? ` New messages go to ${alt.label} on ${name(alt.engine)}.` : ' Wait for the reset.'}</span>
          {alt && session.engine === e.engine && <button type="button" className="btn gh" style={{ height: 26 }} onClick={() => void safe(api.call('updateSession', session.id, { model: alt.id }))}>Switch now</button>}
        </div>
      )
    }
  }
  let worst: { e: string; w: { label: string; usedPercent: number; resetsAt: number | null; exact: boolean } } | null = null
  for (const e of relevant) for (const w of e.windows) if (w.usedPercent >= 75 && (!worst || w.usedPercent > worst.w.usedPercent)) worst = { e: e.engine, w }
  if (!worst) return null
  const bad = worst.w.usedPercent >= 90
  return (
    <div className={`limitbar ${bad ? 'bad' : 'warn'}`} role="status">
      <I n="clock" s={15} />
      <span>{name(worst.e)} {worst.w.label.toLowerCase()} limit {worst.w.exact ? '' : '≈'}{Math.round(worst.w.usedPercent)}% used · resets {t(worst.w.resetsAt)}{bad ? '. Heavy steps will move to the other plan.' : ''}</span>
    </div>
  )
}

const DIRECT_ESTIMATE: Record<string, [number, number]> = { light: [0.05, 0.4], mid: [0.3, 2], heavy: [1, 6] }

export function Composer({ session, compact }: { session: Session; compact?: boolean }) {
  const quote = useStore((s) => s.quote[session.id] ?? null)
  const catalog = useStore((s) => s.catalog)
  const engines = useStore((s) => s.engines)
  const project = useStore((s) => s.projects.find((p) => p.id === session.projectId))
  const isProject = !!project && !session.parentId
  const busy = !isProject && session.status !== 'idle' && session.status !== 'awaiting_approval'
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [plus, setPlus] = useState(false)
  const plusRef = usePopover(plus, setPlus)
  const [dropping, setDropping] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null)
  const model = catalog.find((m) => m.id === session.model)
  const st = engines.find((e) => e.engine === session.engine)
  const used = st ? Math.max(0, ...st.windows.map((w) => w.usedPercent)) : 0
  const est = DIRECT_ESTIMATE[model?.tier ?? 'mid']
  const left = Math.max(0, 100 - used)
  const ringTip = `${Math.round(used)}% of the ${st?.windows[0]?.label ?? '5-hour'} window used${st?.windows[0] && !st.windows[0].exact ? ' (estimated)' : ''} · ${session.mode === 'off' ? 'Direct' : session.mode === 'on' ? 'Planned' : 'Auto'} · about ${est[0]}–${est[1]}% of the ${st?.windows[0]?.label ?? '5-hour'} window per message · ${Math.round(left)}% left${st?.windows[0] && !st.windows[0].exact ? ' (estimated)' : ''}`

  useEffect(() => {
    ta.current?.focus()
  }, [session.id, quote])

  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(220, el.scrollHeight)}px`
  }, [text])

  const send = async () => {
    const t = text.trim()
    if (!t || busy) return
    setText('')
    const imgs = images
    setImages([])
    const q = quote
    set((s) => ({ quote: { ...s.quote, [session.id]: '' } }))
    await safe(api.call('send', session.id, t, imgs, undefined, q || null))
  }

  const setMode = (mode: OrchestratorMode) => void safe(api.call('updateSession', session.id, { mode }))

  return (
    <div style={{ padding: compact ? '0 12px 12px' : '0 24px 18px', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 'var(--tw)' }}>
        {!compact && <LimitBanner session={session} isProject={isProject} />}
        {quote && (
          <div className="rise" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', marginBottom: 6, borderRadius: 10, background: 'var(--hv)', fontSize: 12.5, color: 'var(--tx2)' }}>
            <I n="quote" s={13} />
            <span style={{ flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{quote}</span>
            <button type="button" className="ib" style={{ width: 22, height: 22, minWidth: 22, padding: 0 }} title="Remove quote" aria-label="Remove quote" onClick={() => set((s) => ({ quote: { ...s.quote, [session.id]: '' } }))}><I n="x" s={11} /></button>
          </div>
        )}
        {images.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            {images.map((p) => (
              <span key={p} className="pill">
                <I n="image" s={12} />
                {p.split('/').pop()}
                <button type="button" className="ib" style={{ width: 18, height: 18, minWidth: 18, padding: 0 }} aria-label="Remove image" onClick={() => setImages(images.filter((x) => x !== p))}><I n="x" s={11} /></button>
              </span>
            ))}
          </div>
        )}
        <div
          className="card"
          style={{ borderRadius: 18, padding: '10px 10px 8px 14px', boxShadow: 'var(--sh)', outline: dropping ? '2px dashed var(--ac)' : 'none' }}
          onDragOver={(e) => { e.preventDefault(); setDropping(true) }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDropping(false)
            const paths = [...e.dataTransfer.files].map((f) => window.relay.pathForFile(f)).filter(Boolean)
            const imgs = paths.filter((p) => /\.(png|jpe?g|gif|webp)$/i.test(p))
            const rest = paths.filter((p) => !imgs.includes(p))
            if (imgs.length) setImages([...images, ...imgs.filter((p) => !images.includes(p))])
            if (rest.length) void safe(api.call('addContextPaths', session.projectId ?? `chat:${session.parentId ?? session.id}`, rest)).then((r) => r && toast(`Added ${rest.length} item${rest.length > 1 ? 's' : ''} to context`))
          }}
        >
          <label htmlFor="composer" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Message</label>
          <textarea
            id="composer"
            ref={ta}
            rows={1}
            value={text}
            placeholder={compact ? 'Ask in this side chat…' : isProject ? `Ask or start a task in ${project!.name}…` : 'Ask Relay a question or start a task…'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab' && e.shiftKey) {
                e.preventDefault()
                const i = PERM_MODES.findIndex((m) => m.id === session.permMode)
                const next = PERM_MODES[(i + 1) % PERM_MODES.length]
                void safe(api.call('updateSession', session.id, { permMode: next.id }))
                toast(`${next.label}: ${next.hint}`)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            style={{ width: '100%', resize: 'none', border: 0, outline: 'none', background: 'none', fontSize: 14.5, lineHeight: 1.5, minHeight: 24, maxHeight: 220, padding: '2px 0' }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
            <span ref={plusRef as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
              <button type="button" className="ib" title="Add" aria-label="Add images" aria-expanded={plus} onClick={() => setPlus(!plus)}><I n="plus" s={16} /></button>
              {plus && (
                <div className="pop rise" role="menu" style={{ bottom: 36, left: 0 }}>
                  <button type="button" role="menuitem" onClick={async () => { setPlus(false); const files = await safe(api.call('pickImages')); if (files?.length) { if (model && !model.images) toast(`${model.label} does not read images; they go only to models that do.`); setImages([...images, ...files]) } }}><I n="image" />Images</button>
                  <button type="button" role="menuitem" onClick={async () => { setPlus(false); const r = await safe(api.call('addContext', session.projectId ?? `chat:${session.parentId ?? session.id}`)); if (r) toast('Context updated') }}><I n="folder" />Files and folders</button>
                  <button type="button" role="menuitem" onClick={() => { setPlus(false); set({ page: 'extensions' }) }}><I n="plug" />Connectors</button>
                </div>
              )}
            </span>
            {!compact && !isProject && <div className="seg" role="radiogroup" aria-label="Orchestrator">
              {(['off', 'auto', 'on'] as OrchestratorMode[]).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={session.mode === m} className={session.mode === m ? 'on' : ''} onClick={() => setMode(m)} title={m === 'off' ? 'Off · one model, no plan' : m === 'auto' ? 'Auto · plan only when it saves usage' : 'Plan · always plan and route'}>
                  {m === 'off' ? 'Off' : m === 'auto' ? 'Auto' : 'Plan'}
                </button>
              ))}
            </div>}
            <PermPicker session={session} iconOnly={compact} />
            <ModelPicker session={session} label={isProject ? 'Coordinator model' : session.mode === 'off' ? 'Chat model' : 'Planner and chat model'} onPick={(m) => void safe(api.call('updateSession', session.id, { model: m.id, effort: m.efforts.includes(session.effort) ? session.effort : m.defaultEffort }))} />
            <EffortPicker iconOnly={compact} value={session.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort) => void safe(api.call('updateSession', session.id, { effort }))} />
            <div style={{ flexGrow: 1 }} />
            <Ring used={used} fraction={used / 100} danger={est[1] > left || st?.state === 'exhausted'} tip={ringTip} />
            {busy ? (
              <button type="button" className="ib" style={{ width: 32, height: 32, background: 'var(--sendb)', color: 'var(--sendf)', borderRadius: 9 }} title="Stop" aria-label="Stop" onClick={() => void safe(api.call('stop', session.id))}><I n="stop" s={13} /></button>
            ) : (
              <button type="button" className="ib" style={{ width: 32, height: 32, background: text.trim() ? 'var(--sendb)' : 'var(--hv2)', color: text.trim() ? 'var(--sendf)' : 'var(--tx3)', borderRadius: 9 }} title="Send ↵" aria-label="Send" disabled={!text.trim()} onClick={() => void send()}><I n="send" s={15} w={2.2} /></button>
            )}
          </div>
        </div>
        <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--tx3)', marginTop: 6, minHeight: compact ? 0 : 16, display: compact ? 'none' : 'block' }}>
          {getState().engines.every((e) => !e.signedIn) ? 'Sign in to Claude Code or Codex in Settings to start.' : session.status === 'planning' ? 'Planning…' : session.status === 'awaiting_approval' ? 'A plan is waiting for you.' : ''}
        </div>
      </div>
    </div>
  )
}
