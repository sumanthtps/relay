// electron -r quiet.cjs: windows are real but invisible, and never take focus from whoever is working on this Mac.
require('./no-ollama.cjs')
const { app, BrowserWindow, Notification, clipboard, dialog, globalShortcut, safeStorage, shell } = require('electron')
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
// macOS brings a window back onto the screen when it opens. One that a test moved away goes back, or the real mouse passes over it.
const away = new WeakMap(), move = BrowserWindow.prototype.setPosition
BrowserWindow.prototype.setPosition = function (x, y, ...rest) { if (x < 0) away.set(this, [x, y]); else away.delete(this); move.call(this, x, y, ...rest) }
BrowserWindow.prototype.show = function () { this.setOpacity(0); this.setIgnoreMouseEvents(true); this.showInactive(); if (away.has(this)) move.call(this, ...away.get(this)) }
BrowserWindow.prototype.focus = function () {}
app.focus = () => {}
// macOS draws these outside the window, so they would show. Playwright answers confirm() itself; the rest are cancelled unless a test replaces them.
app.on('web-contents-created', (_e, contents) => { contents.removeAllListeners('-run-dialog'); contents.on('-run-dialog', () => {}) })
Notification.prototype.show = function () {}
// The real one keeps a key in this Mac's keychain, and macOS may ask about it on screen.
const flip = (b) => Buffer.from(b.map((x) => x ^ 90))
safeStorage.encryptStringAsync = async (text) => flip(Buffer.from(text))
safeStorage.decryptStringAsync = async (locked) => ({ result: flip(locked).toString(), shouldReEncrypt: false })
// A stand-in for the menu bar icon, so tests can press it and nothing appears in this Mac's menu bar.
const trays = globalThis.testTrays = []
globalThis.TestTray = class extends require('node:events') {
  constructor(image) { super(); this.image = image; trays.push(this) }
  setImage(image) { this.image = image }
  setTitle(title) { this.title = title }
  setToolTip(tip) { this.tip = tip }
  popUpContextMenu(menu) { this.menu = menu }
  getBounds() { return { x: 900, y: 0, width: 30, height: 24 } }
  destroy() { trays.splice(trays.indexOf(this), 1) }
}
// Shortcuts that work in every app would be taken from whoever is working. Tests press these with global.shortcuts[key]().
const shortcuts = global.shortcuts = {}
globalShortcut.register = (key, run) => { shortcuts[key] = run; return true }
globalShortcut.isRegistered = (key) => key in shortcuts
globalShortcut.unregister = (key) => { delete shortcuts[key] }
// Finder and the browser would come up in front of whoever is working.
shell.openPath = async () => ''
shell.showItemInFolder = () => {}
shell.openExternal = async () => {}
dialog.showMessageBox = async (...args) => ({ response: args.at(-1).cancelId ?? 0, checkboxChecked: false })
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })
dialog.showErrorBox = (title, content) => console.error(title, content)
// Tests copy to their own text, never to this Mac's clipboard. attach.e2e.ts needs the real one, so run it only when nobody minds.
if (!process.env.RELAY_REAL_CLIPBOARD) {
  process.env.RELAY_PASTEBOARD ??= `thunder-test-${process.pid}`
  let copied = ''
  clipboard.writeText = async (text) => { copied = text }
  clipboard.readText = async () => copied
  clipboard.write = async () => {}
  clipboard.read = async () => []
  clipboard.clear = () => { copied = '' }
}
