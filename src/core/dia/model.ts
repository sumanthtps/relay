import { findModel, supportedEffort } from '../catalog'
import type { DiaSettings } from '../../shared/dia'
import { clock } from '../../shared/dia-day'
import type { Effort, EngineId, EngineStatus, ModelInfo } from '../../shared/types'

export const DIA_LIGHT: Record<EngineId, string> = { codex: 'gpt-6-luna', claude: 'haiku' }
export interface DiaPick {
  engine: EngineId; model: string; label: string; effort: Effort
  // Set when she had to move to the other plan, so she can say so.
  moved?: { why: string; key: string }
}

const PLAN: Record<EngineId, string> = { codex: 'ChatGPT', claude: 'Claude' }

// One choice for Dia and the assistant. She never spends credits: a used-up plan means the other one, or a wait.
export function pickDia(s: Pick<DiaSettings, 'model' | 'out'>, catalog: ModelInfo[], status: (e: EngineId) => EngineStatus): DiaPick {
  const wanted = findModel(catalog, s.model) ?? findModel(catalog, DIA_LIGHT.codex) ?? catalog[0]
  const pick = (m: ModelInfo): DiaPick => ({ engine: m.engine, model: m.id, label: m.label, effort: supportedEffort(m, 'low') })
  const ready = (e: EngineId) => { const st = status(e); return st.signedIn && st.state !== 'exhausted' }
  if (ready(wanted.engine)) return pick(wanted)
  const st = status(wanted.engine), out = st.signedIn && st.state === 'exhausted'
  const until = out && st.resetsAt ? ` until ${clock(st.resetsAt)}` : ''
  const why = out ? `Your ${PLAN[wanted.engine]} plan is used up${until}.` : `${wanted.label} needs your ${PLAN[wanted.engine]} plan, which is signed out.`
  const other: EngineId = wanted.engine === 'codex' ? 'claude' : 'codex'
  const light = findModel(catalog, DIA_LIGHT[other]) ?? catalog.find((m) => m.engine === other && m.tier === 'light')
  if ((out && s.out === 'wait') || !light || !ready(other)) {
    if (out) throw Error(why)
    // Sign-in may still be loading just after launch. The call itself says so if it is really signed out.
    return pick(wanted)
  }
  return { ...pick(light), moved: { why, key: `${wanted.engine}:${out ? st.resetsAt ?? '' : 'signed-out'}` } }
}
