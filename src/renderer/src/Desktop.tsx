import { useEffect, useRef, useState } from 'react'
import { requestedApp } from '../../shared/dia-control'
import { LiveWindow } from './live'
import {
  MicOff,
  AudioLines,
  PhoneOff,
  MonitorUp,
  Mic,
  RefreshCw,
  Square,
  ArrowUp,
  X,
  GripVertical,
  Eye,
  EyeOff,
  Settings2,
  ScrollText,
  Ear
} from 'lucide-react'
import './dia-live.css'
import './dia-motion.css'
import { api, getState, openSession, quietSessions, safe, set, toast, useStore } from './store'
import type { Api } from '../../preload/api'

type Step = Awaited<ReturnType<Api['diaSuggest']>>
function describe(step: NonNullable<Step>) {
  if (step.kind === 'open_app') return 'Open ' + step.value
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
export async function startDiaTask(task: string): Promise<boolean> {
  const text = task.trim()
  if (!text) return false
  const pick = localStorage.getItem('dia:task-model') || undefined
  const here = getState()
  const back = () => set({ page: here.page, currentSessionId: here.currentSessionId })
  const session = await safe(api.call('createSession', { projectId: null, mode: 'auto', ...(pick ? { model: pick } : {}) }))
  if (!session) return false
  quietSessions.add(session.id)
  back()
  await safe(api.call('updateSession', session.id, { title: 'Dia · ' + text.slice(0, 60) }))
  await safe(api.call('setChatInstructions', session.id, TASK_PREFIX.replace(/\n\nTask: $/, '')))
  const sent = await safe(api.call('send', session.id, text))
  back()
  if (sent === null) return false
  const st = await safe(api.call('diaState'))
  await safe(api.call('diaConfigure', { tasks: [session.id, ...(st?.settings.tasks ?? [])].slice(0, 30) }))
  window.dispatchEvent(new CustomEvent('dia-tasks'))
  return true
}
const BACKGROUND =
  /\b(e-?mails?|inbox|mail|slack|notion|calendar|linear|github|google (docs?|drive|sheets)|research|summari[sz]e|draft|remind|invoice|report)\b/i
const SCREEN = /\b(screen|open|launch|fill|click|this window|this page|here|spotify|play|open (the )?app|on my mac|tap|scroll|type)\b/i
export function looksLikeBackground(text: string) {
  return /^(in the background|background)\b[:,]?/i.test(text.trim()) || (BACKGROUND.test(text) && !SCREEN.test(text))
}
export function DiaTaskList({ compact = false }: { compact?: boolean }) {
  const [ids, setIds] = useState<string[]>([])
  const sessions = useStore((s) => s.sessions)
  const approvals = useStore((s) => s.approvals)
  useEffect(() => {
    const load = () => void api.call('diaState').then((s) => setIds(s.settings.tasks ?? []))
    load()
    window.addEventListener('dia-tasks', load)
    return () => window.removeEventListener('dia-tasks', load)
  }, [])
  const keep = (next: string[]) => {
    setIds(next)
    void safe(api.call('diaConfigure', { tasks: next }))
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
  if (!rows.length)
    return compact ? null : <p className="dl-tasks-empty">No tasks yet. Ask Dia to do something with your apps and it runs here.</p>
  return (
    <div className={'dl-tasks' + (compact ? ' compact' : '')}>
      {rows.map((s) => {
        const st = state(s)
        return (
          <div key={s.id} className={'dl-task ' + st.tone}>
            <span className={'dl-task-dot ' + st.tone} aria-hidden="true" />
            <button className="dl-task-title" title="Open to watch or take over" onClick={() => void openSession(s.id)}>
              {s.title.replace(/^Dia · /, '')}
            </button>
            {!compact && <span className={'dl-task-state ' + st.tone}>{st.label}</span>}
            <button aria-label="Remove from list" title="Remove from list" onClick={() => keep(ids.filter((x) => x !== s.id))}>
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
export function useRunningTasks() {
  const [ids, setIds] = useState<string[]>([])
  const sessions = useStore((s) => s.sessions)
  useEffect(() => {
    const load = () => void api.call('diaState').then((s) => setIds(s.settings.tasks ?? []))
    load()
    window.addEventListener('dia-tasks', load)
    return () => window.removeEventListener('dia-tasks', load)
  }, [])
  return sessions.filter(
    (s) => ids.includes(s.id) && (s.status === 'running' || s.status === 'planning' || s.status === 'awaiting_approval')
  ).length
}

export function Desktop({ floating = false }: { floating?: boolean }) {
  const [options, settings] = useState(false)
  const [preview, view] = useState(!floating)
  const [voiceIntent, voice] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const [dictating, dictate] = useState(false)
  const [wakeReady, setWakeReady] = useState(false)
  const [wakeError, setWakeError] = useState('')
  const [starting, setStarting] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const captureGeneration = useRef(0)
  const captureInFlight = useRef(false)
  useEffect(() => {
    const focusInput = () => {
      if (!document.querySelector('dialog[open]') && document.activeElement === document.body) box.current?.focus()
    }
    const frame = requestAnimationFrame(focusInput)
    window.addEventListener('focus', focusInput)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('focus', focusInput)
    }
  }, [])
  useEffect(() => {
    const read = () =>
      void api.call('diaState').then((s) => {
        dictate(s.recording === 'voice')
        setRecording(s.recording)
        setWakeReady(s.wakeReady)
      })
    read()
    return api.on((e) => {
      if (e.type === 'dia') read()
    })
  }, [])

  const [requested, request] = useState(false)
  const [windows, list] = useState<{ id: string; name: string; kind?: string; thumb?: string; icon?: string }[]>([])
  const [axOk, setAxOk] = useState(true)
  const [recording, setRecording] = useState('')
  const [needAx, setNeedAx] = useState(false)
  const [wakeOn, setWakeOn] = useState(() => localStorage.getItem('dia:wake') !== 'off')
  const [taskModel, setTaskModel] = useState(() => localStorage.getItem('dia:task-model') ?? '')
  const catalog = useStore((st) => st.catalog)
  const [shareMode, setShareMode] = useState<'screen' | 'window'>(() =>
    localStorage.getItem('dia:share') === 'screen' ? 'screen' : 'window'
  )
  const [showLog, setShowLog] = useState(false)
  const [id, choose] = useState(''),
    [live, share] = useState(false),
    [teach, setTeach] = useState(true),
    [model, speed] = useState<'haiku' | 'sonnet' | 'gpt-6-luna'>('gpt-6-luna')
  const [step, show] = useState<Step>(),
    [busy, wait] = useState(false),
    [text, edit] = useState(''),
    [log, add] = useState<string[]>([])
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    generation = useRef(0)
  const call = useRef<LiveWindow | null>(null)
  const [phase, setPhase] = useState<'off' | 'connecting' | 'live'>('off')
  const [muted, mute] = useState(false)
  const [captions, caption] = useState<{ id: string; role: string; transcript: string }[]>([])
  const spokenRequest = captions.findLast((turn) => turn.role === 'user' && turn.transcript.trim())?.transcript
  const [stats, metrics] = useState({ frames: 0, seconds: 0 })
  const [error, setError] = useState('')
  const [lastAction, setLastAction] = useState('')
  const review = step && 'review' in step ? step.review : undefined
  const approvalInFlight = useRef(false)
  const [reviewClock, setReviewClock] = useState<{ id: string; seconds: number }>()
  useEffect(() => {
    if (!review) return
    let timer: ReturnType<typeof setTimeout>
    function tick() {
      if (!review) return
      const remaining = review.expires - Date.now()
      setReviewClock({ id: review.id, seconds: Math.max(0, Math.ceil(remaining / 1000)) })
      if (remaining > 0) timer = setTimeout(tick, remaining % 1000 || 1000)
    }
    tick()
    return () => clearTimeout(timer)
  }, [review])
  const reviewSeconds = review && reviewClock?.id === review.id ? reviewClock.seconds : undefined
  const reviewExpired = !!review && (reviewSeconds === 0 || Date.now() >= review.expires)
  const latest = useRef(submit)
  latest.current = submit
  function interrupt() {
    generation.current++
    show(undefined)
    setLastAction('')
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
    captureGeneration.current++
    setNeedAx(false)
    setLastAction('')
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    share(false)
    if (video.current) video.current.srcObject = null
    show(undefined)
    wait(false)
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
      captureGeneration.current++
    },
    []
  )
  function toggleWake(enabled: boolean) {
    localStorage.setItem('dia:wake', enabled ? 'on' : 'off')
    setWakeOn(enabled)
    setWakeError('')
    if (!enabled && recording === 'wake') void api.call('diaStopAudio')
  }
  useEffect(() => {
    if (!wakeOn || wakeError || starting || requested || live || busy || recording || phase !== 'off') return
    const t = setTimeout(() => {
      if (!stream.current) void api.call('diaListen', 'wake', '0').catch((e) => setWakeError(e.message))
    }, 600)
    return () => clearTimeout(t)
  }, [wakeOn, wakeError, starting, requested, live, phase, busy, recording])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'dia:share' && !stream.current) setShareMode(event.newValue === 'screen' ? 'screen' : 'window')
      if (event.key === 'dia:wake') setWakeOn(event.newValue !== 'off')
    }
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      void api.call('diaStopWake').catch(() => {})
    }
  }, [])
  useEffect(() =>
    api.on((e) => {
      if (e.type === 'dia-panel-opening' && !floating && stream.current) {
        void api.call('diaHandoff', { share: id, voice: phase !== 'off' })
        void api.call('diaInterrupt').catch(() => {})
        release()
      }
      if (e.type === 'dia-wake-off') toggleWake(false)
      if (e.type === 'dia-wake-error') setWakeError(String(e.data))
      if (e.type === 'dia-wake' && wakeOn && !stream.current) {
        const command = String(e.data || '').trim()
        if (command) {
          edit(command)
          void submit(command)
        } else void begin(true, '')
      }
      if (e.type === 'dia-paused') release()
      if (e.type === 'dia-voice' && live) {
        if (/^(stop|pause|cancel)\b/i.test(e.data)) stop()
        else {
          edit(e.data)
          void submit(e.data)
        }
      }
    })
  )
  const startRef = useRef<(() => Promise<void>) | null>(null)
  startRef.current = start
  async function quickShare(withVoice: boolean, input: string) {
    const status = (await safe(api.call('diaScreenAccess'))) || 'granted'
    setAccess(status)
    setAxOk((await safe(api.call('diaAccessibility'))) ?? true)
    const all = (await safe(api.call('diaWindows'))) || []
    list(all)
    const screenSource = all.find((w) => w.kind === 'screen')
    if (!screenSource || status !== 'granted') {
      request(true)
      voice(withVoice)
      return
    }
    voice(withVoice)
    choose(screenSource.id)
    await start(screenSource.id, withVoice, input)
  }
  async function stopWake() {
    const st = await safe(api.call('diaState'))
    if (st?.recording !== 'wake') return
    await safe(api.call('diaStopAudio'))
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 100))
      if ((await safe(api.call('diaState')))?.recording !== 'wake') return
    }
  }
  async function begin(withVoice: boolean, input = text) {
    settings(false)
    if (starting) return
    setStarting(true)
    try {
      await stopWake()
      if (shareMode === 'screen') await quickShare(withVoice, input)
      else {
        voice(withVoice)
        await refresh()
      }
    } finally {
      setStarting(false)
    }
  }
  async function start(sourceId = id, withVoice = voiceIntent, input = text) {
    if (!sourceId || captureInFlight.current || stream.current) return
    captureInFlight.current = true
    const attempt = ++captureGeneration.current
    const current = () => attempt === captureGeneration.current
    const id = sourceId
    setCapturing(true)
    try {
      await stopWake()
      if (!current()) return
      await api.call('diaShare', id)
      if (!current()) { void api.call('diaPauseIfOwner'); return }
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxFrameRate: 10, maxWidth: 1600 }
        } as MediaTrackConstraints
      })
      if (!current() || !video.current) {
        media.getTracks().forEach((t) => t.stop())
        void api.call('diaPauseIfOwner')
        return
      }
      media.getVideoTracks()[0].onended = () => { if (current()) stop() }
      stream.current = media
      video.current.srcObject = media
      await video.current.play()
      if (!current()) return
      share(true)
      request(false)
      if (withVoice) {
        voice(false)
        startCall()
      } else {
        box.current?.focus()
        if (input.trim()) void ask(input)
      }
    } catch (e) {
      if (!current()) return
      stop()
      toast((e as Error).message)
    } finally {
      captureInFlight.current = false
      setCapturing(false)
    }
  }
  async function submit(input: string) {
    const name = requestedApp(input)
    if (name && !stream.current) {
      interrupt()
      const token = generation.current
      setError('')
      try {
        if (await api.call('diaOpenApp', name)) {
          if (generation.current !== token) return
          edit('')
          const result = { kind: 'done' as const, value: name, x: 0, y: 0, explanation: 'Opened ' + name }
          show(result)
          add((old) => [...old, 'You · ' + input, 'Dia · ' + result.explanation])
          return result
        }
      } catch (err) {
        return failed((err as Error).message)
      }
      if (generation.current !== token) return
    }
    if (stream.current) return ask(input)
    if (requested && id) return start(id, voiceIntent, input)
    if (looksLikeBackground(input)) {
      edit('')
      if (await startDiaTask(input)) toast('Started in Tasks.')
    } else await begin(false, input)
  }
  function failed(message: string) {
    wait(false)
    show(undefined)
    setError(message)
    return { kind: 'ask' as const, value: '', x: 0, y: 0, explanation: message }
  }
  async function ask(instruction: string, history = log): Promise<Step | undefined> {
    const v = video.current
    if (!v?.videoWidth || !instruction.trim() || !stream.current) return
    setError('')
    setLastAction('')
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
      ctx.beginPath()
      ctx.moveTo(gx, 0)
      ctx.lineTo(gx, canvas.height)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, gy)
      ctx.lineTo(canvas.width, gy)
      ctx.stroke()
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
      if (token === generation.current) return failed((e as Error).message)
      return
    }
    if (token !== generation.current) return
    if (!next) { wait(false); return }
    const logged = [...nextLog, 'Dia · ' + next.explanation]
    add(logged)
    if (teach || ['done', 'ask', 'point'].includes(next.kind)) { show(next); wait(false); return next }
    if (next.kind !== 'open_app') {
      const allowed = await safe(api.call('diaAccessibility', true))
      if (token !== generation.current) return
      if (!allowed) {
        setAxOk(false)
        setNeedAx(true)
        interrupt()
        return { ...next, kind: 'ask', explanation: 'Accessibility is off. I could not prepare the action.' }
      }
      setNeedAx(false)
    }
    show(next)
    wait(false)
    return next
  }
  async function approve(next: Step) {
    if (!('review' in next) || !next.review || busy || approvalInFlight.current) return
    if (Date.now() >= next.review.expires) {
      interrupt()
      failed('That preview expired. Ask Dia for a fresh suggestion.')
      return
    }
    const token = generation.current
    approvalInFlight.current = true
    wait(true)
    try {
      const done = await api.call('diaApply', next.review.id)
      if (token !== generation.current) return
      if (!done) { failed('No action was applied.'); return }
      const summary = describe(next)
      add((prev) => [...prev, 'Dia · Applied: ' + summary].slice(-18))
      show(undefined)
      setLastAction(summary)
    } catch (e) {
      if (token === generation.current) failed((e as Error).message)
    } finally {
      approvalInFlight.current = false
      if (token === generation.current) wait(false)
    }
  }
  async function checkActionResult() {
    const v = video.current
    if (!v || !stream.current || busy) return
    const active = generation.current
    wait(true)
    const fresh = await new Promise<boolean>((resolve) => {
      let frame = 0
      let seen = 0
      const poll = () => {
        frame = v.requestVideoFrameCallback(() => {
          if (++seen < 2 && active === generation.current) poll()
          else { clearTimeout(timeout); resolve(seen >= 2) }
        })
      }
      const timeout = setTimeout(() => { v.cancelVideoFrameCallback(frame); resolve(false) }, 2500)
      poll()
    })
    if (active !== generation.current) return
    wait(false)
    if (!fresh) { setError('No fresh screen frames arrived. Check sharing and try again.'); return }
    return ask('Check whether the last action worked. Only suggest a new action if needed.')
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
    } else if (live) void stopWake().then(startCall)
    else void begin(true)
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
  const listening = recording === 'wake' && wakeReady
  const orbState = busy ? 'thinking' : active && !muted ? 'listening' : live ? 'watching' : 'idle'
  const orb = (
    <span className={'dl-orb-wrap ' + orbState} aria-hidden="true">
      <span className="dl-ring" />
      <span className="dl-ring r2" />
      <span className={'dl-orb ' + (active && !muted ? 'pulsing' : '')} />
    </span>
  )
  return (
    <div className={'desktop-dia ' + (floating ? 'dl-mini' : 'dl-page')}>
      {!floating && !live && (
        <div className={'dl-welcome' + (requested ? ' compact' : '')}>
          {orb}
          <h1>Work with Dia on your screen</h1>
          <p className="dl-composer-hint">Ask for a pointer, or review one action at a time.</p>
          {!requested && <div className="dl-quick-start" aria-label="Suggested prompts">
            {['Show me where to click', 'Explain this window', 'Help me with the next step'].map((idea) =>
              <button type="button" key={idea} onClick={() => { edit(idea); box.current?.focus() }}>{idea}</button>)}
          </div>}
        </div>
      )}
      <div className="dl-shell">
        <div className="dl-studio-bar">
          <div className="dl-mode-switch" role="group" aria-label="Text guidance mode">
            <button type="button" aria-pressed={teach} disabled={active || busy} title="Show an on-screen marker without acting" onClick={() => { interrupt(); setTeach(true) }}><Eye size={13} /> Guide</button>
            <button type="button" aria-pressed={!teach} disabled={active || busy} title="Review each suggested action before applying it" onClick={() => { interrupt(); setTeach(false) }}><MonitorUp size={13} /> Review actions</button>
          </div>
          {live && <span className="dl-live-chip">{active ? 'Screen shared · live call' : 'Screen shared'}</span>}
          {!live && <span className="dl-composer-hint">Not sharing</span>}
        </div>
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
              if (text.trim()) void submit(text)
            }}
          >
            <input
              aria-label="Ask Dia"
              ref={box}
              autoFocus
              value={text}
              onChange={(e) => edit(e.target.value)}
              placeholder={busy ? 'Redirect Dia…' : active ? 'Type while talking…' : 'Ask Dia…'}
            />
            {text.trim() && (
              <button className="dl-send" aria-label={busy ? 'Redirect' : 'Ask Dia'}>
                <ArrowUp size={18} />
              </button>
            )}
          </form>
          <button
            title="Options"
            aria-label="Options"
            aria-expanded={options}
            onClick={() => {
              settings(!options)
              if (options) box.current?.focus()
            }}
          >
            <Settings2 size={16} />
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
        {(live || log.length > 0 || captions.length > 0 || (!floating && wakeOn && !wakeError && !requested && recording === 'wake')) && (
          <div className="dl-sub">
            {live && (
              <button title={windowName} onClick={() => view(!preview)}>
                {preview ? <EyeOff size={15} /> : <Eye size={15} />}
                <span>{windowName}</span>
              </button>
            )}
            {!floating && !live && wakeOn && !wakeError && !requested && (listening || recording === 'wake') && (
              <span className="dl-wake">
                <Ear size={13} />
                {listening ? 'Listening for “Hey Dia”' : 'Starting mic…'}
              </span>
            )}
            {(log.length > 0 || captions.length > 0) && (
              <button
                className={'dl-logbtn' + (showLog ? ' on' : '')}
                aria-pressed={showLog}
                aria-label="Transcript"
                title={showLog ? 'Hide transcript' : 'Show transcript'}
                onClick={() => setShowLog(!showLog)}
              >
                <ScrollText size={15} />
              </button>
            )}
          </div>
        )}
        {requested && !live && (
          <div className="dl-picker">
            <div className="dl-picker-head">
              <span>
                {windows.length
                  ? shareMode === 'window'
                    ? 'Choose a window'
                    : 'Choose a screen'
                  : access !== 'granted'
                    ? 'Thunder needs Screen Recording permission to see your windows.'
                    : 'No windows found. Open the app you want help with, then refresh.'}
              </span>
              <button aria-label="Refresh windows" title="Refresh windows" onClick={refresh}>
                <RefreshCw size={15} />
              </button>
            </div>
            {!windows.length && access !== 'granted' && (
              <div className="dl-perm">
                <p>
                  Turn on Thunder under Privacy &amp; Security › Screen Recording, then quit and reopen Thunder. macOS only applies the
                  change after a restart.
                </p>
                <div className="dl-step-actions">
                  <button className="dl-primary" onClick={() => void api.call('diaOpenScreenSettings')}>
                    Open Screen Recording settings
                  </button>
                  <button onClick={() => void refresh()}>Recheck</button>
                </div>
              </div>
            )}
            {!teach && !axOk && windows.length > 0 && (
              <div className="dl-perm">
                <p>
                  Review actions needs Accessibility permission to apply approved clicks and typing. Turn on Thunder under Privacy &amp;
                  Security › Accessibility.
                </p>
                <div className="dl-step-actions">
                  <button className="dl-primary" onClick={() => void api.call('diaOpenAccessibilitySettings')}>
                    Settings
                  </button>
                  <button onClick={() => void refresh()}>Recheck</button>
                </div>
              </div>
            )}
            <div className="dl-grid" role="radiogroup" aria-label="Window">
              {windows
                .filter((w) => w.kind === shareMode)
                .map((w) => (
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
              <button
                onClick={() => {
                  if (capturing) stop()
                  request(false)
                  voice(false)
                  box.current?.focus()
                }}
              >
                Cancel
              </button>
              <button
                className="dl-primary"
                title={voiceIntent ? 'Share window and microphone' : text.trim() ? 'Share and send question' : 'Share window'}
                disabled={!id || capturing}
                onClick={() => void start()}
              >
                {capturing ? 'Starting share…' : voiceIntent ? 'Go live' : text.trim() ? 'Share & send' : 'Share'}
              </button>
            </div>
          </div>
        )}
        {options && (
          <div className="dl-options" role="dialog" aria-label="Dia settings">
            {!floating && (
              <label>
                Assistant model
                <select
                  aria-label="Assistant model"
                  value={taskModel}
                  onChange={(e) => {
                    setTaskModel(e.target.value)
                    localStorage.setItem('dia:task-model', e.target.value)
                  }}
                >
                  <option value="">Default</option>
                  {catalog.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Screen model
              <select disabled={active} aria-label="Vision model" value={model} onChange={(e) => speed(e.target.value as typeof model)}>
                <option value="sonnet">Sonnet 5.5</option>
                <option value="haiku">Haiku (fast)</option>
                <option value="gpt-6-luna">GPT-6 Luna</option>
              </select>
            </label>
            <label>
              Share
              <select
                aria-label="Share"
                value={shareMode}
                disabled={live}
                onChange={(e) => {
                  const mode = e.target.value === 'window' ? 'window' : 'screen'
                  setShareMode(mode)
                  localStorage.setItem('dia:share', mode)
                  settings(false)
                  voice(false)
                  if (mode === 'window') void refresh()
                  else request(false)
                  box.current?.focus()
                }}
              >
                <option value="screen">Screen</option>
                <option value="window">Window</option>
              </select>
            </label>
            {!floating && (
              <label className="dl-switch">
                <span>Wake with “Hey Dia”</span>
                <input type="checkbox" aria-label="Wake with Hey Dia" checked={wakeOn} onChange={(e) => toggleWake(e.target.checked)} />
              </label>
            )}
          </div>
        )}
        {wakeOn && wakeError && !live && (
          <div className="dl-error" role="alert">
            {wakeError} <button onClick={() => setWakeError('')}>Retry</button>
          </div>
        )}
        {needAx && (
          <div className="dl-perm" role="alert">
            <p>Enable Thunder in Accessibility to click and type, then retry.</p>
            <div className="dl-step-actions">
              <button className="dl-primary" onClick={() => void api.call('diaOpenAccessibilitySettings')}>
                Settings
              </button>
              <button
                onClick={async () => {
                  if (await safe(api.call('diaAccessibility'))) {
                    setNeedAx(false)
                    setAxOk(true)
                    void ask('Resume the task. The last action was blocked and did not run.')
                  } else toast('Accessibility is still off.')
                }}
              >
                Retry
              </button>
            </div>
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
              <small>{timer}</small>
            </div>
            {showLog &&
              captions.slice(floating ? -2 : -4).map((t) => (
                <div className="dia-caption" key={t.id}>
                  <b>{t.role === 'user' ? 'You' : 'Dia'}</b> {t.transcript}
                </div>
              ))}
          </div>
        )}
        {active && spokenRequest && <div className="dl-voice-handoff">
          <button type="button" disabled={busy} onClick={() => { edit(spokenRequest); box.current?.focus() }}>Use last spoken request</button>
        </div>}
        {busy && (
          <div className="dl-note" role="status">
            <span className="dl-thinking" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {step?.explanation || 'Working…'} <button onClick={interrupt}>Cancel</button>
          </div>
        )}
        {step && !busy && (
          <div className={'dl-step' + ('review' in step && step.review ? ' dl-approval' : '')}>
            {'review' in step && step.review && <>
              <span className="dl-next-badge">Review next action</span>
              <strong className="dl-review-action">{describe(step)}</strong>
              <p className="dl-composer-hint" role={reviewExpired ? 'status' : undefined}>
                {reviewExpired ? 'Preview expired. Refresh to review a new suggestion.' : 'Only this action will run.'}
                {!reviewExpired && reviewSeconds !== undefined && <> Expires in {reviewSeconds}s.</>}
              </p>
            </>}
            <p>{step.explanation}</p>
            {'review' in step && step.review && <div className="dl-review-actions">
              <button type="button" className="dl-primary" disabled={reviewExpired} onClick={() => void approve(step)}>Apply this action</button>
              {reviewExpired && <button type="button" onClick={() => void ask('Suggest a fresh next action for the same task.')}>Refresh expired preview</button>}
              <button type="button" onClick={interrupt}>Dismiss</button>
              <button type="button" onClick={() => { interrupt(); box.current?.focus() }}>Refine</button>
            </div>}
            {step.kind === 'point' && (
              <button className="dl-primary" onClick={() => void ask('I did that. What is next?')}>
                Next
              </button>
            )}
            {step.kind === 'ask' && <button onClick={() => void ask('That did not work. Suggest another way.')}>Try again</button>}
          </div>
        )}
        {lastAction && !busy && <div className="dl-step" role="status">
          <p>Applied: {lastAction}</p>
          <button type="button" className="dl-primary" onClick={() => void checkActionResult()}>Check result</button>
        </div>}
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
      <div className="dia-video" hidden={!live || !preview}>
        <video muted ref={video} />
        {step && ['point', 'click', 'double_click', 'right_click', 'scroll', 'move', 'drag'].includes(step.kind) && <i style={{ left: step.x * 100 + '%', top: step.y * 100 + '%' }} />}
        {step?.kind === 'drag' && 'x2' in step && 'y2' in step &&
          typeof step.x2 === 'number' && typeof step.y2 === 'number' &&
          <svg className="dl-drag-preview" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <line x1={step.x * 100} y1={step.y * 100} x2={step.x2 * 100} y2={step.y2 * 100} vectorEffect="non-scaling-stroke" />
            <circle cx={step.x2 * 100} cy={step.y2 * 100} r="1" vectorEffect="non-scaling-stroke"/>
          </svg>}
      </div>
    </div>
  )
}
