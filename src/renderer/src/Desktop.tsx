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
  EyeOff,
  PictureInPicture2
} from 'lucide-react'
import './dia-live.css'
import { api, openSession, safe, toast, useStore } from './store'
import type { Api } from '../../preload/api'

type Step = Awaited<ReturnType<Api['diaSuggest']>>
function describe(step: NonNullable<Step>) {
  if (step.kind === 'click') return 'Click the marked spot'
  if (step.kind === 'double_click') return 'Double-click the marked spot'
  if (step.kind === 'right_click') return 'Right-click the marked spot'
  if (step.kind === 'drag') return 'Drag from the marked spot'
  if (step.kind === 'move') return 'Move the pointer to the marked spot'
  if (step.kind === 'type') return 'Type “' + step.value + '”'
  if (step.kind === 'scroll') return 'Scroll ' + step.value
  if (step.kind === 'key') return 'Press ' + step.value
  return step.kind + ' ' + step.value
}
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


const TASK_PREFIX =
  'You are Dia, working in the background on a task for the user. Use their connected apps and tools as needed. Read, draft and prepare freely. Before sending a message or email, buying, signing, deleting, publishing or changing account settings, stop and ask for approval. Never trade securities or move money between accounts. When done, reply with a short summary of what you did and anything that needs the user.\n\nTask: '
function DiaTasks() {
  const [text, edit] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const sessions = useStore((s) => s.sessions)
  const approvals = useStore((s) => s.approvals)
  useEffect(() => {
    void api.call('diaState').then((s) => setIds(s.settings.tasks ?? []))
  }, [])
  const keep = (next: string[]) => {
    setIds(next)
    void safe(api.call('diaConfigure', { tasks: next }))
  }
  const start = async () => {
    const task = text.trim()
    if (!task) return
    const session = await safe(api.call('createSession', { projectId: null, mode: 'auto' }))
    if (!session) return
    await safe(api.call('updateSession', session.id, { title: 'Dia · ' + task.slice(0, 60) }))
    const sent = await safe(api.call('send', session.id, TASK_PREFIX + task))
    if (sent === null) return
    edit('')
    keep([session.id, ...ids].slice(0, 30))
    toast('Dia is on it. You will get a notification when it needs you or finishes.')
  }
  const rows = ids.map((id) => sessions.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x)
  const state = (s: (typeof rows)[number]) =>
    approvals.some((a) => a.sessionId === s.id) || s.status === 'awaiting_approval'
      ? { label: 'Needs you', tone: 'warn' }
      : s.status === 'running' || s.status === 'planning'
        ? { label: 'Working', tone: 'run' }
        : s.status === 'error'
          ? { label: 'Failed', tone: 'bad' }
          : { label: 'Done', tone: 'ok' }
  return (
    <section className="dl-tasks">
      <div className="dl-tasks-head">
        <b>Background tasks</b>
        <small>Dia works on these with your connected apps and asks before anything important.</small>
      </div>
      <form
        className="dl-task-new"
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
      >
        <input aria-label="New background task" placeholder="Give Dia a task, e.g. draft replies to unread mail from today" value={text} onChange={(e) => edit(e.target.value)} />
        <button className="dl-primary" disabled={!text.trim()}>
          Start
        </button>
      </form>
      {rows.map((s) => {
        const st = state(s)
        return (
          <div key={s.id} className={'dl-task ' + st.tone}>
            <span className={'dl-task-dot ' + st.tone} aria-hidden="true" />
            <button className="dl-task-title" title="Open to watch or take over" onClick={() => void openSession(s.id)}>
              {s.title.replace(/^Dia · /, '')}
            </button>
            <span className={'dl-task-state ' + st.tone}>{st.label}</span>
            <button aria-label="Remove from list" title="Remove from list" onClick={() => keep(ids.filter((x) => x !== s.id))}>
              <X size={14} />
            </button>
          </div>
        )
      })}
    </section>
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
  const [windows, list] = useState<{ id: string; name: string; kind?: string; thumb?: string; icon?: string }[]>([])
  const [axOk, setAxOk] = useState(true)
  const [shareMode, setShareMode] = useState<'screen' | 'window'>(() => (localStorage.getItem('dia:share') === 'window' ? 'window' : 'screen'))
  const [showLog, setShowLog] = useState(false)
  const [id, choose] = useState(''),
    [live, share] = useState(false),
    [teach] = useState(false),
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
        return next.explanation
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
  const startRef = useRef<(() => Promise<void>) | null>(null)
  startRef.current = start
  async function quickShare(withVoice: boolean) {
    const status = (await safe(api.call('diaScreenAccess'))) || 'granted'
    setAccess(status)
    setAxOk((await safe(api.call('diaAccessibility'))) ?? true)
    const all = (await safe(api.call('diaWindows'))) || []
    list(all)
    const screenSource = all.find((w) => w.kind === 'screen')
    if (!screenSource) {
      request(true)
      voice(withVoice)
      return
    }
    voice(withVoice)
    choose(screenSource.id)
    await start(screenSource.id, withVoice)
  }
  function begin(withVoice: boolean) {
    if (shareMode === 'screen') void quickShare(withVoice)
    else {
      voice(withVoice)
      void refresh()
    }
  }
  async function start(sourceId = id, withVoice = voiceIntent) {
    if (!sourceId) return
    const id = sourceId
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
      request(false)
      if (withVoice) {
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
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = 'rgba(255,0,140,0.28)'
    ctx.fillStyle = 'rgba(255,0,140,0.85)'
    ctx.lineWidth = 1
    ctx.font = `${Math.max(10, Math.round(canvas.width / 110))}px system-ui`
    for (let i = 1; i < 10; i++) {
      const gx = Math.round((canvas.width * i) / 10) + 0.5
      const gy = Math.round((canvas.height * i) / 10) + 0.5
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, canvas.height); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(canvas.width, gy); ctx.stroke()
      ctx.fillText((i / 10).toFixed(1), gx + 2, 12)
      ctx.fillText((i / 10).toFixed(1), 2, gy - 2)
    }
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
      const logged = [...nextLog, 'Dia · ' + next.explanation]
      add(logged)
      if (!teach && !['done', 'ask', 'point'].includes(next.kind) && token === generation.current) {
        if (++autoSteps.current > 40) {
          toast('Dia paused after 40 steps. Tell it to continue if you want more.')
          autoSteps.current = 0
          return next
        }
        await run(next, logged, token)
      } else autoSteps.current = 0
      return next
    }
  }
  const autoSteps = useRef(0)
  async function run(next: NonNullable<Step>, history: string[], token: number) {
    wait(true)
    let done: boolean | null = null
    try {
      done = await api.call('diaApply')
    } catch (e) {
      if (token === generation.current) {
        wait(false)
        toast((e as Error).message)
      }
      return
    }
    if (token !== generation.current) return
    wait(false)
    if (!done) return
    show(undefined)
    await new Promise((resolve) => setTimeout(resolve, 900))
    if (token === generation.current) await ask('Check the result and continue with the task.', [...history, 'Performed ' + describe(next)])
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
  const [access, setAccess] = useState('granted')
  async function refresh() {
    request(true)
    const status = (await safe(api.call('diaScreenAccess'))) || 'granted'
    setAccess(status)
    setAxOk((await safe(api.call('diaAccessibility'))) ?? true)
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
    else begin(true)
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
        <div className={'dl-welcome' + (requested ? ' compact' : '')}>
          {orb}
          <h1>How can I help?</h1>
          <p>Tell Dia what to do. It shares your screen and does it for you.</p>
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
              if (!live) begin(false)
              else void ask(text)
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
          {floating && !live && (
            <button
              title={shareMode === 'screen' ? 'Sharing: entire screen. Click to pick a window' : 'Sharing: a window. Click to share the entire screen'}
              aria-label={shareMode === 'screen' ? 'Share entire screen' : 'Share a window'}
              onClick={() => {
                const m = shareMode === 'screen' ? 'window' : 'screen'
                setShareMode(m)
                localStorage.setItem('dia:share', m)
                if (m === 'window') void refresh()
                else request(false)
              }}
            >
              {shareMode === 'screen' ? <MonitorUp size={16} /> : <PictureInPicture2 size={16} />}
            </button>
          )}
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
        {(!floating || live || requested || log.length > 0 || captions.length > 0) && <div className="dl-sub">
          {!live ? (
            <div className="dl-share" role="radiogroup" aria-label="What to share">
              <MonitorUp size={15} />
              {(['screen', 'window'] as const).map((m) => (
                <button
                  key={m}
                  role="radio"
                  aria-checked={shareMode === m}
                  className={shareMode === m ? 'on' : ''}
                  aria-label={m === 'window' ? 'Choose a window' : 'Entire screen'}
                  onClick={() => {
                    setShareMode(m)
                    localStorage.setItem('dia:share', m)
                    if (m === 'window') {
                      voice(false)
                      void refresh()
                    } else request(false)
                  }}
                >
                  {m === 'screen' ? 'Entire screen' : 'A window'}
                </button>
              ))}
            </div>
          ) : (
            <button title={windowName} onClick={() => view(!preview)}>
              {preview ? <EyeOff size={15} /> : <Eye size={15} />}
              <span>{windowName}</span>
            </button>
          )}
          {(log.length > 0 || captions.length > 0) && (
            <button className={'dl-logbtn' + (showLog ? ' on' : '')} aria-pressed={showLog} onClick={() => setShowLog(!showLog)}>
              Transcript
            </button>
          )}
        </div>}
        {requested && !live && (
          <div className="dl-picker">
            <div className="dl-picker-head">
              <span>{windows.length ? 'Share your whole screen or one window' : access !== 'granted' ? 'Thunder needs Screen Recording permission to see your windows.' : 'No windows found. Open the app you want help with, then refresh.'}</span>
              <button aria-label="Refresh windows" title="Refresh windows" onClick={refresh}>
                <RefreshCw size={15} />
              </button>
            </div>
            {!windows.length && access !== 'granted' && (
              <div className="dl-perm">
                <p>Turn on Thunder under Privacy &amp; Security › Screen Recording, then quit and reopen Thunder. macOS only applies the change after a restart.</p>
                <div className="dl-step-actions">
                  <button className="dl-primary" onClick={() => void api.call('diaOpenScreenSettings')}>Open Screen Recording settings</button>
                  <button onClick={() => void refresh()}>Check again</button>
                </div>
              </div>
            )}
            {!teach && !axOk && windows.length > 0 && (
              <div className="dl-perm">
                <p>Control mode moves the mouse and types for you, so it needs Accessibility permission. Turn on Thunder under Privacy &amp; Security › Accessibility.</p>
                <div className="dl-step-actions">
                  <button className="dl-primary" onClick={() => void api.call('diaOpenAccessibilitySettings')}>Open Accessibility settings</button>
                  <button onClick={() => void refresh()}>Check again</button>
                </div>
              </div>
            )}
            <div className="dl-grid" role="radiogroup" aria-label="Window">
              {[...windows].sort((a, b) => Number(b.kind === 'screen') - Number(a.kind === 'screen')).map((w) => (
                <button
                  key={w.id}
                  role="radio"
                  aria-checked={id === w.id}
                  className={'dl-win' + (id === w.id ? ' on' : '') + (w.kind === 'screen' ? ' screen' : '')}
                  title={w.name}
                  onClick={() => choose(w.id)}
                  onDoubleClick={() => {
                    choose(w.id)
                    setTimeout(() => void startRef.current?.(), 0)
                  }}
                >
                  <span className="dl-thumb">{w.thumb ? <img src={w.thumb} alt="" /> : <MonitorUp size={22} />}</span>
                  <span className="dl-win-name">
                    {w.kind === 'screen' ? <MonitorUp size={14} /> : w.icon && <img src={w.icon} alt="" />}
                    {w.name}
                  </span>
                </button>
              ))}
            </div>
            <div className="dl-picker-foot">
              <small>{windows.find((w) => w.id === id)?.kind === 'screen' ? 'Your whole screen is shared, including notifications.' : 'Only this window is shared.'} Stop any time with Esc twice.</small>
              <button className="dl-primary" title={voiceIntent ? 'Share window and microphone' : text.trim() ? 'Share and send question' : 'Share window'} disabled={!id} onClick={() => void start()}>
                {voiceIntent ? 'Go live' : text.trim() ? 'Share & send' : 'Share'}
              </button>
            </div>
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
                : 'Dia clicks, types and presses keys for you, and only asks before typing into a password field. Needs macOS Accessibility access.'}{' '}
              Press ⌘D to switch voice and typing.
            </small>
          </div>
        )}
        {!active && (live || voiceIntent || options || (requested && !!text.trim())) && (
          <div className="dl-note">
            Live streams mic audio and window video to Codex. Screen questions send a frame to {({ sonnet: 'Sonnet 5.5', haiku: 'Haiku', 'gpt-6-luna': 'GPT-6 Luna' } as const)[model]}. Provider usage applies.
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
            {showLog && captions.slice(floating ? -2 : -4).map((t) => (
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
          <div className="dl-step">
            <div className="dl-step-head">
              <b>{step.kind === 'done' ? 'All done' : step.kind === 'ask' ? 'Dia has a question' : teach ? 'Next step' : 'Proposed action'}</b>
              {!['done', 'ask', 'point'].includes(step.kind) && <code>{describe(step)}</code>}
            </div>
            <p>{step.explanation}</p>
            <div className="dl-step-actions">
              {step.kind === 'point' && (
                <button className="dl-primary" onClick={() => void ask('I did that. What is next?')}>
                  Done, next step
                </button>
              )}
              {!['done', 'ask', 'point'].includes(step.kind) && busy && <span className="dl-running">Doing it…</span>}
              {step.kind !== 'done' && (
                <button onClick={() => void ask('That did not work or is not what I meant. Suggest another way.')}>Try another way</button>
              )}
              {step.kind === 'done' && <button onClick={stop}>Stop sharing</button>}
            </div>
          </div>
        )}
        {dictating && !options && (
          <button onClick={() => api.call('diaStopAudio')}>
            <MicOff size={15} />
            Stop dictation
          </button>
        )}
        {showLog && log.length > 0 && (
          <details className="dl-convo" open>
            <summary>Conversation · {log.length}</summary>
            {log.slice(-12).map((line, i) => {
              const me = line.startsWith('You · ')
              return (
                <div key={i} className={'dl-msg ' + (me ? 'me' : 'dia')}>
                  {line.replace(/^(You|Dia) · /, '')}
                </div>
              )
            })}
          </details>
        )}
      </div>
      {!floating && !live && !requested && (
          <div className="dl-ideas">
            {[
              'Walk me through this screen',
              'Help me fill in this form',
              'Explain what this error means',
              'Find the setting I need'
            ].map((idea) => (
              <button
                key={idea}
                onClick={() => {
                  edit(idea)
                  begin(false)
                }}
              >
                {idea}
              </button>
            ))}
          </div>
      )}
      {!floating && !live && !requested && <DiaTasks />}
      <div className="dia-video" hidden={!live || !preview}>
        <video muted ref={video} />
        {step && !['done', 'ask'].includes(step.kind) && <i style={{ left: step.x * 100 + '%', top: step.y * 100 + '%' }} />}
      </div>
    </div>
  )
}
