import { powerMonitor, powerSaveBlocker } from 'electron'
import type { Relay } from '../core/relay'
import { shouldStayAwake } from '../shared/awake'

// Stops the Mac from falling asleep by itself while something runs. The screen can still turn off.
export function keepAwake(relay: Relay): () => void {
  let id: number | null = null
  const stop = () => { if (id !== null) powerSaveBlocker.stop(id); id = null }
  const check = () => {
    const want = shouldStayAwake(relay.getSettings().keepAwake, relay.working(), powerMonitor.onBatteryPower)
    if (want && id === null) id = powerSaveBlocker.start('prevent-app-suspension')
    else if (!want) stop()
  }
  for (const event of ['session', 'plan', 'approval', 'approval-resolved', 'settings', 'dia']) relay.on(event, check)
  powerMonitor.on('on-ac', check)
  powerMonitor.on('on-battery', check)
  const timer = setInterval(check, 15_000)
  return () => { clearInterval(timer); stop() }
}
