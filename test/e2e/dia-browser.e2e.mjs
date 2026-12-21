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
        const wait = (ms)=>new Promise((r)=>setTimeout(r,ms))
        const state = window.fixture = {
          opts:initial, calls:[], applies:[], captures:0, activeTracks:0, actions:0, next:0, listeners:new Set(),
          emit(type,data){for(const fn of this.listeners) fn({type,data})}
        }
        window.relay = {
          platform:'darwin',
          on: (fn)=>{state.listeners.add(fn);return ()=>state.listeners.delete(fn)},
          pathForFile:()=> '',
          async call(name,...args) {
            state.calls.push([name, ...args.map((arg)=>typeof arg==='string' && arg.length>400?'<frame>':arg)])
            if(name==='diaState')return {recording:'',wakeReady:false,settings:{tasks:[]}}
            if(name==='diaScreenAccess')return state.opts.screenDenied?'denied':'granted'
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
              state.applies.push(args[0]);state.actions++;return true
            }
            if(name==='diaOpenApp')return false
          }
        }
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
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
    if(review) await page.getByRole('button',{name:'Review actions',exact:true}).click()
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Show the button in this window')
    await prompt.press('Enter')
    await page.getByRole('radio',{name:'Synthetic project'}).click()
    return page.getByRole('button',{name:'Share & send',exact:true})
  }
  const count = (page, key)=>page.evaluate((k)=>window.fixture[k],key)
  const apply = (page)=>page.getByRole('button',{name:'Apply this action',exact:true})
  await run('Guide mode uses a JPEG and never applies an action', async(page)=>{
    await (await pick(page)).click()
    await page.getByText('Button marked on your screen',{exact:true}).waitFor()
    assert.equal(await apply(page).count(),0)
    assert.deepEqual(await count(page,'applies'),[])
    assert.equal(await count(page,'captures'),1)
    await page.getByRole('button',{name:'Stop sharing',exact:true}).click()
    await page.getByText('Not sharing',{exact:true}).waitFor()
    assert.equal(await count(page,'activeTracks'),0)
  })
  await run('Review applies the exact token only after approval and checks the result', async(page)=>{
    await (await pick(page,true)).click()
    await apply(page).waitFor()
    assert.deepEqual(await count(page,'applies'),[])
    await apply(page).click()
    await page.getByRole('button',{name:'Check result',exact:true}).click()
    await page.getByText('Verified updated view',{exact:true}).waitFor()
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
    await page.evaluate(()=>{window.fixture.opts.frozen=true})
    await page.getByRole('button',{name:'Check result',exact:true}).click()
    await page.getByRole('alert').filter({hasText:'No fresh screen frames arrived'}).waitFor()
    assert.equal(await count(page,'next'),1)
  })
  await run('Screen permission denial is explicit and never starts capture', async(page)=>{
    const prompt=page.getByRole('textbox',{name:'Ask Dia'})
    await prompt.fill('Show the button in this window')
    await prompt.press('Enter')
    await page.getByRole('button',{name:'Open Screen Recording settings',exact:true}).waitFor()
    assert.equal(await count(page,'captures'),0)
  },{screenDenied:true})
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
