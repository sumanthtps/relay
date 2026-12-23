// electron -r quiet.cjs: windows are real but invisible, and never take focus from whoever is working on this Mac.
const { app, BrowserWindow, Notification, dialog } = require('electron')
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
BrowserWindow.prototype.show = function () { this.setOpacity(0); this.setIgnoreMouseEvents(true); this.showInactive() }
BrowserWindow.prototype.focus = function () {}
app.focus = () => {}
// macOS draws these outside the window, so they would show. Playwright answers confirm() itself; the rest are cancelled unless a test replaces them.
app.on('web-contents-created', (_e, contents) => { contents.removeAllListeners('-run-dialog'); contents.on('-run-dialog', () => {}) })
Notification.prototype.show = function () {}
dialog.showMessageBox = async (...args) => ({ response: args.at(-1).cancelId ?? 0, checkboxChecked: false })
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })
dialog.showErrorBox = (title, content) => console.error(title, content)
