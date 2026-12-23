import { useState } from 'react'
import type { Api } from '../../preload/api'
import { api, safe, set } from './store'

export type DiaSetupState = Awaited<ReturnType<Api['diaSetup']>>

export function DiaSetup({ setup, failed, model, review, floating, showScreen, showMic, recheck }: {
  setup: DiaSetupState | undefined
  failed: boolean
  model: 'codex' | 'claude'
  review: boolean
  floating: boolean
  showScreen: boolean
  showMic: boolean
  recheck: () => Promise<DiaSetupState | undefined>
}) {
  const [requestingMic, setRequestingMic] = useState(false)
  if (!showScreen && !showMic) return null
  if (failed) return (
    <div className="dl-setup" role="alert">
      <div className="dl-setup-row">
        <span>Couldn’t check Dia’s setup.</span>
        <button onClick={() => void recheck()}>Retry</button>
      </div>
    </div>
  )
  if (!setup) return null

  const screen = showScreen && setup.screen !== 'granted'
  const mic = showMic && setup.microphone !== 'granted'
  const accessibility = showScreen && review && !setup.accessibility
  const provider = showScreen ? setup[model] : 'ready'
  const providerName = model === 'codex' ? 'Codex' : 'Claude Code'
  if (!screen && !mic && !accessibility && provider === 'ready') return null

  async function allowMic() {
    setRequestingMic(true)
    try {
      await safe(api.call('diaRequestMicrophone'))
      await recheck()
    } finally {
      setRequestingMic(false)
    }
  }

  return (
    <div className="dl-setup" role="group" aria-label="Dia setup">
      <div className="dl-setup-head">
        <strong>Set up Dia</strong>
        <button onClick={() => void recheck()}>Recheck</button>
      </div>
      {screen && <div className="dl-setup-row">
        <span>Allow Screen Recording so Dia can see your screen. Reopen Thunder if macOS asks.</span>
        <button onClick={() => void safe(api.call('diaOpenScreenSettings'))}>Open Screen Recording settings</button>
      </div>}
      {mic && <div className="dl-setup-row">
        <span>Allow microphone access to speak commands.</span>
        {setup.microphone === 'not-determined'
          ? <button disabled={requestingMic} onClick={() => void allowMic()}>Allow microphone</button>
          : <button onClick={() => void safe(api.call('diaOpenMicrophoneSettings'))}>Open Microphone settings</button>}
      </div>}
      {accessibility && <div className="dl-setup-row">
        <span>Allow Accessibility to apply reviewed clicks and typing.</span>
        <button onClick={() => void safe(api.call('diaOpenAccessibilitySettings'))}>Open Accessibility settings</button>
      </div>}
      {provider !== 'ready' && <div className="dl-setup-row">
        <span>{provider === 'missing' ? 'Install' : 'Sign in to'} {providerName} for screen control.</span>
        <button onClick={() => floating
          ? void safe(api.call('diaOpenProviderSettings'))
          : set({ settingsOpen: true, settingsTab: 'accounts' })}>Open account settings</button>
      </div>}
    </div>
  )
}
