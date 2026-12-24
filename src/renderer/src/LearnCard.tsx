import type { LearnAsk } from '../../shared/learn'
import { api, safe, toast, useStore } from './store'

export const learnLine = (a: LearnAsk, label: (id: string) => string) =>
  `On this Mac it finished ${a.finished} of ${a.tries}, for about ${a.less}% less than ${label(a.over)}, which finished ${a.overFinished} of ${a.overTries}.`

// Shown once Auto has seen enough. Nothing changes until you press Use.
export function LearnCard({ sessionId }: { sessionId: string }) {
  const found = useStore((s) => s.learnAsk), catalog = useStore((s) => s.catalog)
  if (found?.sessionId !== sessionId) return null
  const a = found.ask, label = (id: string) => catalog.find((m) => m.id === id)?.label ?? id
  const say = (yes: boolean) => void safe(api.call('answerLearned', a.group, a.model, yes)).then((r) => { if (r && yes) toast(`${a.name} now go to ${label(a.model)}. Undo it in Settings, Models.`) })
  return <section className="repeat-card rise" aria-label="Model suggestion">
    <strong>Use {label(a.model)} for {a.name.toLowerCase()}?</strong>
    <p>{learnLine(a, label)}</p>
    <div className="acts">
      <button type="button" className="btn gh" onClick={() => say(false)}>Keep {label(a.over)}</button>
      <button type="button" className="btn pr" onClick={() => say(true)}>Use {label(a.model)}</button>
    </div>
  </section>
}
