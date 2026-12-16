import { useEffect, useRef, useState } from 'react'
import { LiveWindow } from './live'
import { MicOff, AudioLines, PhoneOff, MonitorUp, MousePointer2, GraduationCap, Mic, LockKeyhole, RefreshCw } from 'lucide-react'
import { api, safe, toast } from './store'
import type { Api } from '../../preload/api'

type Step = Awaited<ReturnType<Api['diaSuggest']>>
export function Desktop() {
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
  const call=useRef<LiveWindow|null>(null)
  const [phase,setPhase]=useState<'off'|'connecting'|'live'>('off')
  const [muted,mute]=useState(false)
  const [captions,caption]=useState<{id:string;role:string;transcript:string}[]>([])
  const [stats,metrics]=useState({frames:0,seconds:0})
  const [error,setError]=useState('')
  const latest=useRef(ask)
  latest.current=ask
  function interrupt(){
    generation.current++
    show(undefined)
    wait(false)
    void api.call('diaInterrupt')
  }
  function endCall(){
    call.current?.close()
    call.current=null
    setPhase('off')
    mute(false)
    caption([])
  }
  function startCall(){
    if(!stream.current||call.current)return
    interrupt()
    follow(false)
    setError('')
    setPhase('connecting')
    metrics({frames:0,seconds:0})
    const connection=call.current=new LiveWindow({
      connected:()=>setPhase('live'),
      failed:message=>{setError(message);endCall()},
      interrupt,
      caption:t=>{
        if(t.role==='user'&&/^(stop sharing|end (the )?call|stop listening)[.!?]?$/i.test(t.transcript.trim())){stop();return}
        caption(old=>[...old.filter(x=>x.id!==t.id),t].slice(-4))
      },
      delegate:async text=>{
        const next=await latest.current(text)
        if(!next)return
        return next.explanation+(['point','ask','done'].includes(next.kind)?'':' This action needs your approval in Dia.')
      },
      metrics:(frames,seconds)=>metrics({frames,seconds})
    })
    void connection.start(stream.current)
  }
  function release() {
    endCall()
    generation.current++
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    share(false)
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
    let next:Step
    try{
      next=await api.call('diaSuggest', nextLog.join('\n'), canvas.toDataURL('image/jpeg', 0.82).split(',')[1], teach, model)
    }catch(e){
      if(token===generation.current){wait(false);toast((e as Error).message)}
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
  return (
    <div className="desktop-dia">
      <div className="dia-modes">
        {['Teach', 'Control'].map((x, i) => {
          const Icon = i ? MousePointer2 : GraduationCap
          return (
            <button
              key={x}
              disabled={busy||phase!=='off'}
              aria-pressed={teach === (i === 0)}
              onClick={() => {
                mode(i === 0)
                show(undefined)
                follow(false)
              }}
            >
              <Icon size={21} />
              <span>
                <strong>{x}</strong>
                <small>
                  {i ? 'Review each click, keystroke or scroll before it runs.' : 'Follow on-screen markers and step-by-step guidance.'}
                </small>
              </span>
            </button>
          )
        })}
      </div>
      <section>
        <div className="dia-line">
          <h3>
            <MonitorUp size={17} /> Desktop assistance
          </h3>
          <select disabled={phase!=='off'} aria-label="Vision model" value={model} onChange={(e) => speed(e.target.value as typeof model)}>
            <option value="sonnet">Sonnet 5.5</option>
            <option value="haiku">Fast · Haiku</option>
            <option value="gpt-6-luna">GPT-6 Luna</option>
          </select>
          {live && teach && phase==='off' && (
            <label>
              <input type="checkbox" checked={watch} onChange={(e) => follow(e.target.checked)} /> Send changed frames for ongoing guidance
              (up to every 5s)
            </label>
          )}
        </div>
        {!live ? (
          <div className="dia-share">
            <div className="dia-window-icon">
              <MonitorUp size={36} strokeWidth={1.4} />
            </div>
            <h2>Share one window</h2>
            <p>
              Dia sends a frame and your conversation to the selected model for each step. You can switch windows and keep the conversation.
            </p>
            <div className="dia-flex">
              {!requested ? (
                <button className="btn pr" onClick={refresh}>
                  Choose a window
                </button>
              ) : (
                <>
                  <button className="ib" aria-label="Refresh windows" onClick={refresh}>
                    <RefreshCw size={16} />
                  </button>
                  <select aria-label="Window" value={id} onChange={(e) => choose(e.target.value)}>
                    <option value="">Choose a window</option>
                    {windows.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <button className="btn pr" disabled={!id} onClick={start}>
                    Share window
                  </button>
                </>
              )}
            </div>
            {requested && !windows.length && <small>No windows found. Check Screen Recording permissions, then refresh.</small>}
          </div>
        ) : (
          <div className="dia-flex">
            <button className="btn dn" onClick={stop}>
              Stop sharing
            </button>
            {phase==='off'?<>
              <button className="btn pr" onClick={startCall}><AudioLines size={16}/> Start live</button>
              <button className="btn" onClick={()=>safe(api.call('diaListen','voice','0'))}><Mic size={15}/> Local dictation</button>
            </>:<>
              <button className="btn" disabled={phase!=='live'} onClick={()=>{call.current?.setMuted(!muted);mute(!muted)}}>{muted?<MicOff size={15}/>:<Mic size={15}/>}{muted?'Unmute':'Mute mic'}</button>
              <button className="btn dn" onClick={()=>{interrupt();endCall()}}><PhoneOff size={15}/>End live</button>
            </>}
            <small>Press Esc twice to stop</small>
          </div>
        )}
        {error&&<p role="alert" className="dia-hot">{error}</p>}
        {live&&(phase==='off'?<p>Start live sends continuous window video and microphone audio to Codex. Screen questions also send a frame to the selected vision model. Provider usage applies.</p>:
        <div className="dia-call" role="status">
          <div className="dia-line"><strong><span className="dot"/>{phase==='connecting'?'Connecting…':muted?'Mic muted · Video live':'Voice and video live'}</strong>
          <small>{Math.floor(stats.seconds/60)}:{String(stats.seconds%60).padStart(2,'0')} · {stats.frames} frames encoded</small></div>
          {captions.map(t=><div className="dia-caption" key={t.id}><b>{t.role==='user'?'You':'Dia'}</b> {t.transcript}</div>)}
        </div>)}
        <div className="dia-video" hidden={!live}>
          <video muted ref={video} />
          {step && !['done', 'ask'].includes(step.kind) && <i style={{ left: step.x * 100 + '%', top: step.y * 100 + '%' }} />}
        </div>
        {log.length > 0 && (
          <details>
            <summary>Conversation</summary>
            {log.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
        )}
        {step && (
          <div className="dia-text">
            {step.explanation}
            {!['done', 'ask', 'point'].includes(step.kind) && (
              <div className="dia-flex">
                <code>
                  {step.kind} {step.value}
                </code>
                <button className="btn pr" onClick={apply}>
                  Review action
                </button>
              </div>
            )}
          </div>
        )}
        {live && (
          <form
            className="dia-flex"
            onSubmit={(e) => {
              e.preventDefault()
              void ask(text)
            }}
          >
            <input style={{ flex: 1 }} placeholder="What would you like to do?" value={text} onChange={(e) => edit(e.target.value)} />
            <button className="btn pr" disabled={!live || !text.trim()}>
              {busy ? 'Redirect' : 'Ask Dia'}
            </button>
          </form>
        )}
        {busy && <small>Working…</small>}
      </section>
      <div className="dia-line">
        <small>
          <LockKeyhole size={13} /> Local dictation uses on-device speech recognition. Live uses Codex.{' '}
          {teach ? 'Sharing requires Screen Recording permission.' : 'Control requires Accessibility. Handle sensitive actions yourself.'}
        </small>
        <small>Open Desktop　⌘ ⇧ J</small>
      </div>
    </div>
  )
}
