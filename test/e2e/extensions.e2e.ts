/// <reference lib="dom" />
// Chrome extensions in the browser beside a chat, with a stand-in store and made-up extensions. `SHOTS=dir THEME=light` changes where the pictures go and the look.
import { _electron as electron } from 'playwright'
import { homeMode } from './helpers/home'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RelayDb } from '../../src/core/db'
import { crx, signer, type Files } from '../helpers-crx'

const shots = process.env.SHOTS ?? join(tmpdir(), 'relay-ext-shots')
mkdirSync(shots, { recursive: true })
const data = mkdtempSync(join(tmpdir(), 'relay-ext-'))
const db = new RelayDb(join(data, 'relay.db'))
db.saveSettings({ claudePathOverride: resolve('test/fakes/fake-claude.mjs'), codexPathOverride: resolve('test/fakes/fake-codex.mjs'), onboarded: true, theme: (process.env.THEME ?? 'dark') as 'dark', defaultModel: 'sonnet' })
db.close()

const icon = readFileSync('build/icon.png')
const page = (js: string) => `<!doctype html><title>Marker</title><body style="font:14px system-ui;width:260px;padding:14px"><b id="t">…</b><p id="c"></p><p id="f"></p><a href="https://help.test/" target="_blank">Help</a><script src="${js}"></script>`
const marker = (version: string, more: object = {}): Files => ({
  'manifest.json': JSON.stringify({
    manifest_version: 3, name: '__MSG_name__', default_locale: 'en', version, icons: { 128: 'icon.png' }, permissions: ['storage', 'contextMenus', 'declarativeNetRequest', 'sidePanel'], host_permissions: ['http://127.0.0.1/*'],
    action: { default_popup: 'popup.html' }, options_ui: { page: 'options.html' }, background: { service_worker: 'back.js' }, content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['mark.js'] }],
    declarative_net_request: { rule_resources: [{ id: 'ads', enabled: true, path: 'ads.json' }] }, ...more
  }),
  '_locales/en/messages.json': '{"name":{"message":"Marker"}}', 'icon.png': icon,
  'ads.json': JSON.stringify([{ id: 1, action: { type: 'block' }, condition: { urlFilter: '/ad.js' } }]),
  'mark.js': `document.documentElement.dataset.marked = '${version}'`,
  // sidePanel does not exist here, and must not stop the rest. browser is Chrome's other name for chrome.
  'back.js': `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).then(() => {}); browser.contextMenus.create({ id: 'm', title: 'Mark “%s” <b>', contexts: ['selection', 'page'] }); chrome.contextMenus.onClicked.addListener((i, t) => chrome.tabs.update(t.id, { url: t.url.split('#')[0] + '#from-menu' })); chrome.action.setBadgeText({ text: '7' })`,
  'popup.html': page('popup.js'), 'options.html': '<title>Marker options</title><h1>Options of Marker</h1>',
  'popup.js': `chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => { document.getElementById('t').textContent = t.title + ' ' + t.url }); chrome.cookies ? chrome.cookies.getAll({}).then((c) => { document.getElementById('c').textContent = 'cookies ' + JSON.stringify(c ?? null) }) : 0; chrome.tabs.update({ url: 'file:///etc/hosts' }).then((r) => { document.getElementById('f').textContent = 'file ' + JSON.stringify(r ?? null) })`
})
const nosy: Files = { 'manifest.json': JSON.stringify({ manifest_version: 3, name: 'Nosy', version: '1', permissions: ['storage', 'cookies'], action: { default_popup: 'popup.html' } }), 'popup.html': page('popup.js'), 'popup.js': marker('1')['popup.js']! }
const vpn: Files = { 'manifest.json': JSON.stringify({ manifest_version: 3, name: 'Free VPN', version: '1', permissions: ['proxy'], host_permissions: ['<all_urls>'] }) }
const [m, n, v] = [signer(), signer(), signer()]
const store: Record<string, { files: Files; version: string } | undefined> = { [m.id]: { files: marker('1.0'), version: '1.0' }, [n.id]: { files: nosy, version: '1' }, [v.id]: { files: vpn, version: '1' } }

let ads = 0
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x')
  if (url.pathname === '/store') {
    const id = /id=(\w+)/.exec(url.searchParams.get('x') ?? '')![1]!
    const has = store[id]
    if (url.searchParams.get('response') === 'updatecheck') return void res.end(has ? `<gupdate><app appid="${id}" status="ok"><updatecheck version="${has.version}" status="ok"/></app></gupdate>` : `<gupdate><app appid="${id}" status="error-unknownApplication"/></gupdate>`)
    return void (has ? res.end(crx(has.files, [m, n, v].find((s) => s.id === id)!)) : res.writeHead(404).end())
  }
  if (url.pathname === '/ad.js') { ads++; return void res.writeHead(200, { 'content-type': 'text/javascript' }).end('window.ad = 1') }
  res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'session=secret; Max-Age=9999' }).end('<title>Northgrid</title><style>body{font:16px system-ui;padding:28px}html[data-marked] h1{background:#fd6}</style><h1>Plans</h1><p>Flat, 7.60 a unit</p><script src="/ad.js"></script>')
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`

const env = { ...process.env, RELAY_DATA_DIR: data, RELAY_USER_DATA: join(data, 'ud'), HOME: data, RELAY_EXTENSION_STORE: `${base}/store` }
const start = async () => {
  const app = await electron.launch({ args: ['-r', './test/e2e/helpers/quiet.cjs', '.'], env })
  // The real store page is not needed, only its address.
  await app.evaluate(({ session }) => { session.fromPartition('persist:thunder-web').protocol.handle('https', (r) => new Response(`<title>${new URL(r.url).host}</title><h1>${r.url}</h1>`, { headers: { 'content-type': 'text/html' } })) })
  const win = await app.firstWindow()
  win.setDefaultTimeout(9000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.setViewportSize({ width: 1440, height: 880 })
  await win.getByText('Max + Plus').first().waitFor()
  await win.getByRole('button', { name: /^New/ }).first().click()
  await homeMode(win, 'off')
  await win.locator('#composer').fill('hello')
  await win.locator('#composer').press('Enter')
  await win.getByRole('button', { name: 'Open browser' }).click()
  return { app, win }
}
const errors: string[] = []
// Only the made-up extension's background sets this.
const badge = async () => !!await until(async () => await win.locator('.ext-button b').count() > 0 && await win.locator('.ext-button b').first().innerText() === '7')
let { app, win } = await start()
const check = (ok: boolean, what: string, saw?: unknown) => { if (ok) console.log('ok', what); else { console.error('FAIL', what, saw ?? ''); process.exitCode = 1 } }
const until = async (go: () => Promise<unknown>, ms = 7000) => { const end = Date.now() + ms; let v = await go(); while (!v && Date.now() < end) { await new Promise((r) => setTimeout(r, 100)); v = await go() } return v }
const pages = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()))
const inPage = (js: string, at = base) => app.evaluate(({ webContents }, { js, at }) => webContents.getAllWebContents().filter((w) => w.getURL().startsWith(at)).at(-1)?.executeJavaScript(js), { js, at })
const shot = async (name: string) => {
  const image = await app.evaluate(async ({ BrowserWindow }) => { const view = BrowserWindow.getAllWindows()[0]!.contentView.children.find((c: any) => c.getVisible?.() && /^(http|chrome-ext)/.test(c.webContents?.getURL() ?? '')) as any; return view ? (await view.webContents.capturePage()).toDataURL() : '' })
  await win.evaluate((src) => { const f = document.querySelector('.web-frame'); if (f && src) { const i = new Image(); i.id = 'proof'; i.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; i.src = src; f.append(i); return i.decode() } }, image)
  await win.screenshot({ path: join(shots, `${name}.png`) })
  await win.evaluate(() => document.getElementById('proof')?.remove())
}
const address = async (url: string) => { const box = win.getByLabel('Web address'); await box.fill(url); await box.press('Enter') }
const puzzle = () => win.getByRole('button', { name: 'Extensions', exact: true })
const popup = (id: string) => until(async () => (await pages()).some((u) => u.startsWith(`chrome-extension://${id}/popup`)))
let card = win.locator('.ext-offer')
try {
  await address(base)
  check(!!await until(() => inPage('document.title === "Northgrid"')), 'a page opens')
  check(await inPage('window.ad === 1'), 'and nothing is blocked yet')

  await address(`https://chromewebstore.google.com/detail/marker/${m.id}`)
  await win.locator('.ext-store').getByRole('button', { name: 'Add' }).click()
  await card.waitFor()
  const said = await card.innerText()
  check(/Marker/.test(said) && /Reads and changes 127\.0\.0\.1/.test(said) && /Blocks or changes/.test(said) && /Won’t work here: side panel/.test(said), 'what it may do is read out first', said)
  check(!(await pages()).some((u) => u.startsWith('chrome-extension:')), 'and nothing in it has run')
  await shot('1-offer')
  await card.getByRole('button', { name: 'Cancel' }).click()
  await card.waitFor({ state: 'detached' })
  await win.locator('.ext-store').getByRole('button', { name: 'Add' }).click()
  await card.getByRole('button', { name: 'Add' }).click()
  await win.getByText('In Thunder').waitFor()
  check(true, 'it is added')

  await address(base)
  check(!!await until(() => inPage('document.documentElement.dataset.marked === "1.0"')), 'it works on a page')
  ads = 0
  await inPage('location.reload()')
  await new Promise((r) => setTimeout(r, 1200))
  check(ads === 0, 'rules that come switched on block', ads)
  await puzzle().click()
  await win.locator('.ext-row b').filter({ hasText: '7' }).waitFor()
  check(true, 'its badge shows')
  await shot('2-list')
  await win.getByTitle('Open Marker').click()
  check(!!await popup(m.id), 'its button opens its panel')
  check(!!await until(() => app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows().find((w) => w.getParentWindow())?.getBounds(); return !!p && p.width > 200 && p.height > 60 })), 'at the size of what is in it')
  const text = String(await until(() => inPage('/file /.test(document.body.innerText) && document.body.innerText', `chrome-extension://${m.id}/popup`)))
  check(/Northgrid http:\/\/127/.test(text), 'the panel knows the page it may see', text)
  check(/file null/.test(text) && !(await pages()).some((u) => u.startsWith('file:///etc')), 'it cannot open a file on this Mac', text)
  await inPage('document.querySelector("a").click()', `chrome-extension://${m.id}/popup`)
  check(!!await until(async () => (await pages()).includes('https://help.test/')), 'a link in the panel opens a tab')
  await win.getByLabel('Close help.test').click()

  await app.evaluate(({ webContents }, base) => { const w = webContents.getAllWebContents().find((x) => x.getURL().startsWith(base))!; w.emit('context-menu', {}, { x: 60, y: 60, linkURL: '', selectionText: 'Flat', isEditable: false, editFlags: {}, pageURL: w.getURL(), mediaType: 'none' }); return true }, base)
  const line = (does: string) => app.evaluate(({ webContents }, does) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('data:text/html'))?.executeJavaScript(`[...document.querySelectorAll('button')].some((b) => b.textContent === 'Mark “Flat” <b>' && (${does}, true))`), does)
  check(!!await until(() => line('1')), 'its line is in the page’s menu, as plain words')
  // The menu listens a moment after it is drawn.
  check(!!await until(async () => { await line('b.click()').catch(() => {}); return inPage('location.hash === "#from-menu"') }), 'and does its work')

  await puzzle().click()
  await win.getByRole('button', { name: 'Options of Marker' }).click()
  check(!!await until(() => inPage('document.title === "Marker options"', `chrome-extension://${m.id}/options`)), 'its options open as a tab')
  check(!!await until(async () => await win.getByLabel('Web address').inputValue() === 'Marker'), 'named after it')
  await shot('3-options')
  await win.getByLabel('Close Marker').click()

  // One with no right to the page it is pressed on.
  await address(`https://chromewebstore.google.com/detail/nosy/${n.id}`)
  await win.locator('.ext-store').getByRole('button', { name: 'Add' }).click()
  await card.getByRole('button', { name: 'Add' }).click()
  await win.getByText('In Thunder').waitFor()
  await address(base)
  await until(() => inPage('document.title === "Northgrid"'))
  await puzzle().click()
  await win.getByTitle('Open Nosy').click()
  await popup(n.id)
  const saw = String(await until(() => inPage('/cookies /.test(document.body.innerText) && document.body.innerText', `chrome-extension://${n.id}/popup`)))
  check(!/Northgrid|127\.0|secret/.test(saw) && /cookies \[\]/.test(saw), 'one without access sees no address and no cookies', saw)

  await address(`https://chromewebstore.google.com/detail/vpn/${v.id}`)
  await win.locator('.ext-store').getByRole('button', { name: 'Add' }).click()
  await card.getByText('would not protect you').waitFor()
  check(await card.getByRole('button', { name: 'Add' }).count() === 0, 'a VPN is refused, with the reason')
  await shot('4-vpn')
  await card.getByRole('button', { name: 'Close' }).click()

  await address(base)
  await puzzle().click()
  await win.locator('.ext-row', { hasText: 'Marker' }).locator('.sw').click()
  await win.locator('.ext-row.off').waitFor()
  check(!await win.locator('.ext-row.off b').count(), 'turned off, its badge goes')
  await inPage('location.reload()')
  check(!!await until(() => inPage('document.readyState === "complete" && !document.documentElement.dataset.marked && window.ad === 1')), 'off means off')
  await win.locator('.ext-row', { hasText: 'Marker' }).locator('.sw').click()
  await win.locator('.ext-row', { hasText: 'Marker' }).and(win.locator(':not(.off)')).waitFor()
  check(await badge(), 'on again, its background runs again')

  // It is there after a restart, and a new version waits when it asks for more.
  await app.close()
  delete store[n.id]
  store[m.id] = { files: marker('2.0', { permissions: ['storage', 'nativeMessaging'] }), version: '2.0' }
  ;({ app, win } = await start())
  card = win.locator('.ext-offer')
  await address(base)
  check(!!await until(() => inPage('document.documentElement.dataset.marked === "1.0"')), 'it is still there after a restart')
  await puzzle().click()
  await win.getByText('Wants more access').waitFor()
  await win.getByText('Taken out of the Chrome Web Store').waitFor()
  check(await inPage('document.documentElement.dataset.marked === "1.0"') as boolean, 'a version that asks for more waits, and the old one goes on')
  check(await win.locator('.ext-row.off', { hasText: 'Nosy' }).count() === 1, 'one taken out of the store is turned off')
  await shot('5-waiting')
  await win.getByRole('button', { name: 'Look' }).click()
  await card.getByText('Talks to apps on this Mac').waitFor()
  await card.getByRole('button', { name: 'Allow' }).click()
  await win.getByText('This extension doesn’t work here.').waitFor()
  await card.getByRole('button', { name: 'Cancel' }).click()
  await inPage('delete document.documentElement.dataset.marked')
  await inPage('location.reload()')
  check(!!await until(() => inPage('document.documentElement.dataset.marked === "1.0"')), 'a new version that does not load leaves the old one going')
  check(await badge(), 'with its background')
  await app.close()
  store[m.id] = { files: marker('2.1', { permissions: ['storage', 'contextMenus', 'declarativeNetRequest', 'sidePanel', 'nativeMessaging'] }), version: '2.1' }
  ;({ app, win } = await start())
  card = win.locator('.ext-offer')
  await address(base)
  await puzzle().click()
  await win.getByText('Wants more access').waitFor()
  await until(async () => readFileSync(join(data, 'browser-extensions', 'list.json'), 'utf8').includes('"2.1"'))
  await win.getByRole('button', { name: 'Look' }).click()
  await card.getByRole('button', { name: 'Allow' }).click()
  await card.waitFor({ state: 'detached' })
  await inPage('location.reload()')
  check(!!await until(() => inPage('document.documentElement.dataset.marked === "2.1"')), 'after a yes the new version runs')
  check(await badge(), 'and its background')

  // Claude and Codex open pages without the sign-in, and those have no extensions.
  await win.locator('#composer').fill(`WEB[open_page ${JSON.stringify({ url: `${base}/guest` })}]`)
  await win.locator('#composer').press('Enter')
  check(!!await until(() => inPage('document.title === "Northgrid" && !document.documentElement.dataset.marked', `${base}/guest`), 9000), 'a page opened by a model has no extensions')
  await puzzle().click()
  await win.getByText('Off on this page').waitFor()
  await shot('6-guest')
  await puzzle().click()

  const folder = join(data, 'mine')
  mkdirSync(folder)
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'My own', version: '1', content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['a.js'] }] }))
  writeFileSync(join(folder, 'a.js'), 'document.documentElement.dataset.own = 1')
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, folder)
  await puzzle().click()
  await win.getByRole('button', { name: 'From a folder' }).click()
  await card.getByRole('button', { name: 'Add' }).click()
  await card.waitFor({ state: 'detached' })
  await address(`${base}/own`)
  check(!!await until(() => inPage('document.documentElement.dataset.own === "1"', `${base}/own`)), 'one from a folder works')

  for (const name of ['Marker', 'My own']) {
    if (!await win.locator('.ext-sheet').count()) await puzzle().click()
    await win.getByRole('button', { name: `Remove ${name}` }).click()
    await win.locator('.ext-row').getByRole('button', { name: 'Remove', exact: true }).click()
    await win.locator('.ext-row', { hasText: name }).waitFor({ state: 'detached' })
  }
  check(!existsSync(join(data, 'browser-extensions', m.id)), 'removing one deletes its files')
  check(existsSync(join(folder, 'manifest.json')), 'but never a folder of yours')
  await address(`${base}/after`)
  check(!!await until(() => inPage('document.readyState === "complete" && !document.documentElement.dataset.marked && !document.documentElement.dataset.own', `${base}/after`)), 'and it is gone from pages')
} catch (e) { check(false, (e as Error).message.split('\n').slice(0, 6).join(' ')); await win.screenshot({ path: join(shots, 'failed.png') }).catch(() => {}) }
check(!errors.length, 'no errors in the window', errors)
await app.close().catch(() => {})
server.close()
console.log(shots)
process.exit()
