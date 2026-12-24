import { app, desktopCapturer, systemPreferences } from 'electron'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openHand } from '../core/dia/hand'

export const WINDOW_KEY = 'Control+Alt+W'
const helper = () => (app.isPackaged ? join(process.resourcesPath, 'dia-hand') : join(import.meta.dirname, '../native/dia-hand'))
export type FrontWindow = { path: string; app: string } | { error: string; screen?: boolean }

// A picture of the window in front, or the one right behind Thunder. It goes into a message, and nowhere else until that is sent.
export async function frontWindow(): Promise<FrontWindow> {
  const dir = join(app.getPath('userData'), 'pastes')
  mkdirSync(dir, { recursive: true })
  const file = (name: string) => join(dir, `${name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) || 'Window'} window ${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${Math.random().toString(36).slice(2, 6)}.png`)
  if (!app.isPackaged && process.env.RELAY_FRONT_WINDOW) {
    const path = file('Notes')
    copyFileSync(process.env.RELAY_FRONT_WINDOW, path)
    return { path, app: 'Notes' }
  }
  const hand = openHand(helper())
  try {
    const w = await hand.front()
    if (!w.window) return { error: 'No other window is open.' }
    const scale = Math.min(2, 2000 / Math.max(w.w, w.h))
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(w.w * scale), height: Math.round(w.h * scale) } }).catch(() => [])
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') return { error: 'Allow Screen Recording for Thunder, then try again.', screen: true }
    const shot = sources.find((s) => s.id.startsWith(`window:${w.window}:`))?.thumbnail
    if (!shot || shot.isEmpty()) return { error: `${w.app} does not let its window be seen.` }
    const path = file(w.app)
    writeFileSync(path, shot.toPNG())
    return { path, app: w.app }
  } catch (e) {
    return { error: (e as Error).message }
  } finally { hand.close() }
}
