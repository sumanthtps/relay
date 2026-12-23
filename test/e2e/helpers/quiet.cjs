// electron -r quiet.cjs: windows are real but invisible, and never take focus from whoever is working on this Mac.
const { app, BrowserWindow } = require('electron')
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
BrowserWindow.prototype.show = function () { this.setOpacity(0); this.setIgnoreMouseEvents(true); this.showInactive() }
BrowserWindow.prototype.focus = function () {}
app.focus = () => {}
