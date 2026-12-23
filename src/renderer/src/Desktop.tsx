import { useCallback, useEffect, useRef, useState } from 'react'
import { requestedApp } from '../../shared/dia-control'
import { DiaSetup, type DiaSetupState } from './DiaSetup'
import { DiaConversation, useDiaConversation } from './DiaConversation'
import type { DiaVisionModel } from '../../shared/dia-assistant'
import { LiveWindow } from './live'
import {
  AudioLines,
  MicOff,
  PhoneOff,
  MonitorUp,
  Mic,
  RefreshCw,
  Square,
  ArrowUp,
  X,
  Eye,
  EyeOff,
  Settings2,
  Ear,
  ListChecks,
  Monitor,
  MessageSquare,
  Search,
  Sparkles,
  ArrowUpRight
} from 'lucide-react'
import './dia-live.css'
import './dia-motion.css'
import { api, openSession, safe, set, toast, useStore } from './store'
import type { Api } from '../../preload/api'

type Step = Awaited<ReturnType<Api['diaSuggest']>>
function screenModel(): DiaVisionModel {
  const model = localStorage.getItem('dia:vision-model')
  return model === 'haiku' || model === 'sonnet' ? model : 'gpt-6-luna'
}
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
  const session = await safe(api.call('createSession', { projectId: null, mode: 'auto', ...(pick ? { model: pick } : {}) }))
  if (!session) return false
  if (await safe(api.call('updateSession', session.id, { title: 'Dia · ' + text.slice(0, 60) })) === null) return false
  if (await safe(api.call('setChatInstructions', session.id, TASK_PREFIX.replace(/\n\nTask: $/, ''))) === null) return false
  const sent = await safe(api.call('send', session.id, text))
  if (sent === null) return false
  return !!(await safe(api.call('diaTrackAssistantTask', session.id, true)))
}
const BACKGROUND = /\b(e-?mails?|inbox|slack|notion|calendar|linear|github|google (docs?|drive|sheets))\b/i
const SCREEN = /^(?:(?:can you|please) )?(?:show me where|open|launch|click|tap|scroll|fill|type|play)\b|\b(?:my screen|this screen|this window|this page|on my mac)\b/i
export function looksLikeBackground(text: string) {
  return /^(in the background|background)\b[:,]?/i.test(text.trim()) || (BACKGROUND.test(text) && !SCREEN.test(text))
}
function automaticMode(text: string) {
  if (requestedApp(text)) return 'app'
  if (looksLikeBackground(text)) return 'task'
  return SCREEN.test(text) ? 'screen' : 'ask'
}
const modes = {
  auto: { name: 'Auto', icon: Sparkles, placeholder: 'Ask a question or give Dia a task' },
  ask: { name: 'Ask', icon: MessageSquare, placeholder: 'Ask a question' },
  screen: { name: 'Screen', icon: MonitorUp, placeholder: 'What should Dia look for on your screen?' },
  task: { name: 'Task', icon: ListChecks, placeholder: 'Describe a task for Dia to work on' }
} as const
type DiaMode = keyof typeof modes
function DiaTaskList({ ids }: { ids: string[] }) {
  const sessions = useStore((s) => s.sessions)
  const approvals = useStore((s) => s.approvals)
  const rows = ids.map((id) => sessions.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x)
  const state = (s: (typeof rows)[number]) =>
    approvals.some((a) => a.sessionId === s.id) || s.status === 'awaiting_approval'
      ? { label: 'Needs you', tone: 'warn' }
      : s.status === 'running' || s.status === 'planning'
        ? { label: 'Working', tone: 'run' }
        : s.status === 'error'
          ? { label: 'Failed', tone: 'bad' }
          : { label: 'Done', tone: 'ok' }
  if (!rows.length) return <p className="dl-tasks-empty">No tasks yet.</p>
  return (
    <div className="dl-tasks">
      {rows.map((s) => {
        const st = state(s)
        return (
          <div key={s.id} className={'dl-task ' + st.tone}>
            <span className={'dl-task-dot ' + st.tone} aria-hidden="true" />
            <button className="dl-task-title" title="Open to watch or take over" onClick={() => void openSession(s.id)}>
              {s.title.replace(/^Dia · /, '')}
            </button>
            <span className={'dl-task-state ' + st.tone}>{st.label}</span>
            <button aria-label="Remove from list" title="Remove from list" onClick={() => void safe(api.call('diaTrackAssistantTask', s.id, false))}>
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
export function DiaAssistantPage() {
  const [showTasks, setShowTasks] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  const sessions = useStore((s) => s.sessions)
  useEffect(() => {
    let revision = 0
    const load = async () => {
      const current = ++revision
      const state = await safe(api.call('diaState'))
      if (state && revision === current) setIds(state.settings.tasks ?? [])
    }
    load()
    const off = api.on(({ type }) => { if (type === 'dia') void load() })
    return () => { revision++; off() }
  }, [])
  const running = sessions.filter(
    (s) => ids.includes(s.id) && (s.status === 'running' || s.status === 'planning' || s.status === 'awaiting_approval')
  ).length
  return (
    <div className="dia-workspace">
      <div className="dia scroll assistant">
        <header className="drag">
          <b>Dia</b>
          <div className="dia-assistant-tools nodrag">
            <button className="ib" aria-label="Tasks" aria-expanded={showTasks} onClick={() => setShowTasks(!showTasks)}>
              <ListChecks size={15} /> Tasks{running > 0 && <small>{running}</small>}
            </button>
            <button className="ib" title="Floating bar · ⌘⇧J" aria-label="Floating bar" onClick={() => void api.call('diaPanel')}>
              <Monitor size={15} />
            </button>
          </div>
        </header>
        <div className="dia-body">
          <Desktop openTasks={() => setShowTasks(true)} />
          {showTasks && <aside className="dia-assistant-tasks" aria-label="Dia tasks"><DiaTaskList ids={ids} /></aside>}
        </div>
      </div>
    </div>
  )
}

export function Desktop({ floating = false, openTasks }: { floating?: boolean; openTasks?: () => void }) {
  const [options, settings] = useState(false)
  const [preview, view] = useState(!floating)
  const box = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const [mic, setMic] = useState<'off' | 'starting' | 'listening' | 'finishing'>('off')
  const [mode, setMode] = useState<DiaMode>('auto')
  const [modeMenu, setModeMenu] = useState(false)
  const [micSetup, setMicSetup] = useState(false)
  const [voiceDraft, setVoiceDraft] = useState(false)
  const [voiceSend, setVoiceSend] = useState(() => localStorage.getItem('dia:voice-send') === 'on')
  const [launchingTask, setLaunchingTask] = useState(false)
  const taskInFlight = useRef(false)
  const conversation = useDiaConversation()
  const command = useRef<{ token: string; reviewId?: string } | null>(null)
  const [wakeReady, setWakeReady] = useState(false)
  const [wakeError, setWakeError] = useState('')
  const [starting, setStarting] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const captureGeneration = useRef(0)
  const captureInFlight = useRef(false)
  const call = useRef<LiveWindow | null>(null)
  const [phase, setPhase] = useState<'off' | 'connecting' | 'live'>('off')
  const [voiceIntent, setVoiceIntent] = useState(false)
  const [muted, setMuted] = useState(false)
  const [captions, setCaptions] = useState<{ id: string; role: string; transcript: string }[]>([])
  const [seconds, setSeconds] = useState(0)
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
        setRecording(s.recording)
        setWakeReady(s.wakeReady)
      })
    read()
    return api.on((e) => {
      if (e.type === 'dia') read()
    })
  }, [])

  const [requested, request] = useState(false)
  const [loadingSources, setLoadingSources] = useState(false)
  const [sourceQuery, setSourceQuery] = useState('')
  const sourceRequest = useRef(0)
  const [windows, list] = useState<{ id: string; name: string; kind?: string; thumb?: string; icon?: string }[]>([])
  const [recording, setRecording] = useState('')
  const [needAx, setNeedAx] = useState(false)
  const [wakeOn, setWakeOn] = useState(() => localStorage.getItem('dia:wake') === 'on')
  const [taskModel, setTaskModel] = useState(() => localStorage.getItem('dia:task-model') ?? '')
  const catalog = useStore((st) => st.catalog)
  const [shareMode, setShareMode] = useState<'screen' | 'window'>(() =>
    localStorage.getItem('dia:share') === 'screen' ? 'screen' : 'window'
  )
  const [id, choose] = useState(''),
    [live, share] = useState(false),
    [teach, setTeach] = useState(() => localStorage.getItem('dia:screen-help') === 'guide'),
    [model, speed] = useState(screenModel)
  const screenProvider = model === 'gpt-6-luna' ? 'codex' : 'claude'
  const [setup, setSetup] = useState<DiaSetupState>()
  const [setupFailed, setSetupFailed] = useState(false)
  const recheckSetup = useCallback(async () => {
    try {
      const current = await api.call('diaSetup')
      setSetup(current)
      setSetupFailed(false)
      return current
    } catch {
      setSetupFailed(true)
    }
  }, [])
  useEffect(() => {
    const check = () => void recheckSetup()
    check()
    window.addEventListener('focus', check)
    const off = api.on(({ type }) => { if (type === 'status') check() })
    return () => {
      off()
      window.removeEventListener('focus', check)
    }
  }, [recheckSetup])
  const [step, show] = useState<Step>(),
    [busy, wait] = useState(false),
    [text, edit] = useState(''),
    [log, add] = useState<string[]>([])
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    generation = useRef(0)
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
  function interrupt() {
    generation.current++
    show(undefined)
    setLastAction('')
    wait(false)
    void api.call('diaInterrupt')
  }
  const latest = useRef({ ask, reviewing: false })
  latest.current = { ask, reviewing: !!review }
  function endCall() {
    call.current?.close()
    call.current = null
    setPhase('off')
    setMuted(false)
    setCaptions([])
  }
  function startCall() {
    if (!stream.current || call.current) return
    interrupt()
    setError('')
    setPhase('connecting')
    setSeconds(0)
    const connection = new LiveWindow({
      connected: () => setPhase('live'),
      failed: (message) => {
        if (call.current !== connection) return
        endCall()
        setError(message)
      },
      // Talking stops an answer in progress, but never clears or accepts an action waiting for approval.
      interrupt: () => { if (!latest.current.reviewing) interrupt() },
      caption: (turn) => {
        if (turn.role === 'user' && /^(stop sharing|end (the )?call|stop listening)[.!?]?$/i.test(turn.transcript.trim())) {
          stop()
          return
        }
        setCaptions((old) => [...old.filter((x) => x.id !== turn.id), turn].slice(-4))
      },
      delegate: async (request) => {
        if (latest.current.reviewing && /\b(approve|apply|go ahead|yes|confirm)\b/i.test(request))
          return 'An action is still waiting. The person has to press Apply this action on screen.'
        const next = await latest.current.ask(request)
        if (!next) return
        return 'review' in next && next.review
          ? next.explanation + ' This has not happened yet. It waits for the person to press Apply this action.'
          : next.explanation
      },
      metrics: (_frames, elapsed) => setSeconds(elapsed)
    })
    call.current = connection
    void connection.start(stream.current)
  }
  function cancelVoice() {
    const active = command.current
    command.current = null
    setMic('off')
    if (active) void api.call('diaStopVoice', active.token, false).catch(() => {})
  }
  function release() {
    cancelVoice()
    endCall()
    generation.current++
    captureGeneration.current++
    setNeedAx(false)
    setLastAction('')
    add([])
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    share(false)
    if (video.current) video.current.srcObject = null
    show((result) => result?.kind === 'done' ? result : undefined)
    wait(false)
  }
  function stop() {
    sourceRequest.current++
    setLoadingSources(false)
    request(false)
    release()
    void api.call('diaPauseIfOwner')
  }
  useEffect(
    () => () => {
      const active = command.current
      command.current = null
      if (active) void api.call('diaStopVoice', active.token, false).catch(() => {})
      call.current?.close()
      if (stream.current) {
        stream.current.getTracks().forEach((t) => t.stop())
        void api.call('diaPauseIfOwner')
      }
      generation.current++
      captureGeneration.current++
      sourceRequest.current++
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
    if (!wakeOn || setup?.microphone !== 'granted' || wakeError || starting || requested || live || busy || recording || mic !== 'off') return
    const t = setTimeout(() => {
      if (!stream.current) void api.call('diaListen', 'wake', '0').catch((e) => setWakeError(e.message))
    }, 600)
    return () => clearTimeout(t)
  }, [wakeOn, setup?.microphone, wakeError, starting, requested, live, mic, busy, recording])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'dia:share' && !stream.current) setShareMode(event.newValue === 'screen' ? 'screen' : 'window')
      if (event.key === 'dia:wake') setWakeOn(event.newValue === 'on')
      if (event.key === 'dia:voice-send') setVoiceSend(event.newValue === 'on')
      if (event.key === 'dia:screen-help') setTeach(event.newValue === 'guide')
      if (event.key === 'dia:vision-model') speed(screenModel())
    }
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      void api.call('diaStopWake').catch(() => {})
    }
  }, [])
  useEffect(() =>
    api.on((e) => {
      if (e.type === 'dia-panel-opening' && !floating) {
        if (stream.current) stop()
        else cancelVoice()
        void api.call('diaStopWake').catch(() => {})
      }
      if (e.type === 'dia-wake-off') toggleWake(false)
      if (e.type === 'dia-wake-error') setWakeError(String(e.data))
      if (e.type === 'dia-wake' && wakeOn && !stream.current) {
        const spoken = String(e.data || '').trim()
        if (spoken) void submitVoice(spoken)
        else void talk()
      }
      if (e.type === 'dia-paused') release()
      if (e.type === 'dia-live-ended' && call.current?.id === e.data?.id) { endCall(); setError(e.data.reason) }
      if (e.data?.token !== command.current?.token || !command.current) return
      if (e.type === 'dia-voice-ready') setMic((current) => current === 'starting' ? 'listening' : current)
      if (e.type === 'dia-voice-result') {
        const { reviewId } = command.current
        const { text, error, cancelled } = e.data
        command.current = null
        setMic('off')
        if (cancelled) return
        if (error || !text) setError(error || 'I didn’t hear a command. Try again.')
        else void submitVoice(text, reviewId)
      }
    })
  )
  async function stopWake() {
    const st = await safe(api.call('diaState'))
    if (st?.recording !== 'wake') return
    await safe(api.call('diaStopAudio'))
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 100))
      if ((await safe(api.call('diaState')))?.recording !== 'wake') return
    }
  }
  async function begin() {
    settings(false)
    if (starting) return
    setStarting(true)
    try {
      await refresh()
    } finally {
      setStarting(false)
    }
  }
  async function readyToShare(input: string) {
    const current = await recheckSetup()
    if (!current || current.screen !== 'granted') return false
    return !input.trim() || current[screenProvider] === 'ready'
  }
  async function start(sourceId = id, input = text, withVoice = voiceIntent) {
    if (!sourceId || captureInFlight.current || stream.current) return
    captureInFlight.current = true
    const attempt = ++captureGeneration.current
    const current = () => attempt === captureGeneration.current
    const id = sourceId
    setCapturing(true)
    try {
      if (!await readyToShare(withVoice ? '' : input) || !current()) return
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
      setMode('screen')
      share(true)
      request(false)
      setVoiceIntent(false)
      box.current?.focus()
      if (withVoice) startCall()
      else if (input.trim()) void ask(input)
    } catch (e) {
      if (!current()) return
      stop()
      setError((e as Error).message)
    } finally {
      captureInFlight.current = false
      setCapturing(false)
    }
  }
  async function submit(input: string) {
    const prompt = input.trim()
    if (!prompt || prompt.length > 8000 || launchingTask || conversation.pending || busy || capturing) return
    setVoiceDraft(false)
    if (stream.current) return ask(prompt)
    const intent = mode === 'auto' ? automaticMode(prompt) : mode
    const name = intent === 'app' ? requestedApp(prompt) : null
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
          return result
        }
      } catch (err) {
        return failed((err as Error).message)
      }
      if (generation.current !== token) return
    }
    if (intent === 'task') {
      if (taskInFlight.current) return
      taskInFlight.current = true
      setLaunchingTask(true)
      setError('')
      show(undefined)
      try {
        if (await startDiaTask(prompt)) {
          edit('')
          show({ kind: 'done', value: '', x: 0, y: 0, explanation: 'Started in Tasks.' })
        } else setError('Could not start the task. Try again.')
      } finally {
        taskInFlight.current = false
        setLaunchingTask(false)
      }
      return
    }
    if (intent === 'screen' || intent === 'app') {
      if (requested && id) return start(id, prompt)
      if (!requested) await begin()
      return
    }
    setError('')
    show(undefined)
    edit('')
    await conversation.ask(prompt, model)
  }
  async function talkLive() {
    if (call.current) { interrupt(); endCall(); box.current?.focus(); return }
    if (starting || capturing) return
    cancelVoice()
    setError('')
    const current = await recheckSetup()
    if (current?.codex !== 'ready') { setError('Live voice uses Codex. Sign in to it in Settings → Accounts.'); return }
    if (current.microphone !== 'granted') { setMicSetup(true); return }
    if (stream.current) { await stopWake(); startCall(); return }
    if (shareMode === 'screen' && current.screen === 'granted') {
      const available = (await safe(api.call('diaWindows'))) ?? []
      const screens = available.filter((source) => source.kind === 'screen')
      if (screens.length === 1) {
        list(available)
        choose(screens[0].id)
        await start(screens[0].id, '', true)
        return
      }
    }
    setVoiceIntent(true)
    await begin()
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
    const current = await recheckSetup()
    if (token !== generation.current) return
    if (current?.[screenProvider] !== 'ready') { wait(false); return }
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
    if (next.kind === 'done') {
      show(next)
      if (call.current) wait(false)
      else stop()
      return next
    }
    if (teach || next.kind === 'ask' || next.kind === 'point') { show(next); wait(false); return next }
    if (next.kind !== 'open_app') {
      const allowed = await safe(api.call('diaAccessibility'))
      if (token !== generation.current) return
      if (!allowed) {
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
      const history = [...log, 'Dia · Applied: ' + summary].slice(-18)
      add(history)
      show(undefined)
      setLastAction(summary)
      await checkActionResult(history)
    } catch (e) {
      if (token === generation.current) failed((e as Error).message)
    } finally {
      approvalInFlight.current = false
      if (token === generation.current) wait(false)
    }
  }
  async function checkActionResult(history = log) {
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
    return ask('Verify the last action on the screen. Report the result if the task is complete, or propose the next necessary action.', history)
  }
  async function refresh() {
    const attempt = ++sourceRequest.current
    request(true)
    setLoadingSources(true)
    const current = await recheckSetup()
    try {
      if (current?.screen !== 'granted' || sourceRequest.current !== attempt) return current
      const available = (await safe(api.call('diaWindows'))) ?? []
      if (sourceRequest.current !== attempt) return current
      list(available)
      choose((selected) => available.some((window) => window.id === selected) ? selected : '')
      return current
    } finally {
      if (sourceRequest.current === attempt) setLoadingSources(false)
    }
  }
  const settingsOpen = useStore((s) => s.settingsOpen)
  async function submitVoice(input: string, reviewId?: string) {
    const phrase = input.trim().replace(/[.!?]+$/, '')
    if (stream.current && /^(?:stop|stop sharing|cancel)$/i.test(phrase)) {
      stop()
      return
    }
    if (/^(?:approve|apply this action)$/i.test(phrase)) {
      if (step && review && review.id === reviewId && !reviewExpired) await approve(step)
      else setError('There’s no current action to approve.')
      return
    }
    edit(input)
    if (voiceSend) await submit(input)
    else {
      setVoiceDraft(true)
      requestAnimationFrame(() => box.current?.focus())
    }
  }
  async function talk() {
    const running = command.current
    if (running) {
      if (mic === 'starting') cancelVoice()
      else if (mic === 'listening') {
        setMic('finishing')
        try {
          await api.call('diaStopVoice', running.token, true)
        } catch (err) {
          if (command.current === running) { cancelVoice(); setError((err as Error).message) }
        }
      }
      return
    }
    const next = { token: crypto.randomUUID(), reviewId: review?.id }
    command.current = next
    setMicSetup(true)
    setMic('starting')
    setError('')
    try {
      const current = await recheckSetup()
      if (command.current !== next) return
      if (current?.microphone !== 'granted') { cancelVoice(); return }
      await stopWake()
      if (command.current === next) await api.call('diaListen', 'voice', '0', next.token)
    } catch (err) {
      if (command.current === next) { cancelVoice(); setError((err as Error).message) }
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && command.current) {
        e.preventDefault()
        cancelVoice()
        return
      }
      if (e.key === 'Escape' && requested && !stream.current) {
        e.preventDefault()
        closePicker()
        return
      }
      if (!document.querySelector('dialog[open]') && !settingsOpen && e.metaKey && e.key.toLowerCase() === 'd' && !e.repeat) {
        e.preventDefault()
        void talk()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const listening = mic !== 'off'
  const micStatus = mic === 'listening' ? 'Listening…' : mic === 'finishing' ? 'Transcribing…' : 'Opening microphone…'
  const windowName = windows.find((w) => w.id === id)?.name
  const filteredSources = windows.filter((source) => source.kind === shareMode &&
    source.name.toLowerCase().includes(sourceQuery.trim().toLowerCase()))
  function closePicker() {
    sourceRequest.current++
    if (capturing) stop()
    request(false)
    setLoadingSources(false)
    setVoiceIntent(false)
    setSourceQuery('')
    choose('')
    box.current?.focus()
  }
  function selectMode(next: DiaMode) {
    setMode(next)
    setModeMenu(false)
    setError('')
    if (requested && next !== 'screen') closePicker()
    else box.current?.focus()
  }
  function setScreenHelp(guide: boolean) {
    interrupt()
    setNeedAx(false)
    localStorage.setItem('dia:screen-help', guide ? 'guide' : 'review')
    setTeach(guide)
  }
  const waiting = capturing || busy || !!conversation.pending || launchingTask
  const Input = floating ? 'input' : 'textarea'
  const ModeIcon = modes[mode].icon
  const talking = phase !== 'off'
  const orb = <span className={'dl-orb-wrap ' + (busy || conversation.pending ? 'thinking' : phase === 'live' && !muted ? 'listening' : live ? 'watching' : 'idle')} aria-hidden="true">
    <span className="dl-ring" />
    <span className="dl-ring r2" />
    <span className={'dl-orb' + (phase === 'live' && !muted ? ' pulsing' : '')} />
  </span>
  const showStarters = !floating && mode === 'auto' && !live && !requested && !step && !waiting && !conversation.turns.length && !conversation.failed
  const route = !floating && !live && mode === 'auto' && text.trim() ? automaticMode(text.trim()) : undefined
  return (
    <div className={'desktop-dia ' + (floating ? 'dl-mini' : 'dl-page')}>
      {!floating && <div className={'dl-welcome' + (showStarters ? '' : ' compact')}>
        {orb}
        <h1>How can I help?</h1>
        <p>Tell Dia what to do. It asks before it clicks.</p>
      </div>}
      <div className={'dl-shell' + (floating ? ' drag' : '')}>
        <div className="dl-controls">
          {floating && (
            <button className="dl-close nodrag" aria-label="Close Dia" title="Close Dia" onClick={() => window.close()}>
              <X size={16} />
            </button>
          )}
          {floating && orb}
          <button className="nodrag da-floating-mode" aria-label={'Dia mode: ' + modes[mode].name} title={'Dia mode: ' + modes[mode].name}
            aria-expanded={modeMenu} disabled={waiting || live} onClick={() => setModeMenu(!modeMenu)}><ModeIcon size={15} /></button>
          {listening ? (
            <span className="dl-listening" role="status">{micStatus}</span>
          ) : (
            <form className="nodrag" onSubmit={(event) => {
              event.preventDefault()
              if (text.trim()) void submit(text)
            }}>
              <Input
                aria-label="Ask Dia"
                ref={(element: HTMLInputElement | HTMLTextAreaElement | null) => { box.current = element }}
                autoFocus
                value={text}
                maxLength={8000}
                disabled={capturing}
                onKeyDown={(event) => {
                  if (!floating && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    if (text.trim()) void submit(text)
                  }
                }}
                onChange={(event) => edit(event.target.value)}
                placeholder={modes[mode].placeholder}
              />
              {text.trim() && <button className="dl-send" aria-label="Send command" disabled={waiting}><ArrowUp size={17} /></button>}
            </form>
          )}
          {!floating && (
            <button className="nodrag" title="Options" aria-label="Options" aria-expanded={options} onClick={() => settings(!options)}>
              <Settings2 size={16} />
            </button>
          )}
          <button
            className={'dl-mic nodrag' + (listening ? ' recording' : '')}
            aria-label={mic === 'starting' ? 'Cancel microphone' : listening ? 'Finish voice command' : 'Speak a command'}
            title={listening ? 'Stop listening · ⌘D' : 'Speak a command · ⌘D'}
            disabled={mic === 'finishing' || starting || waiting || talking}
            onClick={() => void talk()}
          >
            {listening ? <Square size={13} fill="currentColor" /> : <Mic size={19} />}
          </button>
          {talking && <button className="nodrag" disabled={phase !== 'live'} aria-label={muted ? 'Unmute' : 'Mute mic'} title={muted ? 'Unmute' : 'Mute mic'} onClick={() => {
            call.current?.setMuted(!muted)
            setMuted(!muted)
          }}>{muted ? <MicOff size={17} /> : <AudioLines size={17} />}</button>}
          <button className={'dl-talk nodrag' + (talking ? ' on' : '')} aria-label={talking ? 'End live voice' : 'Start live voice'}
            title={talking ? 'End live voice' : 'Live voice. Dia hears you and sees what you share.'}
            disabled={!talking && (listening || starting || capturing || launchingTask)} onClick={() => void talkLive()}>
            {talking ? <PhoneOff size={16} /> : <AudioLines size={floating ? 16 : 19} />}
          </button>
        </div>
        {route && !requested && !waiting && <p className="da-route">On send · {{
          ask: 'Answer here', app: 'Open an app', screen: 'Choose what to share', task: 'Start a background task'
        }[route]}</p>}
        {modeMenu && <div className="da-modes nodrag" role="group" aria-label="Dia mode">
          {Object.entries(modes).map(([key, { name, icon: Icon }]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => selectMode(key as DiaMode)}><Icon size={14} />{name}</button>
          ))}
        </div>}
        {voiceDraft && <div className="da-dictation" role="status"><Mic size={14} /> Voice draft ready to review and send</div>}
        {mode === 'screen' && !live && !requested && !waiting &&
          <button className="da-choose-share nodrag" onClick={() => void begin()}><MonitorUp size={15} /> Choose what to share</button>}
        <DiaSetup setup={setup} failed={setupFailed} model={screenProvider} review={!teach && !needAx} floating={floating}
          showScreen={live || requested || mode === 'screen'} showMic={micSetup || wakeOn}
          recheck={requested ? refresh : recheckSetup} />
        {!floating && !live && !requested && <div className="dl-sub">
          <div className="dl-share" role="group" aria-label="Share with Dia">
            <MonitorUp size={15} aria-hidden="true" />
            {(['screen', 'window'] as const).map((kind) => (
              <button key={kind} type="button" className={shareMode === kind ? 'on' : ''} aria-pressed={shareMode === kind} onClick={() => {
                setShareMode(kind)
                localStorage.setItem('dia:share', kind)
              }}>{kind === 'screen' ? 'Entire screen' : 'A window'}</button>
            ))}
          </div>
        </div>}
        {talking && <div className="dia-call nodrag" role="status">
          <div className="dia-line">
            <strong><span className="dot" />{phase === 'connecting' ? 'Connecting…' : muted ? 'Mic muted · Dia still sees what you share' : 'Dia is listening'}</strong>
            <small>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</small>
          </div>
          {captions.slice(floating ? -2 : -4).map((turn) => (
            <div className="dia-caption" key={turn.id}><b>{turn.role === 'user' ? 'You' : 'Dia'}</b> {turn.transcript}</div>
          ))}
        </div>}
        {live && (
          <div className="dl-sub">
            <span className="dl-sharing" role="status"><MonitorUp size={15} /> Sharing {windowName || (shareMode === 'screen' ? 'screen' : 'window')}
              <small>{teach ? 'Guide' : 'Review actions'}</small></span>
            <div className="dl-share-controls">
              {!floating && <button aria-label={preview ? 'Hide preview' : 'Show preview'} title={preview ? 'Hide preview' : 'Show preview'} onClick={() => view(!preview)}>
                {preview ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>}
              <button className="dl-stop" aria-label="Stop sharing" title="Stop sharing · Esc twice" onClick={stop}>Stop</button>
            </div>
          </div>
        )}
        {!floating && !live && wakeOn && !wakeError && !requested && !listening && recording === 'wake' && (
          <span className="dl-wake"><Ear size={13} />{wakeReady ? 'Listening for “Hey Dia”' : 'Opening microphone…'}</span>
        )}
        {requested && !live && (
          <div className="dl-picker">
            <div className="dl-picker-head">
              <strong>Choose what to share</strong>
              <button aria-label="Refresh windows" title="Refresh windows" disabled={loadingSources} onClick={refresh}>
                <RefreshCw size={15} />
              </button>
            </div>
            {setup?.screen === 'granted' && <>
              <div className="da-picker-tools">
                <div className="da-modes" role="group" aria-label="Share source type">
                  {(['window', 'screen'] as const).map((kind) => (
                    <button key={kind} disabled={capturing} aria-pressed={shareMode === kind} onClick={() => {
                      setShareMode(kind)
                      localStorage.setItem('dia:share', kind)
                      setSourceQuery('')
                      choose('')
                    }}>{kind === 'window' ? 'Windows' : 'Screens'}</button>
                  ))}
                </div>
                <label className="da-source-search">
                  <Search size={15} aria-hidden="true" />
                  <input aria-label="Find a share source" placeholder="Find a share source" type="search" value={sourceQuery}
                    onChange={(event) => { setSourceQuery(event.target.value); choose('') }} />
                </label>
              </div>
              <div className="da-screen-behavior">
                <div className="da-modes" role="group" aria-label="Screen behavior">
                  <button type="button" aria-pressed={teach} disabled={capturing} onClick={() => setScreenHelp(true)}>Guide</button>
                  <button type="button" aria-pressed={!teach} disabled={capturing} onClick={() => setScreenHelp(false)}>Review actions</button>
                </div>
                <small>{teach ? 'Dia points out what to do.' : 'Review each proposed action before it runs.'}</small>
              </div>
              {loadingSources && <p className="da-source-empty" role="status">Finding share sources…</p>}
              {!loadingSources && filteredSources.length === 0 && <p className="da-source-empty">
                {sourceQuery ? 'No matching sources' : shareMode === 'window' ? 'Open a window and refresh to share it.' : 'No screens found. Refresh to try again.'}
              </p>}
              <div className="dl-grid" role="radiogroup" aria-label="What to share" onKeyDown={(event) => {
                if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)) return
                const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')]
                if (!buttons.length) return
                event.preventDefault()
                const index = buttons.indexOf(event.target as HTMLButtonElement)
                const distance = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
                const next = (index + distance + buttons.length) % buttons.length
                choose(filteredSources[next].id)
                buttons[next].focus()
              }}>
                {filteredSources.map((w, index) => (
                  <button
                    key={w.id}
                    role="radio"
                    aria-checked={id === w.id}
                    tabIndex={id === w.id || (!id && index === 0) ? 0 : -1}
                    className={'dl-win' + (id === w.id ? ' on' : '') + (w.kind === 'screen' ? ' screen' : '')}
                    title={w.name}
                    disabled={capturing}
                    onClick={() => choose(w.id)}
                  >
                    <span className="dl-thumb">{w.thumb ? <img src={w.thumb} alt="" /> : <MonitorUp size={22} />}</span>
                    <span className="dl-win-name">
                      {w.kind === 'screen' ? <MonitorUp size={14} /> : w.icon && <img src={w.icon} alt="" />}
                      {w.name}
                    </span>
                  </button>
                ))}
              </div>
            </>}
            <div className="dl-picker-foot">
              <button onClick={closePicker}>Cancel</button>
              <button
                className="dl-primary"
                title={voiceIntent ? 'Share this and your microphone' : text.trim() ? 'Share and send command' : 'Start sharing'}
                disabled={!id || capturing || loadingSources || setup?.screen !== 'granted' || (!voiceIntent && !!text.trim() && setup[screenProvider] !== 'ready')}
                onClick={() => void start()}
              >
                {capturing ? 'Starting share…' : voiceIntent ? 'Go live' : text.trim() ? 'Share & send' : 'Share'}
              </button>
            </div>
          </div>
        )}
        {options && (
          <div className="dl-options" role="group" aria-label="Dia options">
            <label>
              Screen help
              <select
                aria-label="Screen help"
                value={teach ? 'guide' : 'review'}
                disabled={busy}
                onChange={(e) => setScreenHelp(e.target.value === 'guide')}
              >
                <option value="guide">Guide</option>
                <option value="review">Review actions</option>
              </select>
            </label>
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
              <select disabled={busy} aria-label="Vision model" value={model} onChange={(e) => {
                localStorage.setItem('dia:vision-model', e.target.value)
                speed(screenModel())
              }}>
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
                  selectMode('screen')
                  setSourceQuery('')
                  choose('')
                  void refresh()
                  box.current?.focus()
                }}
              >
                <option value="screen">Screen</option>
                <option value="window">Window</option>
              </select>
            </label>
            {!floating && (
              <>
                <label className="dl-switch">
                  <input type="checkbox" aria-label="Wake with Hey Dia" checked={wakeOn} onChange={(e) => toggleWake(e.target.checked)} />
                  <span>Wake with “Hey Dia”</span>
                </label>
                <label className="dl-switch">
                  <input type="checkbox" checked={voiceSend} onChange={(e) => {
                    setVoiceSend(e.target.checked)
                    localStorage.setItem('dia:voice-send', e.target.checked ? 'on' : 'off')
                  }} />
                  <span>Send voice drafts immediately</span>
                </label>
              </>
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
                    void recheckSetup()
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
        {launchingTask && <div className="dl-note" role="status">Starting a background task…</div>}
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
          <div className={'dl-step' + (review ? ' dl-approval' : '')} role={step.kind === 'done' ? 'status' : undefined}>
            {'review' in step && step.review && <>
              <strong className="dl-review-action">{describe(step)}</strong>
              {reviewExpired ? <small role="status">Preview expired.</small>
                : reviewSeconds !== undefined && <small>Expires in {reviewSeconds}s.</small>}
            </>}
            <p>{step.explanation}</p>
            {step.kind === 'done' && step.explanation === 'Started in Tasks.' && openTasks &&
              <button type="button" onClick={openTasks}>View tasks <ArrowUpRight size={14} /></button>}
            {'review' in step && step.review && <div className="dl-review-actions">
              <button type="button" className="dl-primary" disabled={reviewExpired} onClick={() => void approve(step)}>Apply this action</button>
              {reviewExpired && <button type="button" onClick={() => void ask('Suggest a fresh next action for the same task.')}>Refresh expired preview</button>}
              <button type="button" onClick={interrupt}>Dismiss</button>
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
          <button type="button" onClick={() => void checkActionResult()}>Retry check</button>
        </div>}
      </div>
      {showStarters && <div className="dl-ideas">
        {['Walk me through this screen', 'Help me fill in this form', 'Explain what this error means on my screen', 'Find the setting I need on this screen'].map((idea) => (
          <button key={idea} type="button" onClick={() => { edit(idea); selectMode('screen'); void begin() }}>{idea.replace(/ on (my|this) screen$/, '')}</button>
        ))}
      </div>}
      <DiaConversation conversation={conversation} retry={(prompt) => void conversation.ask(prompt, model)} floating={floating}
        openAccounts={setup && setup.codex !== 'ready' && setup.claude !== 'ready' ? () => {
          if (floating) void safe(api.call('diaOpenProviderSettings'))
          else set({ settingsOpen: true, settingsTab: 'accounts' })
        } : undefined} />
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
