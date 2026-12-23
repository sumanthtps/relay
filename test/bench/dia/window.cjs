// A test page and what really happened in it. Hidden unless --show, where it is used with the real Mac helper.
const { app, BrowserWindow } = require('electron')
const { createInterface } = require('node:readline')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const [name, place, mode] = process.argv.slice(2)
const hidden = mode !== '--show'
if (hidden) app.dock?.hide()
app.setName(name)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 1100, height: 760, frame: false, show: false, ...JSON.parse(place), webPreferences: { backgroundThrottling: false, offscreen: hidden } })
  const web = w.webContents
  const run = (code) => web.executeJavaScript(code)
  const call = (fn, ...args) => run(`JSON.parse(JSON.stringify(DIA.${fn}(${args.map((a) => JSON.stringify(a ?? null)).join(',')}) ?? {}))`)
  const key = async (text) => {
    const parts = text.toLowerCase().replace(/\s/g, '').split('+')
    const codes = { return: 'Return', enter: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', space: 'Space', delete: 'Backspace', backspace: 'Backspace', up: 'Up', down: 'Down', left: 'Left', right: 'Right', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End' }
    const last = parts.pop()
    const modifiers = parts.map((p) => ({ cmd: 'meta', command: 'meta', ctrl: 'control', control: 'control', alt: 'alt', option: 'alt', shift: 'shift' })[p]).filter(Boolean)
    if (modifiers.includes('meta') && last === 'a') return call('all')
    const keyCode = codes[last] ?? last
    web.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    if (!modifiers.includes('meta') && (last.length === 1 || ['return', 'enter', 'space'].includes(last))) web.sendInputEvent({ type: 'char', keyCode: last === 'space' ? ' ' : codes[last] ? '\r' : last, modifiers })
    web.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  const mouse = async (x, y, n = 1) => {
    x = Math.round(x); y = Math.round(y)
    web.sendInputEvent({ type: 'mouseMove', x, y })
    for (let i = 1; i <= n; i++) { web.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: i }); web.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: i }) }
    await sleep(60)
  }
  const act = async (a) => {
    let at = a.target ? await call('find', a.target) : a.x === undefined ? {} : await call('at', a.x, a.y)
    if (at.code) return at
    if (a.kind === 'name') return at
    if (a.kind === 'pick') return call('pick', a.target, a.text)
    if (a.kind === 'menu') return { code: 'menu', error: 'This app has no menu bar Dia can read.' }
    if (a.kind === 'click' && a.target && !a.real && !/field|area/.test(at.role)) return call('press', a.target)
    if (a.target && !at.on && a.kind !== 'type') return { code: 'off', error: 'That control is off screen. Scroll to it first.' }
    if (a.kind === 'click' || a.kind === 'double_click') { await mouse(at.x, at.y, a.kind === 'click' ? 1 : 2); return { how: 'mouse' } }
    if (a.kind === 'scroll') {
      const [way = 'down', n = '10'] = (a.text ?? '').split(' ')
      const by = Math.min(60, Number(n) || 10) * 40
      const x = Math.round(at.x ?? 550), y = Math.round(at.y ?? 380)
      web.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: way === 'left' ? by : way === 'right' ? -by : 0, deltaY: way === 'up' ? by : way === 'down' ? -by : 0, canScroll: true })
      await sleep(180)
      return { how: 'mouse' }
    }
    if (a.kind === 'key') { await key(a.text ?? ''); await sleep(30); return { how: 'key' } }
    if (a.kind === 'type') {
      const f = a.target ? await call('focus', a.target) : (a.x !== undefined && (await mouse(at.x, at.y)), {})
      if (f.code) return f
      await sleep(20)
      if (a.replace) await call('all')
      if (await run("!document.activeElement || document.activeElement === document.body || !('value' in document.activeElement)")) for (const c of a.text) for (const type of ['keyDown', 'char', 'keyUp']) web.sendInputEvent({ type, keyCode: c, modifiers: c !== c.toLowerCase() ? ['shift'] : [] })
      else for (const c of a.text) await web.insertText(c)
      await sleep(80)
      return { how: 'keys', ...(await call('typed')) }
    }
    return { code: 'kind', error: 'Unknown action ' + a.kind }
  }
  createInterface({ input: process.stdin }).on('line', async (line) => {
    const m = JSON.parse(line)
    let value = null
    try {
      if (m.op === 'load') {
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(m.html))
        w.setTitle(name)
        if (hidden) { await run(readFileSync(join(__dirname, 'page-hand.js'), 'utf8')); web.focus() }
        else { w.show(); app.focus({ steal: true }) }
      }
      if (m.op === 'state') value = await run('JSON.parse(JSON.stringify(window.S||{}))')
      if (m.op === 'shot') value = (await web.capturePage()).toJPEG(78).toString('base64')
      if (m.op === 'look') value = { app: name, bundle: '', pid: process.pid, title: name, ...(await call('look')) }
      if (m.op === 'act') value = await act(m.action)
    } catch (e) { value = { code: 'error', error: String(e) } }
    process.stdout.write(JSON.stringify({ id: m.id, value }) + '\n')
  }).on('close', () => app.quit())
})
