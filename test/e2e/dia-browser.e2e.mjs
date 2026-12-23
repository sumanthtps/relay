import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { chromium } from 'playwright'

const root = resolve(process.env.DIA_RENDERER || 'out/renderer')
const types = {'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'}
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return }
    const body = await readFile(file)
    res.writeHead(200, {'Content-Type':types[extname(file)] ?? 'application/octet-stream'}).end(body)
  } catch { res.writeHead(404).end() }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
let browser
let failures = 0
try {
  browser = await chromium.launch({
    executablePath: process.env.DIA_CHROMIUM || undefined,
    args:['--no-sandbox','--no-zygote','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required'],
  })
  const run = async (name, flow, fixture={}) => {
    if (process.env.DIA_CASE && !name.toLowerCase().includes(process.env.DIA_CASE.toLowerCase())) return
    const page = await browser.newPage({ viewport:{width:980,height:800}, reducedMotion:'reduce' })
    page.setDefaultTimeout(20000)
    const pageErrors = []
    page.on('pageerror', (e)=>pageErrors.push(String(e)))
    try {
      await page.addInitScript((initial) => {
        localStorage.setItem('dia:wake','off')
        localStorage.setItem('dia:screen-help', initial.review ? 'review' : 'guide')
        const wait = (ms)=>new Promise((r)=>setTimeout(r,ms))
        const state = window.fixture = {
          opts:initial, calls:[], applies:[], captures:0, activeTracks:0, actions:0, next:0, answers:0, listeners:new Set(),
          emit(type,data){for(const fn of this.listeners) fn({type,data})}
        }
        window.relay = {
          platform:'darwin',
          on: (fn)=>{state.listeners.add(fn);return ()=>state.listeners.delete(fn)},
          pathForFile:()=> '',
          async call(name,...args) {
            state.calls.push([name, ...args.map((arg)=>typeof arg==='string' && arg.length>400?'<frame>':arg)])
            if(name==='diaState')return {recording:'',wakeReady:false,settings:{tasks:[]}}
            if(name==='diaSetup')return {
              screen: state.opts.screenDenied ? 'denied' : 'granted',
              microphone: state.opts.microphone ?? 'granted',
              accessibility: !state.opts.axDenied,
              codex: state.opts.codex ?? 'ready',
              claude: 'ready'
            }
            if(name==='diaRequestMicrophone'){state.opts.microphone='granted';return true}
            if(name==='diaLiveStart')return 'answer'
            if(name==='diaListen' && args[0]==='voice'){
              state.voiceToken=args[2]
              state.emit('dia-voice-ready',{token:state.voiceToken})
              return
            }
            if(name==='diaStopVoice'){
              state.emit('dia-voice-result',{token:args[0],cancelled:!args[1],text:state.opts.spoken})
              return
            }
            if(name==='diaAnswer'){
              const [question, history] = args
              await wait(initial.answerDelay ?? 0)
              state.answers++
              return { engine:'codex', model:'gpt-6-luna', reply:history.length
                ? 'A follow-up to ' + history[0].prompt
                : 'Answer to ' + question }
            }
            if(name==='diaAccessibility')return !state.opts.axDenied
            if(name==='diaWindows')return state.opts.screenDenied?[]:[
              {id:'window:10:0',name:'Synthetic project',kind:'window',thumb:''},
              {id:'screen:2:0',name:'Synthetic display',kind:'screen',thumb:''}
            ]
            if(name==='diaShare'){await wait(state.opts.shareDelay??0);return}
            if(name==='diaPause' || name==='diaPauseIfOwner'){state.emit('dia-paused');return}
            if(name==='diaSuggest'){
              const [,frame,teach]=args
              if (!frame?.startsWith('/9j/')) throw Error('No JPEG reached the bridge')
              const request=++state.next
              await wait(state.opts.modelDelay??0)
              if(teach)return {kind:'point',x:.34,y:.62,value:'',explanation:'Button marked on your screen'}
              if(state.actions)return {kind:'done',x:0,y:0,value:'',explanation:'Verified updated view'}
              return {
                kind:'click',x:.5,y:.5,value:'',explanation:'Approve the synthetic click',
                review:{id:'review-'+request,expires:Date.now()+(state.opts.expired?-20:30000)}
              }
            }
            if(name==='diaApply'){
              if(state.opts.freezeAfterApply) state.opts.frozen=true
              state.applies.push(args[0]);state.actions++;return true
            }
            if(name==='diaOpenApp')return state.opts.appOpen && args[0]==='Calculator'
          }
        }
        window.RTCPeerConnection=class {
          connectionState='connected'
          constructor(){state.peer=this;state.sent=[]}
          createDataChannel(){return this.events={readyState:'open',send:(data)=>state.sent.push(JSON.parse(data)),close(){}}}
          addTrack(track){this.audio=track}
          addTransceiver(track){this.video=track}
          async createOffer(){return {type:'offer',sdp:'m=audio m=video '}}
          async setLocalDescription(){}
          async setRemoteDescription(){setTimeout(()=>this.receive({type:'session.started'}),0)}
          getTransceivers(){return [{sender:{track:this.video},currentDirection:'sendonly'}]}
          async getStats(){return new Map()}
          receive(event){this.events.onmessage({data:JSON.stringify(event)})}
          close(){this.connectionState='closed'}
        }
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async(constraints)=>{
          if(constraints?.audio){
            const track=new AudioContext().createMediaStreamDestination().stream
            state.mic=track.getAudioTracks()[0]
            return track
          }
          state.captures++
          if(state.opts.holdCapture) await new Promise((done)=>{state.releaseCapture=done})
          if(state.opts.captureError) throw Error('Capture fixture failed')
          const canvas=document.createElement('canvas')
          canvas.width=480;canvas.height=272
          const ctx=canvas.getContext('2d')
          let frame=0
          const draw=()=>{ctx.fillStyle=frame++%2?'#abc':'#def';ctx.fillRect(0,0,480,272)}
          draw()
          const timer=setInterval(()=>{if(!state.opts.frozen)draw()},50)
          const stream=canvas.captureStream(15)
          for(const track of stream.getTracks()){
            const orig=track.stop.bind(track)
            state.activeTracks++
            track.stop=()=>{if(track.readyState!=='ended')state.activeTracks--;clearInterval(timer);orig()}
          }
          return stream
        }})
      }, fixture)
      await page.goto('http://127.0.0.1:'+server.address().port+'/#dia-live',{waitUntil:'domcontentloaded'})
      await page.getByRole('textbox',{name:'Ask Dia'}).waitFor()
      await flow(page)
      assert.deepEqual(pageErrors, [], 'renderer emitted unhandled errors')
      console.log('PASS',name)
    } catch (e) { failures++;console.error('FAIL',name,String(e)) }
    finally { await page.close() }
  }
  async function pick(page, review=false) {
    if(review) {
      await page.evaluate(()=>window.dispatchEvent(new StorageEvent('storage',{key:'dia:screen-help',newValue:'review'})))
    }
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Show the button in this window')
    await prompt.press('Enter')
    await page.getByRole('radio',{name:'Synthetic project'}).click()
    return page.getByRole('button',{name:'Share & send',exact:true})
  }
  const count = (page, key)=>page.evaluate((k)=>window.fixture[k],key)
  const apply = (page)=>page.getByRole('button',{name:'Apply this action',exact:true})
  await run('Ask answers and follows up without a screen or microphone permission', async(page)=>{
    await page.getByRole('button',{name:'Dia mode: Auto',exact:true}).click()
    await page.getByRole('button',{name:'Ask',exact:true}).click()
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Click examples')
    await prompt.press('Enter')
    await page.getByText('Answer to Click examples',{exact:true}).waitFor()
    await prompt.fill('Make it shorter')
    await prompt.press('Enter')
    await page.getByText('A follow-up to Click examples',{exact:true}).waitFor()
    assert.equal(await count(page,'captures'),0)
    assert.equal(await page.getByRole('group',{name:'Dia setup'}).count(),0)
  },{screenDenied:true,microphone:'not-determined'})
  await run('Stopping an answer keeps a late reply out of the conversation', async(page)=>{
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('What is a useful example?')
    await prompt.press('Enter')
    await page.getByRole('button',{name:'Stop answer',exact:true}).click()
    await page.waitForFunction(()=>window.fixture.answers===1)
    assert.equal(await page.getByRole('region',{name:'Dia conversation'}).count(),0)
    assert((await count(page,'calls')).some(([name])=>name==='diaCancelAnswer'))
  },{answerDelay:250})
  await run('Screen picker filters sources and waits for explicit confirmation', async(page)=>{
    await page.getByRole('button',{name:'Dia mode: Auto',exact:true}).click()
    await page.getByRole('button',{name:'Screen',exact:true}).click()
    await page.getByRole('button',{name:'Choose what to share',exact:true}).click()
    await page.getByRole('radio',{name:'Synthetic project'}).waitFor()
    const search=page.getByRole('searchbox',{name:'Find a share source'})
    await search.fill('missing')
    await page.getByText('No matching sources',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Screens',exact:true}).click()
    await page.getByRole('radio',{name:'Synthetic display'}).click()
    await page.getByRole('group',{name:'Screen behavior'}).getByRole('button',{name:'Review actions',exact:true}).click()
    assert.equal(await page.getByRole('group',{name:'Screen behavior'}).getByRole('button',{name:'Review actions',pressed:true}).count(),1)
    assert.equal(await count(page,'captures'),0)
    await page.getByRole('button',{name:'Share',exact:true}).click()
    await page.getByRole('button',{name:'Stop sharing',exact:true}).waitFor()
    assert.equal(await count(page,'captures'),1)
  })
  await run('Guide mode uses a JPEG and never applies an action', async(page)=>{
    await (await pick(page)).click()
    await page.getByText('Button marked on your screen',{exact:true}).waitFor()
    assert.equal(await apply(page).count(),0)
    assert.deepEqual(await count(page,'applies'),[])
    assert.equal(await count(page,'captures'),1)
    await page.getByRole('button',{name:'Stop sharing',exact:true}).click()
    await page.getByRole('button',{name:'Stop sharing',exact:true}).waitFor({state:'hidden'})
    assert.equal(await count(page,'activeTracks'),0)
  })
  await run('Review applies the exact token only after approval and checks the result', async(page)=>{
    await (await pick(page,true)).click()
    await apply(page).waitFor()
    assert.deepEqual(await count(page,'applies'),[])
    await apply(page).click()
    await page.getByText('Verified updated view',{exact:true}).waitFor()
    assert.equal(await count(page,'activeTracks'),0)
    assert.deepEqual(await count(page,'applies'),['review-1'])
  })
  await run('Expired preview never dispatches an apply call', async(page)=>{
    await (await pick(page,true)).click()
    await page.getByRole('button',{name:'Refresh expired preview',exact:true}).waitFor()
    assert.equal(await apply(page).isDisabled(),true)
    assert.deepEqual(await count(page,'applies'),[])
  },{expired:true})
  await run('Accessibility denial does not show a usable approval and retry can recover', async(page)=>{
    await (await pick(page,true)).click()
    await page.getByText('Enable Thunder in Accessibility',{exact:false}).waitFor()
    assert.equal(await apply(page).count(),0)
    await page.evaluate(()=>{window.fixture.opts.axDenied=false})
    await page.getByRole('button',{name:'Retry',exact:true}).click()
    await apply(page).waitFor()
    assert.deepEqual(await count(page,'applies'),[])
  },{axDenied:true})
  await run('Stopping sharing discards an in-flight model reply', async(page)=>{
    await (await pick(page,true)).click()
    await page.waitForFunction(()=>window.fixture.calls.some(([name])=>name==='diaSuggest'))
    await page.getByRole('button',{name:'Stop sharing',exact:true}).click()
    await page.waitForTimeout(350)
    assert.equal(await apply(page).count(),0)
    assert.equal(await count(page,'activeTracks'),0)
  },{modelDelay:275})
  await run('Rapid duplicate share starts only one media stream', async(page)=>{
    const share = await pick(page)
    await share.evaluate((button)=>{button.click();button.click()})
    await page.waitForFunction(()=>window.fixture.captures>0)
    await page.getByText('Button marked on your screen',{exact:true}).waitFor()
    assert.equal(await count(page,'captures'),1)
    await page.getByRole('button',{name:'Stop sharing',exact:true}).click()
    assert.equal(await count(page,'activeTracks'),0)
  },{shareDelay:160})
  await run('Cancel during media acquisition closes any late track', async(page)=>{
    await (await pick(page)).click()
    await page.waitForFunction(()=>typeof window.fixture.releaseCapture==='function')
    await page.getByRole('button',{name:'Cancel',exact:true}).click()
    await page.evaluate(()=>window.fixture.releaseCapture())
    await page.waitForFunction(()=>window.fixture.calls.some(([name])=>name==='diaPauseIfOwner'))
    assert.equal(await count(page,'activeTracks'),0)
    assert.equal(await page.getByRole('button',{name:'Stop sharing',exact:true}).count(),0)
  },{holdCapture:true})
  await run('Check result refuses to reuse a frozen capture', async(page)=>{
    await (await pick(page,true)).click()
    await apply(page).click()
    await page.getByRole('alert').filter({hasText:'No fresh screen frames arrived'}).waitFor()
    assert.equal(await count(page,'next'),1)
  },{freezeAfterApply:true})
  await run('Dia shows Screen Recording setup when screen help is requested', async(page)=>{
    const screenSettings=page.getByRole('button',{name:'Open Screen Recording settings',exact:true})
    assert.equal(await screenSettings.count(),0)
    assert.equal(await page.getByRole('group',{name:'Dia options'}).count(),0)
    assert.equal(await page.getByLabel('Screen help',{exact:true}).count(),0)
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Show the button in this window')
    await prompt.press('Enter')
    await screenSettings.waitFor()
    await page.waitForFunction(()=>window.fixture.calls.filter(([name])=>name==='diaSetup').length>=2)
    assert.equal(await page.getByRole('radiogroup').count(),0)
    assert.equal(await count(page,'captures'),0)
    assert.equal(await prompt.inputValue(),'Show the button in this window')
    await page.evaluate(()=>{window.fixture.opts.screenDenied=false})
    await page.getByRole('button',{name:'Recheck',exact:true}).click()
    await page.getByRole('group',{name:'Dia setup'}).waitFor({state:'hidden'})
    await page.getByRole('radio',{name:'Synthetic project'}).waitFor()
  },{screenDenied:true})
  await run('Voice setup asks for microphone access explicitly and clears after consent', async(page)=>{
    const microphone=page.getByRole('button',{name:'Allow microphone',exact:true})
    const speak=page.getByRole('button',{name:'Speak a command',exact:true})
    await speak.click()
    await microphone.waitFor()
    await speak.waitFor()
    assert.equal(await count(page,'captures'),0)
    assert.equal((await count(page,'calls')).some(([name])=>name==='diaRequestMicrophone'),false)
    await microphone.click()
    await microphone.waitFor({state:'hidden'})
    await speak.click()
    await page.getByText('Listening…',{exact:true}).waitFor()
    assert.equal(await count(page,'captures'),0)
  },{microphone:'not-determined'})
  await run('A spoken app command remains an editable draft until sent', async(page)=>{
    await page.getByRole('button',{name:'Speak a command',exact:true}).click()
    await page.getByText('Listening…',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Finish voice command',exact:true}).click()
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await page.getByText('Voice draft ready to review and send',{exact:true}).waitFor()
    assert.equal(await prompt.inputValue(),'Open Calculator.')
    assert((await count(page,'calls')).every(([name])=>name!=='diaOpenApp'))
    await prompt.press('Enter')
    await page.getByRole('status').filter({hasText:'Opened Calculator'}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Options',exact:true}).count(),0)
    assert.equal(await page.locator('audio').count(),0)
    assert.equal(await count(page,'captures'),0)
  },{appOpen:true,spoken:'Open Calculator.'})
  await run('A spoken approval applies only the currently reviewed action and verifies it', async(page)=>{
    await page.getByRole('button',{name:'Speak a command',exact:true}).click()
    await page.getByText('Listening…',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Finish voice command',exact:true}).click()
    await page.getByText('Voice draft ready to review and send',{exact:true}).waitFor()
    await page.getByRole('textbox',{name:'Ask Dia'}).press('Enter')
    await page.getByRole('radio',{name:'Synthetic project'}).click()
    await page.getByRole('button',{name:'Share & send',exact:true}).click()
    await apply(page).waitFor()
    assert.deepEqual(await count(page,'applies'),[])
    await page.evaluate(()=>{window.fixture.opts.spoken='Approve.'})
    await page.getByRole('button',{name:'Speak a command',exact:true}).click()
    await page.getByText('Listening…',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Finish voice command',exact:true}).click()
    await page.getByText('Verified updated view',{exact:true}).waitFor()
    assert.deepEqual(await count(page,'applies'),['review-1'])
  },{review:true,spoken:'Click the button in this window.'})
  const goLive=async(page)=>{
    await page.getByRole('button',{name:'Start live voice',exact:true}).click()
    await page.getByRole('radio',{name:'Synthetic project'}).click()
    await page.getByRole('button',{name:'Go live',exact:true}).click()
    await page.getByText('Dia is listening',{exact:true}).waitFor()
  }
  const say=(page,text,id)=>page.evaluate(([text,id])=>window.fixture.peer.receive({type:'delegation.created',item:{id,target:'client',content:[{type:'input_text',text}]}}),[text,id])
  await run('A live voice request waits for approval on screen and is never applied by talking', async(page)=>{
    await goLive(page)
    await say(page,'Click the button','one')
    await apply(page).waitFor()
    await page.waitForFunction(()=>window.fixture.sent.length===1)
    assert.match(await page.evaluate(()=>window.fixture.sent[0].content[0].text),/has not happened yet/)
    await page.evaluate(()=>window.fixture.peer.receive({type:'turn.created',turn:{id:'u',role:'user',transcript:'Yes, approve it'}}))
    await say(page,'Approve the action','two')
    await page.waitForFunction(()=>window.fixture.sent.length===2)
    assert.match(await page.evaluate(()=>window.fixture.sent[1].content[0].text),/press Apply this action/)
    assert.deepEqual(await count(page,'applies'),[])
    await apply(page).click()
    await page.getByText('Verified updated view',{exact:true}).waitFor()
    assert.deepEqual(await count(page,'applies'),['review-1'])
    await page.getByText('Dia is listening',{exact:true}).waitFor()
  },{review:true})
  await run('Live voice mutes, ends on request and lets go of the microphone', async(page)=>{
    await goLive(page)
    await page.getByRole('button',{name:'Mute mic',exact:true}).click()
    assert.equal(await page.evaluate(()=>window.fixture.mic.enabled),false)
    await page.getByRole('button',{name:'Unmute',exact:true}).click()
    await page.getByRole('button',{name:'End live voice',exact:true}).click()
    await page.getByRole('button',{name:'Start live voice',exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>window.fixture.mic.readyState),'ended')
    assert((await count(page,'calls')).some(([name])=>name==='diaLiveEnd'))
    await page.getByRole('button',{name:'Start live voice',exact:true}).click()
    await page.getByText('Dia is listening',{exact:true}).waitFor()
    await page.evaluate(()=>window.fixture.peer.receive({type:'turn.done',turn:{id:'s',role:'user',transcript:'Stop sharing.'}}))
    await page.waitForFunction(()=>window.fixture.activeTracks===0 && window.fixture.mic.readyState==='ended')
  })
  await run('A signed-out provider is surfaced before screen help tries to capture', async(page)=>{
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Show the button in this window')
    await prompt.press('Enter')
    await page.getByText('Sign in to Codex for screen control.',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Open account settings',exact:true}).click()
    assert((await count(page,'calls')).some(([name])=>name==='diaOpenProviderSettings'))
    await page.getByRole('radio',{name:'Synthetic project'}).click()
    assert.equal(await page.getByRole('button',{name:'Share & send',exact:true}).isDisabled(),true)
    assert((await count(page,'calls')).every(([name])=>name!=='diaShare'))
  },{codex:'signed-out'})
  await run('Selected project still opens when only its source kind is available', async(page)=>{
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Show the button in this window')
    await prompt.press('Enter')
    await page.getByRole('radio',{name:'Synthetic project'}).waitFor()
    await page.getByRole('radio',{name:'Synthetic project'}).click()
    await page.getByRole('button',{name:'Share & send',exact:true}).click()
    await page.getByText('Button marked on your screen',{exact:true}).waitFor()
  })
} finally {
  await browser?.close()
  await new Promise((ok)=>server.close(ok))
}
if(failures) process.exitCode=1
