import { useEffect, useState } from 'react'
import { I } from './icons'
import { api, safe, set, useStore } from './store'
import { canMerge } from '../../shared/threadState'
import { CHECK_NAMES, type CheckCommand, type CheckStep } from '../../shared/checks'
import { line, type CrossCheck } from '../../shared/crossCheck'
import type { Plan } from '../../shared/types'

const WORDS: Record<CheckStep['state'], string> = { wait: 'waiting', run: 'running', ok: 'passed', bad: 'failed', old: 'failed before this thread too', skip: 'not run' }
const CROSS: Record<CrossCheck['state'], [string, string]> = { running: ['run', 'is reading the changes'], passed: ['ok', 'read the changes and found no problems'], failed: ['bad', 'found problems'], skipped: ['skip', 'did not finish reading the changes'], old: ['skip', 'read the changes before the last edits'] }
const time = (ms = 0) => ms < 1000 ? '' : ms < 90_000 ? `, ${Math.round(ms / 1000)} s` : `, ${Math.round(ms / 60_000)} min`

// What the project's own commands say about a thread's changes.
export function CheckStrip({ plan, quiet }: { plan: Plan; quiet?: boolean }) {
  const projectId = useStore((s) => s.sessions.find((x) => x.id === plan.sessionId)?.projectId ?? null)
  const meta = useStore((s) => projectId ? s.projectMeta[projectId] : undefined)
  const [found, setFound] = useState<CheckCommand[]>([])
  const [shown, setShown] = useState<number | 'cross' | null>(null)
  const checks = plan.checks
  const cross = plan.cross
  const idle = canMerge(plan)
  const undecided = !!projectId && !!meta && !meta.checks && idle && !checks
  useEffect(() => { if (projectId && !meta) void api.call('projectMeta', projectId).then((m) => set((s) => ({ projectMeta: { ...s.projectMeta, [projectId]: m } }))) }, [projectId, meta])
  useEffect(() => { if (undecided) void api.call('findChecks', projectId!).then(setFound).catch(() => {}) }, [undecided, projectId])
  useEffect(() => setShown(null), [checks?.state, cross?.state, plan.id, quiet])
  const list = found.map((c) => `${c.repo ? `${c.repo}: ` : ''}${c.command}`).join('\n')
  if (plan.mergedAt) return null
  const running = checks?.state === 'running' || cross?.state === 'running'
  const bad = checks?.state === 'failed' ? 'sendChecks' as const : cross?.state === 'failed' ? 'sendCross' as const : null
  const who = cross?.engine === 'codex' ? 'Codex' : 'Claude'
  const mark = (c: string) => <i aria-hidden="true">{c === 'ok' ? <I n="check" s={12} w={3} /> : c === 'bad' ? <I n="x" s={12} w={3} /> : null}</i>
  const pill = () => {
    if (!cross) return null
    const [c, said] = CROSS[cross.state]
    const inside = <>{mark(c)}{who}<span className="sr-only">{said}</span></>
    return cross.state === 'failed'
      ? <button type="button" className={`check-one ${c}`} title={`${who} ${said}`} aria-expanded={shown === 'cross'} onClick={() => setShown(shown === 'cross' ? null : 'cross')}>{inside}</button>
      : <span className={`check-one ${c}`} title={`${who} ${said}`}>{inside}</span>
  }
  const tail = <>
    {running && <button type="button" className="btn gh sm" onClick={() => void api.call('skipChecks', plan.id)}>Skip</button>}
    {!running && bad && plan.status === 'running' && <small role="status">Fixing</small>}
    {idle && bad && <button type="button" className="btn pr sm" title="Sends only what is wrong" onClick={() => void safe(api.call(bad, plan.id))}>Fix it</button>}
  </>
  const told = shown === 'cross' && cross?.state === 'failed' && <pre className="check-said scroll" tabIndex={0} aria-label={`What ${who} found`}>{cross.problems.map(line).join('\n\n')}</pre>
  if (undecided && found.length) return (
    <div className="check-strip" role="group" aria-label="Checks">
      {cross && <>{pill()}{tail}</>}
      <span title={list}>Check edits with {[...new Set(found.map((c) => CHECK_NAMES[c.kind].toLowerCase()))].join(', ').replace(/, ([^,]*)$/, ' and $1')}?</span>
      <button type="button" className="btn sm" title={`Runs on this Mac after every edit here, without asking and without using a plan:\n${list}`} onClick={() => void safe(api.call('setChecks', projectId!, true, found)).then((m) => { if (m) void safe(api.call('checkThread', plan.id)) })}>Turn on</button>
      <button type="button" className="ib sm" title="Not in this project" aria-label="Do not check in this project" onClick={() => void safe(api.call('setChecks', projectId!, false, found))}><I n="x" s={13} /></button>
      {told}
    </div>
  )
  if (!checks && cross) return <div className="check-strip" role="group" aria-label="Checks">{pill()}<span className="check-gap" />{tail}{told}</div>
  if (!checks) return idle && meta?.checks?.on ? <div className="check-strip"><button type="button" className="btn gh sm" onClick={() => void safe(api.call('checkThread', plan.id))}><I n="check" s={14} />Run the checks</button></div> : null
  const step = typeof shown !== 'number' ? undefined : checks.steps[shown]
  return (
    <div className="check-strip" role="group" aria-label="Checks">
      {checks.steps.map((s, i) => {
        const label = `${s.repo ? `${s.repo}: ` : ''}${CHECK_NAMES[s.kind]}`
        const tip = `${s.command}\n${WORDS[s.state]}${time(s.ms)}`
        const inside = <>{mark(s.state)}{label}<span className="sr-only">{WORDS[s.state]}</span></>
        return s.said
          ? <button key={i} type="button" className={`check-one ${s.state}`} title={tip} aria-expanded={shown === i} onClick={() => setShown(shown === i ? null : i)}>{inside}</button>
          : <span key={i} className={`check-one ${s.state}`} title={tip}>{inside}</span>
      })}
      {pill()}
      <span className="check-gap" />
      {tail}
      {idle && <button type="button" className="ib sm" title="Check again" aria-label="Check again" onClick={() => void safe(api.call('checkThread', plan.id))}><I n="refresh" s={13} /></button>}
      {step?.said && <pre className="check-said scroll" tabIndex={0} aria-label={`What ${CHECK_NAMES[step.kind]} said`}>{step.said}</pre>}
      {told}
    </div>
  )
}
