import { contextBridge, ipcRenderer, webUtils } from 'electron'

const call = async (name: string, ...args: unknown[]) => {
  const r = await ipcRenderer.invoke(`relay:${name}`, ...args)
  if (!r.ok) throw new Error(r.error)
  return r.value
}

contextBridge.exposeInMainWorld('relay', {
  call,
  on: (fn: (msg: { type: string; data: unknown }) => void) => {
    const listener = (_e: unknown, msg: { type: string; data: unknown }) => fn(msg)
    ipcRenderer.on('relay:event', listener)
    return () => ipcRenderer.removeListener('relay:event', listener)
  },
  drag: (paths: string[]) => ipcRenderer.send('relay:drag', paths),
  platform: process.platform,
  pathForFile: (f: File) => webUtils.getPathForFile(f)
})
