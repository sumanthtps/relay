import type { Page } from 'playwright'

// Home hides how work is split. The setting still applies to what Home sends.
export const homeMode = (w: Page, mode: 'off' | 'auto' | 'on') => w.evaluate(async (m) => {
  const { session } = await window.relay.call('homeChat')
  await window.relay.call('updateSession', session.id, { mode: m })
}, mode)
