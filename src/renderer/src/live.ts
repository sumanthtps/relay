import { api } from './store'

type Turn = {id:string;role:'user'|'assistant';transcript:string}
export interface LiveEvents {
  connected():void
  failed(reason:string):void
  interrupt():void
  caption(turn:Turn):void
  delegate(text:string):Promise<string|undefined>
  metrics(frames:number,seconds:number):void
}

// Owns the microphone and RTC transport. The window stream belongs to Desktop.
export class LiveWindow {
  readonly id=crypto.randomUUID()
  private peer=new RTCPeerConnection()
  private events=this.peer.createDataChannel('oai-events')
  private microphone?: MediaStream
  private player=new Audio()
  private closed=false
  private timeout?: number
  private timer?: number
  private started=0
  private turns=new Map<string,Turn>()
  private muted=false

  constructor(private ui:LiveEvents){}

  async start(windowStream:MediaStream) {
    try{
      const video=windowStream.getVideoTracks()[0]
      if(video?.readyState!=='live')throw Error('Choose a visible window first.')
      this.timeout=window.setTimeout(()=>this.fail('Live voice timed out. Check microphone access and your Codex connection.'),35000)
      const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
      if(this.closed){mic.getTracks().forEach(t=>t.stop());return}
      this.microphone=mic
      const audio=mic.getAudioTracks()[0]
      audio.onended=()=>this.fail('Microphone disconnected.')
      video.contentHint='detail'
      this.peer.addTrack(audio,mic)
      this.peer.addTransceiver(video,{direction:'sendonly',streams:[windowStream],sendEncodings:[{maxFramerate:10,maxBitrate:2500000}]})
      this.peer.ontrack=e=>{
        if(e.track.kind!=='audio'||this.closed)return
        this.player.srcObject=new MediaStream([e.track])
        void this.player.play().catch(()=>this.fail('Could not play voice audio.'))
      }
      this.events.onmessage=e=>{
        if(this.closed)return
        try{this.receive(JSON.parse(e.data))}catch{this.fail('Invalid voice session event.')}
      }
      this.events.onclose=()=>this.fail('Live voice disconnected.')
      this.peer.onconnectionstatechange=()=>{
        if(['failed','closed','disconnected'].includes(this.peer.connectionState))this.fail('Call disconnected. Start live again to reconnect.')
      }
      const offer=await this.peer.createOffer()
      if(this.closed)return
      await this.peer.setLocalDescription(offer)
      if(this.closed)return
      const sdp=await api.call('diaLiveStart',this.id,offer.sdp!)
      if(this.closed)return
      await this.peer.setRemoteDescription({type:'answer',sdp})
      if(!this.peer.getTransceivers().some(t=>t.sender.track?.kind==='video'&&['sendrecv','sendonly'].includes(t.currentDirection||'')))
        throw Error('This Codex connection did not accept video.')
    }catch(e){this.fail((e as Error).message)}
  }

  private receive(e:any){
    switch(e.type){
      case 'session.started':
        clearTimeout(this.timeout)
        this.started=Date.now()
        this.ui.connected()
        this.timer=window.setInterval(()=>void this.sample(),1000)
        break
      case 'error':this.fail(e.error?.message||'Voice service error.');break
      case 'session.closed':this.fail('Live session ended.');break
      case 'turn.created':
      case 'turn.done': {
        const t=e.turn as Turn
        if(!['user','assistant'].includes(t.role))return
        if(t.role==='user'&&e.type==='turn.created')this.ui.interrupt()
        if(e.type==='turn.created')this.turns.set(t.id,{...t,transcript:t.transcript||''})
        else this.turns.delete(t.id)
        if(t.transcript)this.ui.caption(t)
        break
      }
      case 'turn.delta':{
        const t=this.turns.get(e.turn_id)
        if(!t||typeof e.delta!=='string')return
        t.transcript+=e.delta
        this.ui.caption({...t})
        break
      }
      case 'delegation.created':{
        const item=e.item
        if(item.target!=='client'||!item.id)return
        const text=item.content?.find((x:any)=>x.type==='input_text')?.text
        if(typeof text!=='string'||!text.trim())return
        void this.ui.delegate(text).then(answer=>{
          if(!answer||this.closed||this.events.readyState!=='open')return
          this.events.send(JSON.stringify({type:'delegation.context.append',delegation_item_id:item.id,channel:'speakable',content:[{type:'input_text',text:answer}]}))
        }).catch(()=>this.fail('The screen request failed.'))
      }
    }
  }
  private async sample(){
    if(this.closed)return
    try{
      const stats=await this.peer.getStats()
      let frames=0
      stats.forEach(x=>{if(x.type==='outbound-rtp'&&x.kind==='video')frames+=x.framesEncoded||0})
      if(!this.closed)this.ui.metrics(frames,Math.floor((Date.now()-this.started)/1000))
    }catch{this.fail('Lost the live connection.')}
  }
  setMuted(value:boolean){
    this.muted=value
    for(const t of this.microphone?.getAudioTracks()||[])t.enabled=!this.muted
  }
  private fail(reason:string){
    if(this.closed)return
    this.close()
    this.ui.failed(reason)
  }
  close(){
    if(this.closed)return
    this.closed=true
    clearTimeout(this.timeout)
    clearInterval(this.timer)
    this.microphone?.getTracks().forEach(t=>t.stop())
    this.events.close()
    this.peer.close()
    this.player.pause()
    this.player.srcObject=null
    void api.call('diaLiveEnd',this.id).catch(()=>{})
  }
}
