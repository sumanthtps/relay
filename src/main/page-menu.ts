import { WebContentsView, type BrowserWindow } from 'electron'

export type PageMenuItem = { label: string; off?: boolean; run: () => void } | '-'
const WIDTH = 220
const EDGE = 14

// Reads how Thunder looks now, so the menu matches light and dark.
const LOOK = `(() => {
  const app = document.querySelector('.app') ?? document.body
  const i = app.appendChild(document.createElement('i'))
  const of = (name) => { i.style.color = 'var(' + name + ')'; return getComputedStyle(i).color }
  const look = { rs: of('--rs'), tx: of('--tx'), hv: of('--hv2'), ln: of('--ln'), font: getComputedStyle(app).fontFamily, zoom: Number(document.body.style.zoom) || 1 }
  i.remove()
  return look
})()`

// Thunder's own page cannot draw over a web page, so the menu is a small view on top of it. Returns how to close it.
export function pageMenu(win: BrowserWindow, items: PageMenuItem[], at: { x: number; y: number }, done: () => void): () => void {
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
  const wc = view.webContents
  let open = true
  // A right-click can come while another app is in front. The window then takes the focus for itself first, which is not a press outside the menu.
  let arriving = false
  const arrived = () => { arriving = false; if (open) wc.focus() }
  const close = () => {
    if (!open) return
    open = false
    if (!win.isDestroyed()) { win.removeListener('focus', arrived); win.contentView.removeChildView(view) }
    wc.close()
    done()
  }
  void (async () => {
    const look = await win.webContents.executeJavaScript(LOOK) as { rs: string; tx: string; hv: string; ln: string; font: string; zoom: number }
    const height = items.reduce((h, i) => h + (i === '-' ? 9 : 28), 8)
    const [w, h] = [Math.round((WIDTH + EDGE * 2) * look.zoom), Math.round((height + EDGE * 2) * look.zoom)]
    const inside = win.contentView.getBounds()
    const edge = EDGE * look.zoom
    view.setBackgroundColor('#00000000')
    view.setBounds({ x: Math.round(Math.max(0, Math.min(at.x - edge, inside.width - w))), y: Math.round(Math.max(0, Math.min(at.y - edge, inside.height - h))), width: w, height: h })
    const css = `html{zoom:${look.zoom}}body{margin:0;padding:${EDGE}px;background:transparent;font:13px/1.2 ${look.font.replace(/[<>{};]/g, '')};overflow:hidden;user-select:none}
      div{width:${WIDTH - 8}px;padding:4px;border-radius:10px;background:${look.rs};box-shadow:0 5px 12px rgba(0,0,0,.26),0 0 0 1px ${look.ln}}
      button{display:block;width:100%;height:28px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 8px;border:0;border-radius:6px;background:none;color:${look.tx};font:inherit;text-align:left;outline:0}
      button:focus{background:${look.hv}}button:disabled{opacity:.4}hr{height:1px;margin:4px 2px;border:0;background:${look.ln}}`
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style><div role="menu" aria-label="Page">${items.map((i, n) => i === '-' ? '<hr>' : `<button role="menuitem" data-n="${n}"${i.off ? ' disabled' : ''}>${i.label.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</button>`).join('')}</div>`
    await wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    if (!open) return
    arriving = !win.isFocused()
    if (arriving) win.once('focus', arrived)
    wc.on('blur', () => { if (!arriving) close() })
    win.contentView.addChildView(view)
    wc.focus()
    const n = await wc.executeJavaScript(`new Promise((done) => {
      const all = [...document.querySelectorAll('button:enabled')]
      all[0]?.focus()
      addEventListener('keydown', (e) => {
        const i = all.indexOf(document.activeElement), to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]
        if (to !== undefined) { e.preventDefault(); all[to].focus() } else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); done(-1) }
      })
      addEventListener('mousemove', (e) => e.target.closest('button:enabled')?.focus())
      addEventListener('contextmenu', (e) => e.preventDefault())
      addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) done(+b.dataset.n); else if (!e.target.closest('div')) done(-1) })
    })`) as number
    const item = items[n]
    close()
    if (item && item !== '-') item.run()
  })().catch(close)
  return close
}
