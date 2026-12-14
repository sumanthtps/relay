import { useEffect, useRef, useState } from 'react'
import { I } from './icons'
import { api, getState, safe, set, toast, useStore } from './store'
import type { Effort, ModelInfo, OrchestratorMode, Session } from '../../shared/types'

const EFFORT_LABEL: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const TIER_LABEL = { light: 'Light', mid: 'Mid', heavy: 'Heavy' }

export function engineColor(engine: string): string {
  return engine === 'claude' ? 'var(--cl)' : 'var(--cx)'
}

function Ring({ fraction, danger, tip }: { fraction: number; danger: boolean; tip: string }) {
  const r = 7
  const c = 2 * Math.PI * r
  const f = Math.max(0, Math.min(1, fraction))
  return (
    <span title={tip} role="img" aria-label={tip} style={{ display: 'inline-flex', width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
      <svg width="18" height="18" viewBox="0 0 18 18" className="ring">
        <circle cx="9" cy="9" r={r} fill="none" stroke="var(--hv2)" strokeWidth="2.4" />
        <circle cx="9" cy="9" r={r} fill="none" stroke={danger ? 'var(--bd)' : 'var(--ac)'} strokeWidth="2.4" strokeDasharray={`${f * c} ${c}`} strokeLinecap="round" />
      </svg>
    </span>
  )
}

export function ModelPicker({ session, onPick, label }: { session: Pick<Session, 'model' | 'engine'>; onPick: (m: ModelInfo) => void; label?: string }) {
  const catalog = useStore((s) => s.catalog)
  const engines = useStore((s) => s.engines)
  const [open, setOpen] = useState(false)
  const current = catalog.find((m) => m.id === session.model)
  const groups: { engine: 'claude' | 'codex'; name: string }[] = [
    { engine: 'claude', name: 'Claude Code' },
    { engine: 'codex', name: 'Codex' }
  ]
  return (
    <span style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ color: 'var(--tx2)', fontSize: 13 }} aria-haspopup="menu" aria-expanded={open} title={label ?? 'Model'} onClick={() => setOpen(!open)}>
        <span className="dot" style={{ background: engineColor(session.engine) }} />
        {current?.label ?? session.model}
        <I n="chev" s={11} w={2.4} />
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: 36, left: 0, minWidth: 250 }} onMouseLeave={() => setOpen(false)}>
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

export function EffortPicker({ value, efforts, onPick, compact }: { value: Effort; efforts: Effort[]; onPick: (e: Effort) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <span style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ fontSize: compact ? 12 : 13, color: 'var(--tx3)', height: compact ? 24 : 30 }} aria-haspopup="menu" aria-expanded={open} title="Reasoning effort" onClick={() => setOpen(!open)}>
        <I n="bolt" s={compact ? 11 : 13} />
        {EFFORT_LABEL[value]}
      </button>
      {open && (
        <div className="pop rise" role="menu" style={{ bottom: compact ? 28 : 36, left: 0, minWidth: 170 }} onMouseLeave={() => setOpen(false)}>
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

const DIRECT_ESTIMATE: Record<string, [number, number]> = { light: [0.05, 0.4], mid: [0.3, 2], heavy: [1, 6] }

export function Composer({ session }: { session: Session }) {
  const catalog = useStore((s) => s.catalog)
  const engines = useStore((s) => s.engines)
  const busy = session.status !== 'idle' && session.status !== 'awaiting_approval'
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [plus, setPlus] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null)
  const model = catalog.find((m) => m.id === session.model)
  const st = engines.find((e) => e.engine === session.engine)
  const used = st ? Math.max(0, ...st.windows.map((w) => w.usedPercent)) : 0
  const est = DIRECT_ESTIMATE[model?.tier ?? 'mid']
  const left = Math.max(0, 100 - used)
  const ringTip = `${session.mode === 'off' ? 'Direct' : session.mode === 'on' ? 'Planned' : 'Auto'} · about ${est[0]}–${est[1]}% of the ${st?.windows[0]?.label ?? '5-hour'} window per message · ${Math.round(left)}% left${st?.windows[0] && !st.windows[0].exact ? ' (estimated)' : ''}`

  useEffect(() => {
    ta.current?.focus()
  }, [session.id])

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
    await safe(api.call('send', session.id, t, imgs))
  }

  const setMode = (mode: OrchestratorMode) => void safe(api.call('updateSession', session.id, { mode }))

  return (
    <div style={{ padding: '0 24px 18px', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 760 }}>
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
        <div className="card" style={{ borderRadius: 18, padding: '10px 10px 8px 14px', boxShadow: 'var(--sh)' }}>
          <label htmlFor="composer" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Message</label>
          <textarea
            id="composer"
            ref={ta}
            rows={1}
            value={text}
            placeholder="Ask Relay a question or start a task…"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
            style={{ width: '100%', resize: 'none', border: 0, outline: 'none', background: 'none', fontSize: 14.5, lineHeight: 1.5, minHeight: 24, maxHeight: 220, padding: '2px 0' }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
            <span style={{ position: 'relative' }}>
              <button type="button" className="ib" title="Add" aria-label="Add images" aria-expanded={plus} onClick={() => setPlus(!plus)}><I n="plus" s={16} /></button>
              {plus && (
                <div className="pop rise" role="menu" style={{ bottom: 36, left: 0 }} onMouseLeave={() => setPlus(false)}>
                  <button type="button" role="menuitem" onClick={async () => { setPlus(false); const files = await safe(api.call('pickImages')); if (files?.length) { if (model && !model.images) toast(`${model.label} does not read images; they go only to models that do.`); setImages([...images, ...files]) } }}><I n="image" />Images</button>
                  <button type="button" role="menuitem" onClick={() => { setPlus(false); set({ page: 'extensions' }) }}><I n="plug" />Connectors</button>
                </div>
              )}
            </span>
            <div className="seg" role="radiogroup" aria-label="Orchestrator">
              {(['off', 'auto', 'on'] as OrchestratorMode[]).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={session.mode === m} className={session.mode === m ? 'on' : ''} onClick={() => setMode(m)} title={m === 'off' ? 'Off · one model, no plan' : m === 'auto' ? 'Auto · plan only when it saves usage' : 'Plan · always plan and route'}>
                  {m === 'off' ? 'Off' : m === 'auto' ? 'Auto' : 'Plan'}
                </button>
              ))}
            </div>
            <ModelPicker session={session} label={session.mode === 'off' ? 'Chat model' : 'Planner and chat model'} onPick={(m) => void safe(api.call('updateSession', session.id, { model: m.id, effort: m.efforts.includes(session.effort) ? session.effort : m.defaultEffort }))} />
            <EffortPicker value={session.effort} efforts={model?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max']} onPick={(effort) => void safe(api.call('updateSession', session.id, { effort }))} />
            <div style={{ flexGrow: 1 }} />
            <Ring fraction={left > 0 ? est[1] / left : 1} danger={est[1] > left || st?.state === 'exhausted'} tip={ringTip} />
            {busy ? (
              <button type="button" className="ib" style={{ width: 32, height: 32, background: 'var(--sendb)', color: 'var(--sendf)', borderRadius: 9 }} title="Stop" aria-label="Stop" onClick={() => void safe(api.call('stop', session.id))}><I n="stop" s={13} /></button>
            ) : (
              <button type="button" className="ib" style={{ width: 32, height: 32, background: text.trim() ? 'var(--sendb)' : 'var(--hv2)', color: text.trim() ? 'var(--sendf)' : 'var(--tx3)', borderRadius: 9 }} title="Send ↵" aria-label="Send" disabled={!text.trim()} onClick={() => void send()}><I n="send" s={15} w={2.2} /></button>
            )}
          </div>
        </div>
        <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--tx3)', marginTop: 6, minHeight: 16 }}>
          {getState().engines.every((e) => !e.signedIn) ? 'Sign in to Claude Code or Codex in Settings to start.' : session.status === 'planning' ? 'Planning…' : session.status === 'awaiting_approval' ? 'A plan is waiting for you.' : ''}
        </div>
      </div>
    </div>
  )
}
