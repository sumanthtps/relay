/// <reference lib="dom" />
// Explicit opt-in. Uses the signed-in Codex CLI, a test-only window and synthesized audio.
import { _electron as electron } from 'playwright'
import { strict as assert } from 'node:assert'
import { join,resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync,readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { RelayDb } from '../../src/core/db'

if(process.env.DIA_LIVE_TEST!=='1')throw Error('Set DIA_LIVE_TEST=1 to allow live provider usage.')
const home=mkdtempSync(join(tmpdir(),'dia-live-e2e-'))
const db=new RelayDb(join(home,'relay.db'))
db.saveSettings({onboarded:true,theme:'dark',claudePathOverride:resolve('test/fakes/fake-claude.mjs')})
db.close()
const wav=join(home,'question.wav')
execFileSync('say',['-o',wav+'.aiff','What number is on my screen? Please answer with the number only.'])
execFileSync('afconvert',['-f','WAVE','-d','LEI16',wav+'.aiff',wav])
function phrase(name:string,text:string) {
 const file=join(home,name)
 execFileSync('say',['-o',file+'.aiff',text])
 execFileSync('afconvert',['-f','WAVE','-d','LEI16',file+'.aiff',file+'.wav'])
 return readFileSync(file+'.wav').toString('base64')
}
const second=phrase('second','The number has changed. Please check the window again and say the new number.')
const end=phrase('stop','Stop sharing.')
const app=await electron.launch({...(process.env.APP?{executablePath:process.env.APP,args:[]}:{args:['.']}),env:{...process.env,RELAY_DATA_DIR:home,RELAY_USER_DATA:join(home,'profile')}})
let w=await app.firstWindow()
w.setDefaultTimeout(12000)
const btn=(name:string)=>w.getByRole('button',{name,exact:true}).first()
const title='Dia test '+Date.now()
try{
 await w.evaluate((processShare)=>{localStorage.setItem('dia:wake','off');localStorage.setItem('dia:share',processShare)}, process.env.DIA_FLOATING==='1'?'window':'screen')
 await btn('Dia').click()
 if(process.env.DIA_FLOATING==='1'){
   const opening=app.waitForEvent('window')
   await w.getByRole('button',{name:/Floating bar/}).click()
   w=await opening
   w.setDefaultTimeout(12000)
   await btn('Start live').waitFor()
 }
 const permission=await app.evaluate(async({BrowserWindow,systemPreferences},title)=>{
  const target=new BrowserWindow({width:840,height:550,show:true,webPreferences:{sandbox:true,nodeIntegration:false}})
  await target.loadURL('data:text/html,'+encodeURIComponent('<title>'+title+'</title><body style="background:white;text-align:center;font:bold 210px system-ui"><div style="margin-top:90px">524</div><progress></progress>'))
  return {screen:systemPreferences.getMediaAccessStatus('screen'),mic:systemPreferences.getMediaAccessStatus('microphone'),control:systemPreferences.isTrustedAccessibilityClient(false)}
 },title)
 console.log('Mac permissions',permission)
 await w.bringToFront()
 await w.evaluate(async encoded=>{
   const state:any=(window as any).testLive={peers:[],streams:[],energy:0}
   const RTC=window.RTCPeerConnection
   window.RTCPeerConnection=class extends RTC{
     constructor(config?:RTCConfiguration){super(config);state.peers.push(this)}
   }
   const audio=new AudioContext()
   await audio.resume()
   const buf=await audio.decodeAudioData(Uint8Array.from(atob(encoded),v=>v.charCodeAt(0)).buffer)
   const dest=audio.createMediaStreamDestination()
   state.speak=async(other?:string)=>{
    const src=audio.createBufferSource()
    src.buffer=other?await audio.decodeAudioData(Uint8Array.from(atob(other),v=>v.charCodeAt(0)).buffer):buf
    src.connect(dest);src.start()
   }
   const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
   navigator.mediaDevices.getUserMedia=async (c:any)=>{
     if(c.audio&&c.video===false){state.mic=dest.stream;return dest.stream}
     if(!state.allowed||c.audio!==false||c.video?.mandatory?.chromeMediaSourceId!==state.allowed)throw Error('Unexpected video source')
     const stream=await original(c)
     state.streams.push(stream)
     return stream
   }
   const play=HTMLMediaElement.prototype.play
   HTMLMediaElement.prototype.play=function(){
     if(this instanceof HTMLAudioElement&&this.srcObject instanceof MediaStream){
       this.muted=true
       const src=audio.createMediaStreamSource(this.srcObject)
       const a=audio.createAnalyser(),g=audio.createGain()
       g.gain.value=0;src.connect(a);a.connect(g);g.connect(audio.destination)
       const data=new Float32Array(1024)
       setInterval(()=>{a.getFloatTimeDomainData(data);state.energy=Math.max(state.energy,...data)},50)
     }
     return play.call(this)
   }
 },readFileSync(wav).toString('base64'))
 if(process.env.DIA_FLOATING==='1') await btn('Start live').click()
 else {
   await btn('Options').click()
   await w.getByLabel('Share',{exact:true}).selectOption('window')
 }
 const option=w.getByRole('radio',{name:title})
 await option.waitFor()
 const target=await w.evaluate(async(t)=>(await (window as any).relay.call('diaWindows')).find((x:any)=>x.name===t)?.id,title)
 assert(target)
 await w.evaluate(id=>{(window as any).testLive.allowed=id},target)
 await option.click()
 await btn(process.env.DIA_FLOATING==='1'?'Go live':'Share').click()
 await btn('Stop sharing').waitFor()
 await w.waitForFunction(()=>!!document.querySelector('video')?.videoWidth)
 if(process.env.DIA_FLOATING!=='1') await btn('Start live').click()
 await btn('Mute mic').waitFor({timeout:40000})
 await w.waitForFunction(async()=>{
   const stats=await (window as any).testLive.peers[0].getStats()
   return Array.from(stats.values()).some((x:any)=>x.type==='outbound-rtp'&&x.kind==='video'&&x.framesEncoded>=10)
 })
 await btn('Mute mic').click()
 assert.equal(await w.evaluate(()=>(window as any).testLive.mic.getAudioTracks()[0].enabled),false)
 await btn('Unmute').click()
 await w.evaluate(()=>(window as any).testLive.speak())
 await btn('Transcript').click()
 await w.waitForFunction(()=>/524|five (hundred and )?twenty.four/i.test(document.querySelector('.dia-call')?.textContent||''),undefined,{timeout:60000})
 await w.waitForFunction(()=>(window as any).testLive.energy>0.001)
 console.log('Live captions:',await w.locator('.dia-call').innerText())
 console.log('Media stats',await w.evaluate(async()=>{
   const t=(window as any).testLive
   const stats=await t.peers[0].getStats()
   return {peak:t.energy,rtp:Array.from(stats.values()).filter((x:any)=>['inbound-rtp','outbound-rtp'].includes(x.type)).map((x:any)=>[x.type,x.kind,x.bytesReceived||x.bytesSent,x.framesEncoded])}
 }))
 await w.screenshot({path:join(home,'live.png')})
 await app.evaluate(async({BrowserWindow},title)=>{
   const target=BrowserWindow.getAllWindows().find(w=>w.getTitle()===title)!
   await target.webContents.executeJavaScript("document.querySelector('div').textContent='839'")
 },title)
 await w.waitForTimeout(1200)
 await w.evaluate(encoded=>(window as any).testLive.speak(encoded),second)
 await w.waitForFunction(()=>/839|eight (hundred and )?thirty.nine/i.test(document.querySelector('.dia-call')?.textContent||''),undefined,{timeout:50000})
 console.log('Updated captions:',await w.locator('.dia-call').innerText())
 await w.screenshot({path:join(home,'changed.png')})
 await w.evaluate(encoded=>(window as any).testLive.speak(encoded),end)
 await btn('Stop sharing').waitFor({state:'detached',timeout:20000})
 assert(await w.evaluate(()=>{const t=(window as any).testLive;return t.peers.length===1&&t.mic.getAudioTracks()[0].readyState==='ended'&&t.peers[0].connectionState==='closed'}))

 assert(await w.evaluate(()=>(window as any).testLive.streams[0].getTracks().every((t:any)=>t.readyState==='ended')))
 console.log('Live test passed',home)
}catch(e){
 console.log('Call state:',await w.locator('.dia-call, .desktop-dia [role=alert], .toast, .desktop-dia .dia-text').allTextContents())
 throw e
}finally{await app.close()}
