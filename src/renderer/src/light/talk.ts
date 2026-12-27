type Turn = { id: string; role: 'user' | 'assistant'; transcript?: string }
type Call = (name: string, ...args: unknown[]) => Promise<any>
export interface TalkEvents {
  ready(): void
  words(text: string): void
  // Dia's own words, for when her voice is off.
  reply(text: string): void
  // The user's own finished sentence, and what Dia was doing when they began it.
  said(text: string, before: string): void
  work(text: string): void
  phase(): string
  // With how long the call had been on, in milliseconds.
  ended(reason: string, lasted: number): void
}

// A voice call with Dia. The microphone goes to the user's Codex sign-in and nothing on screen does.
export class Talk {
  readonly id = crypto.randomUUID()
  private peer = new RTCPeerConnection()
  private events = this.peer.createDataChannel('oai-events')
  private sound = new AudioContext()
  private meters: AnalyserNode[] = []
  private microphone?: MediaStream
  private player = new Audio()
  private voice?: AnalyserNode
  private closed = false
  private timer?: number
  private lost?: number
  private began = 0
  private waiting: string[] | undefined = []
  private turns = new Map<string, { text: string; before: string }>()

  constructor(private call: Call, private on: TalkEvents, private muted = false) { this.player.muted = muted }

  mute(muted: boolean) { this.muted = this.player.muted = muted }

  async start() {
    try {
      this.timer = window.setTimeout(() => this.fail('Voice took too long to connect. Try again, or type.'), 35_000)
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      if (this.closed) { mic.getTracks().forEach((t) => t.stop()); return }
      this.microphone = mic
      const track = mic.getAudioTracks()[0]
      track.onended = () => this.fail('The microphone disconnected.')
      this.meter(mic)
      this.peer.addTrack(track, mic)
      this.peer.ontrack = (e) => {
        if (e.track.kind !== 'audio' || this.closed) return
        const voice = new MediaStream([e.track])
        this.player.srcObject = voice
        this.voice = this.meter(voice)
        void this.player.play().catch(() => this.fail('Could not play Dia’s voice.'))
      }
      this.events.onmessage = (e) => { if (!this.closed) this.receive(JSON.parse(e.data)) }
      this.events.onclose = () => this.fail('The call ended.')
      this.peer.onconnectionstatechange = () => {
        const drop = () => this.fail('The call dropped. Press the microphone to talk again.')
        clearTimeout(this.lost)
        if (['failed', 'closed'].includes(this.peer.connectionState)) drop()
        // A short gap in the network usually mends itself.
        if (this.peer.connectionState === 'disconnected') this.lost = window.setTimeout(drop, 8000)
      }
      await this.peer.setLocalDescription(await this.peer.createOffer())
      if (this.closed) return
      const sdp = await this.call('diaLiveStart', this.id, this.peer.localDescription!.sdp)
      if (!this.closed) await this.peer.setRemoteDescription({ type: 'answer', sdp })
    } catch (e) {
      this.fail((e as Error).name === 'NotAllowedError' ? 'Allow the microphone for Thunder in System Settings.' : (e as Error).message)
    }
  }

  say(text: string) {
    if (this.waiting) { this.waiting = [text]; return }
    if (!this.closed) void this.call('diaLiveSay', this.id, text.slice(0, 1800)).catch(() => undefined)
  }

  level() {
    const data = new Uint8Array(256)
    return Math.min(1, Math.max(0, ...this.meters.filter((m) => !this.muted || m !== this.voice).map((m) => {
      m.getByteTimeDomainData(data)
      return Math.sqrt(data.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / data.length) * 5
    })))
  }

  private meter(stream: MediaStream) {
    const meter = this.sound.createAnalyser()
    meter.fftSize = 256
    this.sound.createMediaStreamSource(stream).connect(meter)
    this.meters.push(meter)
    return meter
  }

  private receive(e: any) {
    if (e.type === 'session.started') { clearTimeout(this.timer); this.began = Date.now(); const queued = this.waiting ?? []; this.waiting = undefined; this.on.ready(); queued.forEach((t) => this.say(t)) }
    if (e.type === 'error') this.fail(e.error?.message || 'The voice service had a problem.')
    if (e.type === 'turn.created' && (e.turn as Turn).role === 'user') this.turns.set(e.turn.id, { text: e.turn.transcript ?? '', before: this.on.phase() })
    if (e.type === 'turn.delta') {
      const turn = this.turns.get(e.turn_id)
      if (turn && typeof e.delta === 'string') { turn.text += e.delta; this.on.words(turn.text.trim()) }
    }
    if (e.type === 'turn.done') {
      const turn = this.turns.get(e.turn.id)
      this.turns.delete(e.turn.id)
      if (e.turn.role === 'assistant' && this.muted && e.turn.transcript?.trim()) this.on.reply(e.turn.transcript.trim())
      if (turn) this.on.said((e.turn.transcript || turn.text).trim(), turn.before)
    }
    if (e.type === 'delegation.created' && e.item?.target === 'client') {
      const text = e.item.content?.find((c: any) => c.type === 'input_text')?.text
      if (typeof text === 'string' && text.trim()) this.on.work(text.trim())
    }
  }

  fail(reason: string) {
    if (this.closed) return
    this.close()
    this.on.ended(reason, this.began && Date.now() - this.began)
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    clearTimeout(this.lost)
    this.microphone?.getTracks().forEach((t) => t.stop())
    this.events.close()
    this.peer.close()
    this.player.pause()
    this.player.srcObject = null
    void this.sound.close()
    void this.call('diaLiveEnd', this.id).catch(() => undefined)
  }
}
