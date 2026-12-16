import { useEffect, useRef, useState } from 'react'
import { LiveWindow } from './live'
import {
  MicOff,
  AudioLines,
  PhoneOff,
  MonitorUp,
  MousePointer2,
  GraduationCap,
  Mic,
  RefreshCw,
  Square,
  ArrowUp,
  X,
  SlidersHorizontal,
  GripVertical,
  Eye,
  EyeOff
} from 'lucide-react'
import './dia-live.css'
import { api, safe, toast, useStore } from './store'
import type { Api } from '../../preload/api'

type Step = Awaited<ReturnType<Api['diaSuggest']>>
export function DiaPanel() {
  const node = useRef<HTMLDivElement>(null)
  const message = useStore((s) => s.toast)
  useEffect(() => {
    document.title = 'Dia'
    const ro = new ResizeObserver(() => {
      if (node.current) void api.call('diaPanel', node.current.offsetHeight)
    })
    ro.observe(node.current!)
    const off = api.on((e) => {
      if (e.type === 'dia-error') toast(String(e.data))
    })
    return () => {
      ro.disconnect()
      off()
    }
  }, [])
  return (
    <div className="app dk dia-floating" ref={node}>
      <Desktop floating />
      {message && <div className="dl-error">{message}</div>}
    </div>
  )
}

export function Desktop({ floating = false }: { floating?: boolean }) {
  const [options, settings] = useState(false)
  const [preview, view] = useState(!floating)
  const [voiceIntent, voice] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const [dictating, dictate] = useState(false)
  useEffect(() => {
    const read = () => void api.call('diaState').then((s) => dictate(s.recording === 'voice'))
    read()
    return api.on((e) => {
      if (e.type === 'dia') read()
    })
  }, [])

  const [requested, request] = useState(false)
  const [windows, list] = useState<{ id: string; name: string }[]>([])
  const [id, choose] = useState(''),
    [live, share] = useState(false),
    [teach, mode] = useState(true),
    [model, speed] = useState<'haiku' | 'sonnet' | 'gpt-6-luna'>('gpt-6-luna')
  const [step, show] = useState<Step>(),
    [busy, wait] = useState(false),
    [text, edit] = useState(''),
    [log, add] = useState<string[]>([])
  const [watch, follow] = useState(false)
  const lastFrame = useRef('')
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    generation = useRef(0)
  const call = useRef<LiveWindow | null>(null)
  const [phase, setPhase] = useState<'off' | 'connecting' | 'live'>('off')
  const [muted, mute] = useState(false)
  const [captions, caption] = useState<{ id: string; role: string; transcript: string }[]>([])
  const [stats, metrics] = useState({ frames: 0, seconds: 0 })
  const [error, setError] = useState('')
  const latest = useRef(ask)
  latest.current = ask
  function interrupt() {
    generation.current++
    show(undefined)
    wait(false)
    void api.call('diaInterrupt')
  }
  function endCall() {
    call.current?.close()
    call.current = null
    setPhase('off')
    mute(false)
    caption([])
  }
  function startCall() {
    if (!stream.current || call.current) return
    interrupt()
    follow(false)
    setError('')
    setPhase('connecting')
    metrics({ frames: 0, seconds: 0 })
    const connection = (call.current = new LiveWindow({
      connected: () => setPhase('live'),
      failed: (message) => {
        setError(message)
        endCall()
      },
      interrupt,
      caption: (t) => {
        if (t.role === 'user' && /^(stop sharing|end (the )?call|stop listening)[.!?]?$/i.test(t.transcript.trim())) {
          stop()
          return
        }
        caption((old) => [...old.filter((x) => x.id !== t.id), t].slice(-4))
      },
      delegate: async (text) => {
        const next = await latest.current(text)
        if (!next) return
        return next.explanation + (['point', 'ask', 'done'].includes(next.kind) ? '' : ' This action needs your approval in Dia.')
      },
      metrics: (frames, seconds) => metrics({ frames, seconds })
    }))
    void connection.start(stream.current)
  }
  function release() {
    endCall()
    generation.current++
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    share(false)
    if (video.current) video.current.srcObject = null
    show(undefined)
    wait(false)
    follow(false)
  }
  function stop() {
    release()
    void api.call('diaPause')
  }
  useEffect(
    () => () => {
      call.current?.close()
      if (stream.current) {
        stream.current.getTracks().forEach((t) => t.stop())
        void api.call('diaPause')
      }
      generation.current++
    },
    []
  )
  useEffect(() =>
    api.on((e) => {
      if (e.type === 'dia-paused') release()
      if (e.type === 'dia-voice' && live) {
        if (/^(stop|pause|cancel)\b/i.test(e.data)) stop()
        else {
          edit(e.data)
          void ask(e.data)
        }
      }
    })
  )
  function fingerprint() {
    const v = video.current
    if (!v?.videoWidth) return ''
    const canvas = document.createElement('canvas')
    canvas.width = 40
    canvas.height = 24
    canvas.getContext('2d')!.drawImage(v, 0, 0, 40, 24)
    return canvas.toDataURL('image/jpeg', 0.25)
  }
  useEffect(() => {
    if (!live || !watch || !teach || busy || step?.kind !== 'point') return
    const timer = setInterval(() => {
      const frame = fingerprint()
      if (frame && frame !== lastFrame.current) void ask('The window changed. Guide the next step.')
    }, 5000)
    return () => clearInterval(timer)
  })
  async function start() {
    if (!id) return
    try {
      await api.call('diaShare', id)
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxFrameRate: 10, maxWidth: 1600 }
        } as MediaTrackConstraints
      })
      if (!video.current) {
        media.getTracks().forEach((t) => t.stop())
        void api.call('diaPause')
        return
      }
      media.getVideoTracks()[0].onended = stop
      stream.current = media
      video.current.srcObject = media
      await video.current.play()
      share(true)
      if (voiceIntent) {
        voice(false)
        startCall()
      } else {
        box.current?.focus()
        if (text.trim()) void ask(text)
      }
      show(undefined)
    } catch (e) {
      stop()
      toast((e as Error).message)
    }
  }
  async function ask(instruction: string, history = log) {
    const v = video.current
    if (!v?.videoWidth || !instruction.trim() || !stream.current) return
    lastFrame.current = fingerprint()
    const token = ++generation.current
    wait(true)
    show(undefined)
    const canvas = document.createElement('canvas')
    canvas.width = Math.min(v.videoWidth, 1440)
    canvas.height = Math.round((v.videoHeight * canvas.width) / v.videoWidth)
    canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height)
    const nextLog = [...history, 'You · ' + instruction].slice(-18)
    add(nextLog)
    edit('')
    let next: Step
    try {
      next = await api.call('diaSuggest', nextLog.join('\n'), canvas.toDataURL('image/jpeg', 0.82).split(',')[1], teach, model)
    } catch (e) {
      if (token === generation.current) {
        wait(false)
        toast((e as Error).message)
      }
      return
    }
    if (token !== generation.current) return
    wait(false)
    if (next) {
      show(next)
      add([...nextLog, 'Dia · ' + next.explanation])
      return next
    }
  }
  async function apply() {
    if (lastFrame.current !== fingerprint()) {
      show(undefined)
      toast('Window changed. Ask Dia to check again.')
      return
    }
    show(undefined)
    wait(true)
    const token = generation.current
    const done = await safe(api.call('diaApply'))
    if (token !== generation.current) return
    wait(false)
    if (done) {
      await new Promise((resolve) => setTimeout(resolve, 800))
      if (token === generation.current) void ask('Check the result and continue.', [...log, 'Performed ' + step?.kind + ' ' + step?.value])
    }
  }
  async function refresh() {
    request(true)
    list((await safe(api.call('diaWindows'))) || [])
    choose('')
  }
  const settingsOpen = useStore((s) => s.settingsOpen)
  function talk() {
    if (phase !== 'off') {
      interrupt()
      endCall()
      box.current?.focus()
    } else if (live) startCall()
    else {
      voice(true)
      if (!requested) void refresh()
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!document.querySelector('dialog[open]') && !settingsOpen && e.metaKey && e.key.toLowerCase() === 'd' && !e.repeat) {
        e.preventDefault()
        talk()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const active = phase !== 'off'
  const status = phase === 'connecting' ? 'Connecting…' : muted ? 'Mic muted · Video live' : 'Voice and video live'
  const windowName = windows.find((w) => w.id === id)?.name
  const timer = Math.floor(stats.seconds / 60) + ':' + String(stats.seconds % 60).padStart(2, '0')
  const orb = <span className={'dl-orb ' + (active && !muted ? 'pulsing' : '')} aria-hidden="true" />
  return (
    <div className={'desktop-dia ' + (floating ? 'dl-mini' : 'dl-page')}>
      {!floating && !live && (
        <div className="dl-welcome">
          {orb}
          <h1>How can I help?</h1>
          <p>Share a window to get guidance or approve actions as you go.</p>
        </div>
      )}
      <div className="dl-shell">
        <div className="dl-controls">
          {floating && (
            <span title="Drag Dia" className="drag dl-grip">
              <GripVertical size={17} />
            </span>
          )}
          {floating && orb}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!live) {
                voice(false)
                void refresh()
              } else void ask(text)
            }}
          >
            <input
              aria-label="Ask Dia"
              ref={box}
              autoFocus={floating}
              value={text}
              onChange={(e) => edit(e.target.value)}
              placeholder={busy ? 'Redirect Dia…' : active ? 'Type while talking…' : 'What would you like to do?'}
            />
            {text.trim() && (
              <button className="dl-send" aria-label={busy ? 'Redirect' : 'Ask Dia'}>
                <ArrowUp size={18} />
              </button>
            )}
          </form>
          <button title="Options" aria-label="Options" aria-pressed={options} onClick={() => settings(!options)}>
            <SlidersHorizontal size={16} />
          </button>
          {!active ? (
            <button aria-label="Start live" title="Live voice and video · ⌘D" disabled={dictating} className="dl-talk" onClick={talk}>
              <AudioLines size={20} />
            </button>
          ) : (
            <>
              <button
                disabled={phase !== 'live'}
                aria-label={muted ? 'Unmute' : 'Mute mic'}
                title={muted ? 'Unmute' : 'Mute mic'}
                onClick={() => {
                  call.current?.setMuted(!muted)
                  mute(!muted)
                }}
              >
                {muted ? <MicOff size={17} /> : <Mic size={17} />}
              </button>
              <button aria-label="End live" title="End live · ⌘D" onClick={talk}>
                <PhoneOff size={17} />
              </button>
            </>
          )}
          {live && (
            <button className="dl-stop" aria-label="Stop sharing" title="Stop sharing · Esc twice" onClick={stop}>
              <Square size={12} fill="currentColor" />
              Stop
            </button>
          )}
          {floating && (
            <button aria-label="Close Dia" title="Close and stop" onClick={() => window.close()}>
              <X size={16} />
            </button>
          )}
        </div>
        <div className="dl-sub">
          {!live ? (
            <button title="Choose a window" aria-label="Choose a window"
              onClick={() => {
                voice(false)
                void refresh()
              }}
            >
              <MonitorUp size={15} />
              Window
            </button>
          ) : (
            <>
              <button title={windowName} onClick={() => view(!preview)}>
                {preview ? <EyeOff size={15} /> : <Eye size={15} />}
                <span>{windowName}</span>
              </button>
            </>
          )}
          <div className="dl-modes">
            {['Teach', 'Control'].map((x, i) => (
              <button
                key={x}
                disabled={busy || active}
                aria-pressed={teach === (i === 0)}
                onClick={() => {
                  mode(i === 0)
                  show(undefined)
                  follow(false)
                }}
              >
                {i ? <MousePointer2 size={14} /> : <GraduationCap size={15} />}
                {x}
              </button>
            ))}
          </div>
        </div>
        {requested && !live && (
          <div className="dl-choose">
            <select aria-label="Window" value={id} onChange={(e) => choose(e.target.value)}>
              <option value="">Select a window…</option>
              {windows.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <button aria-label="Refresh windows" onClick={refresh}>
              <RefreshCw size={15} />
            </button>
            <button className="dl-primary" title={voiceIntent ? 'Share window and microphone' : text.trim() ? 'Share and send question' : 'Share window'} disabled={!id} onClick={start}>
              {voiceIntent ? 'Go live' : text.trim() ? 'Share & send' : 'Share'}
            </button>
          </div>
        )}
        {options && (
          <div className="dl-options">
            <label>
              Vision model
              <select disabled={active} aria-label="Vision model" value={model} onChange={(e) => speed(e.target.value as typeof model)}>
                <option value="sonnet">Sonnet 5.5</option>
                <option value="haiku">Fast · Haiku</option>
                <option value="gpt-6-luna">GPT-6 Luna</option>
              </select>
            </label>
            {live && !active && (
              <>
                <button onClick={() => (dictating ? safe(api.call('diaStopAudio')) : safe(api.call('diaListen', 'voice', '0')))}>
                  <Mic size={15} />
                  {dictating ? 'Stop dictation' : 'Dictate'}
                </button>
                {teach && (
                  <label>
                    <input type="checkbox" checked={watch} onChange={(e) => follow(e.target.checked)} /> Send changed frames for guidance
                    every 5s
                  </label>
                )}
              </>
            )}
            <small>
              {teach
                ? 'Dia marks controls and explains the next step.'
                : 'Every proposed action needs your approval and macOS Accessibility access.'}{' '}
              Press ⌘D to switch voice and typing.
            </small>
          </div>
        )}
        {!active && (live || voiceIntent || options || (requested && !!text.trim())) && (
          <div className="dl-note">
            Live streams mic audio and window video to Codex. Screen questions send a frame to {model}. Provider usage applies.
          </div>
        )}
        {error && (
          <div role="alert" className="dl-error">
            {error}
          </div>
        )}
        {active && (
          <div className="dia-call" role="status">
            <div className="dia-line">
              <strong>
                <span className="dot" />
                {status}
              </strong>
              <small>
                {timer} · {stats.frames} frames encoded
              </small>
            </div>
            {captions.slice(floating ? -2 : -4).map((t) => (
              <div className="dia-caption" key={t.id}>
                <b>{t.role === 'user' ? 'You' : 'Dia'}</b> {t.transcript}
              </div>
            ))}
          </div>
        )}
        {busy && (
          <div className="dl-note">
            Reviewing the window… <button onClick={interrupt}>Cancel</button>
          </div>
        )}
        {step && (
          <div className="dia-text">
            {step.explanation}
            {!['done', 'ask', 'point'].includes(step.kind) && (
              <div className="dl-choose">
                <code>
                  {step.kind} {step.value}
                </code>
                <button className="dl-primary" onClick={apply}>
                  Review
                </button>
              </div>
            )}
          </div>
        )}
        {dictating && !options && (
          <button onClick={() => api.call('diaStopAudio')}>
            <MicOff size={15} />
            Stop dictation
          </button>
        )}
        {log.length > 0 && (
          <details>
            <summary>Conversation</summary>
            {log.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
        )}
      </div>
      <div className="dia-video" hidden={!live || !preview}>
        <video muted ref={video} />
        {step && !['done', 'ask'].includes(step.kind) && <i style={{ left: step.x * 100 + '%', top: step.y * 100 + '%' }} />}
      </div>
    </div>
  )
}
