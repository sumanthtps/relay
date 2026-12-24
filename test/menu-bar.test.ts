import { describe, expect, it } from 'vitest'
import { barTip, barTitle, boltPixels, leftOf, lowest } from '../src/shared/menuBar'
import type { EngineStatus } from '../src/shared/types'

const now = 1_000_000
const plan = (engine: 'claude' | 'codex', used: number[], over: Partial<EngineStatus> = {}) => ({
  engine, signedIn: true, state: 'available', resetsAt: null,
  windows: used.map((usedPercent, i) => ({ label: i ? 'Weekly' : '5-hour', usedPercent, resetsAt: now + 1000, windowMins: null, exact: true })), ...over
}) as EngineStatus

describe('the menu bar icon', () => {
  it('follows the limit that is closest', () => {
    expect(leftOf(plan('claude', [20, 70]), now)).toBe(30)
    expect(lowest([plan('claude', [20]), plan('codex', [55])], now)).toBe(45)
  })
  it('knows a used-up plan, and does not trust a reading from before a reset', () => {
    expect(leftOf(plan('claude', [40], { state: 'exhausted', resetsAt: now + 5 }), now)).toBe(0)
    expect(leftOf(plan('claude', [100], { state: 'exhausted', resetsAt: now + 1000 }), now + 2000)).toBeNull()
  })
  it('leaves out plans that are signed out or have no reading', () => {
    expect(lowest([plan('claude', [90], { signedIn: false }), plan('codex', [])], now)).toBeNull()
  })
  it('puts Dia first, then questions, then the number if you want it', () => {
    const dia = { mark: '◉ Dia', text: 'Listening', stop: 'Stop' }
    expect(barTitle(dia, 2, 40, true)).toBe('◉ Dia  2 waiting  40%')
    expect(barTitle(null, 0, 40, false)).toBe('')
    expect(barTip([plan('claude', [38])], 1, null, now)).toBe('Thunder\nClaude: 62% left\n1 question waiting')
  })
  it('empties from the top', () => {
    const solid = (left: number | null) => { const p = boltPixels(16, left); let n = 0; for (let i = 3; i < p.length; i += 4) if (p[i]! > 200) n++; return n }
    expect(solid(null)).toBe(solid(100))
    expect(solid(50)).toBeLessThan(solid(100))
    expect(solid(0)).toBe(0)
    const half = boltPixels(16, 50), alpha = (y: number) => Math.max(...Array.from({ length: 16 }, (_, x) => half[(y * 16 + x) * 4 + 3]!))
    expect(alpha(3)).toBeLessThan(120)
    expect(alpha(11)).toBeGreaterThan(200)
  })
})
