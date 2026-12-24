/// <reference lib="dom" />
import { _electron as electron } from 'playwright'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'

// Every browser control, on a page that only accepts real mouse and key events.
const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-control-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-control-'))
const papers = join(data, 'papers')
mkdirSync(papers)
writeFileSync(join(papers, 'bill.txt'), 'December')
const page = `<!doctype html><title>Desk</title><style>body{font:16px system-ui;margin:0;padding:20px;height:3000px}#c{position:absolute;left:20px;top:300px;background:#def}#d{position:absolute;left:20px;top:460px;width:60px;height:40px;background:#fc9}#t{position:absolute;left:220px;top:450px;width:120px;height:70px;border:2px dashed #999}</style>
<h1>Desk</h1><a href="/two">Two</a> <button id="h">Menu</button> <span id="m" hidden>Opened by pointing</span><br><label>Note <textarea id="n"></textarea></label><br><label>Bill <input type="file" id="f"></label><p id="o"></p>
<canvas id="c" width="200" height="120"></canvas><div id="d">card</div><div id="t">drop here</div>
<script>const o=(t)=>document.getElementById('o').append(t+'. ');h.onmouseenter=()=>m.hidden=false;c.onclick=(e)=>e.isTrusted&&o('drawing '+Math.round(e.offsetX)+','+Math.round(e.offsetY));f.onchange=()=>o('got '+f.files[0].name);n.onkeydown=(e)=>e.isTrusted&&e.key==='ArrowUp'&&o('up key');
let g=0;d.onmousedown=(e)=>{g=e.isTrusted};onmousemove=(e)=>{if(g)d.style.left=e.clientX-30+'px'};onmouseup=()=>{if(g)o('card at '+(parseInt(d.style.left)>200?'the box':'start'));g=0};setTimeout(()=>o('late words'),1500)</script>`
const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(req.url === '/two' ? '<title>Two</title><h1>Second page</h1>' : page) })
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: 'dark', defaultModel: 'sonnet' })
const s = db.createSession({ title: 'Desk', projectId: null, engine: 'claude', model: 'sonnet', mode: 'off', effort: 'medium', permMode: 'full' } as never)
db.kvSet(`cwd:session:${s.id}`, papers)
db.close()
const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env: { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data } })
const win = await app.firstWindow()
win.setDefaultTimeout(12000)
await win.setViewportSize({ width: 1440, height: 880 })
const check = (ok: boolean, m: string) => { if (ok) console.log('ok', m); else { console.error('FAIL', m); process.exitCode = 1 } }
const W = (o: object) => `WEB[control ${JSON.stringify(o)}]`
const ask = async (t: string) => {
  const n = await win.locator('.assistant-reply').count()
  await win.locator('#composer').fill(`SHOW_PAGE ${t}`)
  await win.locator('#composer').press('Enter')
  await win.waitForFunction((n) => document.querySelectorAll('.assistant-reply').length > n && !document.querySelector('[aria-label="Stop"]'), n, { timeout: 25000 })
  await win.waitForTimeout(200)
  return win.locator('.assistant-reply').last().innerText()
}
try {
  await win.getByText('Max + Plus').first().waitFor()
  await win.getByRole('button', { name: /^Desk/ }).first().click()
  let t = await ask(`WEB[open_page ${JSON.stringify({ url: base })}] ${W({ do: 'wait', text: 'late words', times: 8 })}`)
  check(t.includes('late words'), 'waits for words to appear')
  t = await ask(`WEB[read_page {}] ${W({ do: 'hover', ref: '@Menu' })}`)
  check(t.includes('Opened by pointing'), 'opens a menu by pointing')
  t = await ask(`WEB[look {}] ${W({ do: 'click_at', x: 120, y: 360 })}`)
  check(/drawing (99|100|101),(59|60|61)/.test(t), 'presses the right place in a drawing')
  t = await ask(W({ do: 'drag', x: 50, y: 480, to_x: 280, to_y: 485 }))
  check(t.includes('card at the box'), 'drags a card')
  t = await ask(`WEB[read_page {}] WEB[press ${JSON.stringify({ ref: '@Note' })}] ${W({ do: 'type', text: 'Hello there' })} ${W({ do: 'keys', key: 'ArrowUp' })}`)
  check(t.includes('Hello there') && t.includes('up key'), 'types at the cursor and presses keys')
  t = await ask(`WEB[read_page {}] ${W({ do: 'upload', ref: '@Bill', files: ['bill.txt'] })}`)
  check(t.includes('got bill.txt'), 'gives a file to the page')
  t = await ask(W({ do: 'upload', ref: '@Bill', files: ['../relay.db'] }))
  check(t.includes('Only files from this chat'), 'but only from the chat’s folder')
  t = await ask(W({ do: 'script', text: 'return document.title.length' }))
  check(t.includes('It returned'), 'runs a script')
  t = await ask(W({ do: 'scroll', way: 'bottom' }))
  check(t.includes('100% down'), 'scrolls')
  t = await ask(`${W({ do: 'scroll', way: 'top' })} WEB[press ${JSON.stringify({ ref: '@Two' })}] ${W({ do: 'back' })} ${W({ do: 'forward' })}`)
  check(t.includes('Second page'), 'goes back and forward')
  t = await ask(`WEB[open_page ${JSON.stringify({ url: base + '/other' })}] ${W({ do: 'tabs' })}`)
  check(/Tab 1.*Tab 2/s.test(t), 'lists the tabs')
  t = await ask(W({ do: 'switch', tab: 1 }))
  check(t.includes('Second page'), 'switches tab')
  await win.getByRole('button', { name: 'Close browser' }).waitFor()
  await win.screenshot({ path: join(shots, 'control.png') })

  // Outside Full it asks first.
  await win.evaluate(async (id) => (window as any).relay.call('updateSession', id, { permMode: 'manual' }), s.id)
  await win.locator('#composer').fill(W({ do: 'script', text: 'return 2 + 2' }))
  await win.locator('#composer').press('Enter')
  await win.locator('.asks').getByText('Run this script on').waitFor()
  check(await win.locator('.asks').getByText('return 2 + 2').count() === 1, 'shows a script before it runs')
  await win.screenshot({ path: join(shots, 'script.png') })
  await win.locator('.asks').getByRole('button', { name: 'No' }).click()
} catch (e) { check(false, (e as Error).message); await win.screenshot({ path: join(shots, '99-failed.png') }) }
await app.close()
server.close()
