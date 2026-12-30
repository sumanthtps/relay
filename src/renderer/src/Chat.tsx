import { AgainButton, SignInButton, authError } from './SignIn'
import { RewindDialog } from './Keep'
import { hideBrief } from '../../shared/brief'
import { useSteps, WorkDots, working } from './StepCard'
import { openMemory } from './SharedMemory'
import { picked } from './picked'
import { dollars, spendOf, spendTip } from '../../shared/prices'
import { previewWaves, totalTokens, usageTokens } from '../../shared/waves'
import { unwrapShell } from '../../shared/shell'
import { describeWebSearch } from '../../shared/webSearch'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { I, ProviderLogo } from './icons'
import { SecretRows } from './Secrets'
import { openBrowser } from './Browser'
import { SentQuotes } from './ChatBits'
import { SkillCards } from './Skills'
import { AppOffCard } from './Connectors'
import type { SkillHit } from '../../shared/types'
import { Markdown } from './md'
import { Countdown, EditBox, Folded, SecondOpinion, SideNote, VersionNav } from './ChatBits'
import { middleTruncate, openFile, fileIcon } from './files'
import { ShowWorks } from './ShowWorks'
import { Strand } from './Strand'
import { PlanSteps } from './PlanSteps'
import { stepsLine } from '../../shared/stepsLine'
import './chat-look.css'
import { Composer, EFFORT_LABEL, EffortIcon, engineColor, type Destination } from './Composer'
import { threadColor } from './Thread'
import { RiskCard } from './RepoRisks'
import { RuleIdeas } from './RuleIdeas'
import { ThreadNeeds } from './ThreadNeeds'
import { needs } from '../../shared/sidebar'
import { ProjectIcon } from './ProjectSettings'
import { useAway, usePopover } from './popover'
import { addQuote, api, approveDraft, askInSideChat, getState, laneKey, loadSessionData, modelInfo, newChat, openRiver, openSession, safe, set, toast, useStore } from './store'

import { folderFailure } from '../../shared/folder'
import { stepKey } from '../../shared/types'
import { answeredLine, answeredTip, type Answered } from '../../shared/answered'
import type { ApprovalRequest, ChatMessage, Effort, Plan, RelayEvent, Session, Usage } from '../../shared/types'

const modelLabel = (id: string) => modelInfo(id)?.label ?? id

export function SwapLine({ meta }: { meta: Record<string, unknown> }) {
  const line = meta.answered ? answeredLine(meta.answered as Answered, String(meta.engine), modelLabel) : null
  return line ? <p className="answer-swap"><I n="refresh" s={13} />{line}</p> : null
}

export function ReplyModel({ model, usage, tip }: { model: string; usage?: Usage; tip?: string }) {
  const spend = usage && usageTokens(usage) > 0 ? spendOf(model, usage) : null
  return <span className="answer-model" title={[tip, spend && `${dollars(spend)}\n${spendTip(spend)}`].filter(Boolean).join('\n') || undefined}>{modelLabel(model)}</span>
}

export function fmtPct(n: number): string {
  if (n > 0 && n < 0.1) return '<0.1'
  return n < 1 ? n.toFixed(1) : String(Math.round(n))
}

export function planEstimate(plan: Plan): { claude: [number, number]; codex: [number, number]; conf: string } {
  const rows = plan.rows.filter((r) => r.status !== 'skipped' && (!['draft', 'paused'].includes(plan.status) || r.status !== 'done'))
  const sum = (e: 'claude' | 'codex') => rows.reduce((a, r) => [a[0] + r.estimate[e].low, a[1] + r.estimate[e].high] as [number, number], [0, 0] as [number, number])
  const confs = rows.map((r) => r.estimate[r.assignment.engine].confidence)
  const conf = confs.includes('low') ? 'low' : confs.includes('medium') ? 'medium' : 'high'
  return { claude: sum('claude'), codex: sum('codex'), conf }
}

export function estLine(plan: Plan): string {
  const e = planEstimate(plan)
  const parts: string[] = []
  if (e.claude[1] > 0) parts.push(`Claude ${fmtPct(e.claude[0])}–${fmtPct(e.claude[1])}%`)
  if (e.codex[1] > 0) parts.push(`Codex ${fmtPct(e.codex[0])}–${fmtPct(e.codex[1])}%`)
  return parts.join(' · ') || 'under 1%'
}

function Questions({ a }: { a: ApprovalRequest }) {
  const questions = a.questions!
  const [choices, setChoices] = useState<string[][]>(() => questions.map(() => []))
  const [custom, setCustom] = useState<string[]>(() => questions.map(() => ''))
  const answers = choices.map((list, i) => custom[i].trim() ? [...list, custom[i].trim()] : list)
  const submit = (values: string[][]) => void safe(api.call('answerQuestions', a.id, values))
  return <div className="card" style={{ padding: 14 }} role="group" aria-label="Questions">
    {questions.map((q, i) => <div key={i} style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
      <strong>{q.question}</strong>
      {q.options.map((o) => <label key={o.label}>
        <input type={q.multiple ? 'checkbox' : 'radio'} checked={choices[i].includes(o.label)} onChange={(e) => {
          const next = !q.multiple ? [o.label] : e.target.checked ? [...choices[i], o.label] : choices[i].filter((c) => c !== o.label)
          setChoices(choices.map((v, j) => i === j ? next : v))
          if (!q.multiple) setCustom(custom.map((v, j) => i === j ? '' : v))
        }} /> {o.label} <span style={{ color: 'var(--tx3)' }}>{o.description}</span>
      </label>)}
      <input className="inp" type={q.secret ? 'password' : 'text'} placeholder="Your answer" value={custom[i]} onChange={(e) => {
        setCustom(custom.map((v, j) => i === j ? e.target.value : v))
        if (!q.multiple) setChoices(choices.map((v, j) => i === j ? [] : v))
      }} />
    </div>)}
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
      <button className="btn gh" onClick={() => submit([])}>Skip</button>
      {answers.some((v) => !v.length) && <span className="why-off">{questions.length > 1 ? 'Answer each question to submit.' : 'Pick or type an answer to submit.'}</span>}
      <button className="btn pr" disabled={answers.some((v) => !v.length)} onClick={() => submit(answers)}>Submit answers</button>
    </div>
  </div>
}

export function ApprovalCard({ a }: { a: ApprovalRequest }) {
  if (a.risks) return <RiskCard a={a} />
  if (a.questions) return <Questions a={a} />
  const own = a.tool.startsWith('mcp__thunder__') ? a.tool.slice(14) : ''
  const input = a.input as { host?: string; label?: string; filled?: string[]; signIn?: boolean; paths?: string[]; files?: string[]; script?: string; api?: string; method?: string } | undefined
  const binned = input?.paths ?? []
  const name = a.engine === 'claude' ? 'Claude' : 'Codex'
  const title = input?.api ? `${input.method === 'GET' ? `Let ${name} read from` : input.method === 'DELETE' ? `Let ${name} delete something in` : `Let ${name} send this to`} ${input.api}?` : a.secrets?.length ? `This push looks like it contains ${a.secrets.length === 1 ? 'a secret' : `${a.secrets.length} secrets`}` : own === 'press' ? `Press “${input?.label || 'an unnamed button'}” on ${input?.host}?` : own === 'use_sign_in' ? `Let ${name} use your sign-in on ${input?.host}?` : own === 'your_turn' ? a.summary : own === 'attach_file' ? `Give ${input?.files?.length === 1 ? 'this file' : 'these files'} to ${input?.host}?` : own === 'run_script' ? `Run this script on ${input?.host}?` : own === 'bin_files' ? `Move ${binned.length === 1 ? 'this' : `these ${binned.length}`} to the Bin?` : ''
  const detail = own === 'attach_file' ? input?.files?.join('\n') : own === 'run_script' ? input?.script : own === 'bin_files' ? binned.join('\n') : own === 'press' ? input?.filled?.join('\n') : own === 'use_sign_in' ? 'It sees that site as you do, from now on. You can turn this off beside the address.' : own === 'your_turn' ? `The page is yours. ${name} waits.${input?.signIn ? ' After you sign in, it can use that sign-in on this site.' : ''}` : ''
  const danger = own === 'attach_file' || own === 'run_script' || own === 'press' || own === 'bin_files' || a.sideEffect === 'exec' || a.sideEffect === 'write'
  const decide = (d: 'allow_once' | 'allow_session' | 'always' | 'deny') => void safe(api.call('resolveApproval', a.id, d))
  return (
    <div className="card rise" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, borderColor: danger ? 'var(--wn)' : 'var(--ln)' }} role="group" aria-label="Permission request">
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <I n="shield" s={16} style={{ color: danger ? 'var(--wn)' : 'var(--ac)', marginTop: 2 }} />
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{title || (`${a.engine === 'claude' ? 'Claude Code' : 'Codex'} wants to ${a.sideEffect === 'exec' ? 'run a command' : a.sideEffect === 'write' ? 'make a change' : 'use a tool'}`)}</div>
          {own ? detail && <div style={{ color: 'var(--tx2)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginTop: 2, maxHeight: '24vh', overflowY: 'auto' }}>{detail}</div> : <div className="mono" style={{ color: 'var(--tx2)', wordBreak: 'break-word', marginTop: 2, ...(input?.api ? { whiteSpace: 'pre-wrap', maxHeight: '24vh', overflowY: 'auto' } : {}) }}>{a.summary}</div>}
          {!!a.secrets?.length && <SecretRows list={a.secrets} />}
          <Countdown a={a} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button type="button" className="btn dn" onClick={() => decide('deny')}>{a.secrets?.length ? 'Stop the push' : own === 'your_turn' ? 'Not now' : own ? 'No' : 'Deny'}</button>
        {!a.onceOnly && <><button type="button" className="btn gh" onClick={() => decide('always')} title="Always allow this in this project">Always</button>
        <button type="button" className="btn gh" onClick={() => decide('allow_session')}>This chat</button></>}
        <button type="button" className="btn pr" onClick={() => decide('allow_once')}>{own === 'press' ? 'Press it' : own === 'your_turn' ? 'Done' : own === 'bin_files' ? 'Move to the Bin' : a.secrets?.length ? 'Push anyway' : 'Allow'}</button>
      </div>
    </div>
  )
}

export function StepsRow({ events, title = 'Activity', live = false, answered = false, look = false }: { events: RelayEvent[]; title?: string; live?: boolean; answered?: boolean; look?: boolean }) {
  const [chosen, setChosen] = useState<boolean | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // Thunder's browser writes its own steps, in plain words.
  const actions = events.filter((e) => ['tool_call', 'diff', 'error'].includes(e.kind) && !e.payload.picture && !String(e.payload.tool ?? '').startsWith('mcp__thunder__') ||
    (e.kind === 'status' && ['web', 'escalated', 'rerouted', 'failed'].includes(String(e.payload.state))))
  const working = live && !answered
  // Opening or closing it by hand lasts until the answer arrives. Then it folds.
  const [was, setWas] = useState(working)
  if (was !== working) { setWas(working); if (!working) setChosen(null) }
  const open = chosen ?? working
  useLayoutEffect(() => {
    if (live && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [live, open, actions.length])
  if (!actions.length) return null
  const took = Math.round((events.at(-1)!.at - actions[0]!.at) / 1000)
  const bad = actions.filter((e) => e.kind === 'error' || events.some((r) => r.kind === 'tool_result' && r.payload.id === e.payload.id && r.payload.isError)).length
  return (
    <div className="activity-log">
      <button className="steps-toggle" aria-expanded={open} title={look ? `${actions.length} step${actions.length === 1 ? '' : 's'}` : undefined} onClick={() => setChosen(!open)}>
        <span>{look && !working ? stepsLine(actions, took, bad) : open ? title : `${actions.length} step${actions.length === 1 ? '' : 's'}${took > 0 ? ` · ${took < 60 ? `${took}s` : `${Math.floor(took / 60)}m ${took % 60}s`}` : ''}${bad ? ` · ${bad} failed` : ''}`}</span><I n="chev" s={14} style={{ transform: open ? 'none' : 'rotate(-90deg)' }} />
      </button>
      {open && <div ref={list} className="timeline" aria-label="Latest activity" role="list">
        {actions.map((e) => {
          const p = e.payload
          if (p.state === 'web') return <div role="listitem" key={e.id}><div className="timeline-label"><I n="browser" s={15} /><span>{String(p.message)}</span></div></div>
          const result = e.kind === 'tool_call' ? events.find((r) => r.kind === 'tool_result' && r.subtaskId === e.subtaskId && r.at >= e.at && r.payload.id === p.id) : null
          const failed = !!result?.payload.isError || e.kind === 'error' || p.state === 'failed'
          const pending = live && e.kind === 'tool_call' && !result
          const ms = result ? result.at - e.at : 0
          if (e.kind === 'tool_call' && p.tool === 'ImageGeneration') return <div role="listitem" key={e.id} data-s={pending ? 'work' : undefined}><div className="timeline-label"><I n="palette" s={15} color={failed ? 'var(--bd)' : undefined} /><span>{failed ? 'No picture was made' : pending ? 'Making the picture' : 'Made a picture'}</span>{ms >= 1000 && <small>in {Math.round(ms / 1000)}s</small>}</div></div>
          if (e.kind === 'tool_call' && p.tool === 'WebSearch') {
            const { title, detail } = describeWebSearch(result?.payload.input ?? p.input, pending)
            const label = failed ? 'Web search failed' : title
            const fullLabel = detail ? `${label} · ${detail}` : label
            const row = <>
              <I n="browser" s={15} color={failed ? 'var(--bd)' : pending ? 'var(--ac)' : undefined} />
              <span>{fullLabel}</span>
              {ms >= 1000 && <small>in {Math.round(ms / 1000)}s</small>}
            </>
            const output = [detail, result?.payload.content].filter(Boolean).join('\n\n')
            return <div role="listitem" key={e.id} data-s={pending ? 'work' : undefined}>
              {output ? <details><summary title={fullLabel}>{row}</summary><pre>{output}</pre></details> : <div className="timeline-label">{row}</div>}
            </div>
          }
          const rawCmd = (p.input as { command?: string })?.command
          const command = rawCmd ? unwrapShell(rawCmd).replace(/\s+/g, ' ') : rawCmd
          const detail = command || (e.kind === 'diff' ? (p.files as { path: string }[]).map((f) => f.path).join(', ') :
            e.kind === 'tool_call' ? `${p.tool} ${summarizeInput(p.input)}` : String(p.message ?? p.reason ?? p.state))
          const verb = failed ? (command ? 'Command failed' : 'Failed') : pending ? 'Running' : command ? (result ? 'Ran' : 'Command') : e.kind === 'diff' ? 'Changed' : ''
          return <div role="listitem" key={e.id} data-s={pending ? 'work' : undefined}>
            <details>
              <summary title={detail}>
                <I n={e.kind === 'diff' ? 'edit' : 'terminal'} s={15} color={failed ? 'var(--bd)' : pending ? 'var(--ac)' : undefined} />
                <span>{verb}{failed ? ' · ' : ' '}{detail}</span>
                {ms >= 1000 && <small>in {Math.round(ms / 1000)}s</small>}
              </summary>
              <pre>{detail}{result?.payload.content ? `\n\n${result.payload.content}` : ''}</pre>
            </details>
          </div>
        })}
      </div>}
    </div>
  )
}

function PlanActivity({ plan }: { plan: Plan }) {
  const lanes = useStore((s) => s.lanes)
  const events = plan.rows.flatMap((r) => lanes[laneKey(plan.sessionId, stepKey(plan, r))]?.events ?? []).sort((a, b) => a.at - b.at)
  return <StepsRow events={events} title={plan.title} live={plan.status === 'running'} />
}

export function ActivityLine({ events, engine }: { events: RelayEvent[]; engine?: string }) {
  const completed = new Set<unknown>()
  let status = 'Working'
  for (let i = events.length - 1; i >= 0; i--) {
    const { kind, payload } = events[i]
    if (kind === 'tool_result') completed.add(payload.id)
    if (kind === 'tool_call' && !completed.has(payload.id)) {
      status = toolVerb(String(payload.tool))
      break
    }
  }
  const color = engine === 'codex' ? 'var(--cx)' : engine === 'claude' ? 'var(--cl)' : 'var(--ac)'
  return (
    <div className="activity" data-idle={status === 'Working' || undefined} role="status" aria-live="polite">
      <span className="dots" style={{ color }}><i /><i /><i /></span>
      <span style={{ color: 'var(--tx2)' }}>{status}</span>
    </div>
  )
}

function toolVerb(tool: string): string {
  if (tool === 'Bash') return 'Running a command'
  if (tool === 'Read') return 'Reading'
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') return 'Editing'
  if (tool === 'ImageGeneration') return 'Making the picture'
  if (tool === 'Grep' || tool === 'Glob' || tool === 'WebSearch') return 'Searching'
  if (tool === 'WebFetch') return 'Fetching'
  if (tool === 'TaskCreate' || tool === 'TaskUpdate') return 'Planning'
  if (tool.startsWith('mcp__')) return tool.split('__')[1] ?? 'Using'
  return tool
}

function summarizeInput(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const o = input as Record<string, unknown>
  const v = o.command ?? o.file_path ?? o.pattern ?? o.url ?? o.query ?? o.path
  if (v) return String(v).slice(0, 140)
  try {
    return JSON.stringify(o).slice(0, 120)
  } catch {
    return ''
  }
}

function quoteSelection(fallback: string): string {
  const sel = window.getSelection()?.toString().trim()
  return (sel && fallback.includes(sel.slice(0, 40)) ? sel : fallback).slice(0, 2000)
}

function CopyMessage({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copiedAt, setCopiedAt] = useState(0)
  const copied = copiedAt > 0
  useEffect(() => {
    if (!copiedAt) return
    const timer = setTimeout(() => setCopiedAt(0), 1600)
    return () => clearTimeout(timer)
  }, [copiedAt])
  return <>
    <button type="button" className={`ib message-copy${copied ? ' copied' : ''}`} title={copied ? 'Copied' : 'Copy'} aria-label={label} onClick={async () => {
      if (await safe(api.call('copyText', text)) === null) return
      setCopiedAt(Date.now())
    }}><I n={copied ? 'check' : 'copy'} s={14} /></button>
    <span className="sr-only" role="status">{copied ? 'Message copied' : ''}</span>
  </>
}

function MsgActions({ text, session, m, look }: { text: string; session: Session; m?: ChatMessage; look?: boolean }) {
  const engines = useStore((s) => s.engines)
  const other = m?.meta?.engine === 'claude' ? 'codex' : 'claude'
  const canCheck = m?.meta?.path === 'direct' && m.meta.engine !== 'ollama' && !m.meta.second && !m.meta.error && !session.projectId && engines.some((e) => e.engine === other && ['available', 'near_limit'].includes(e.state))
  const sm = { height: 28, minWidth: 28 }
  return (
    <div className="acts">
      {look && <CopyMessage text={text} />}
      {m && session.projectId && <ReactButton m={m} session={session} />}
      {canCheck && <button type="button" className="ib" style={sm} title={`Ask ${other === 'claude' ? 'Claude' : 'Codex'} for a second opinion`} aria-label="Second opinion" onClick={() => void safe(api.call('secondOpinion', session.id, m!.id))}>{look ? <><I n="eye" s={15} />Second opinion</> : <I n="checks" s={14} />}</button>}
      {m && session.parentId && <button type="button" className="ib" title="Put this in the main chat" style={{ height: 28, fontSize: 12.5 }} onClick={() => void safe(api.call('bringBack', session.id, m.id)).then(() => toast('Added to the main chat'))}><I n="merge" s={14} />Bring it back</button>}
      <button type="button" className="ib" style={sm} title="Quote and ask here" aria-label="Quote and ask here" onClick={() => addQuote(session.id, quoteSelection(text))}><I n="quote" s={14} /></button>
      {!session.parentId && <button type="button" className="ib" style={sm} title="Ask in a side chat" aria-label="Ask in a side chat" onClick={() => void askInSideChat(session, quoteSelection(text))}><I n="threads" s={14} /></button>}
      {!look && <CopyMessage text={text} />}
    </div>
  )
}

function PlanDecision({ plan }: { plan: Plan }) {
  const autoAt = useStore((s) => s.autoApprove[plan.id])
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!autoAt || plan.status !== 'draft') return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [autoAt, plan.status])
  const counting = plan.status === 'draft' && plan.autoApprove && plan.withinBudget && autoAt && autoAt > now
  const statusText: Record<string, string> = { running: 'Running', done: 'Done', failed: 'Finished with problems', cancelled: 'Cancelled', paused: 'Paused' }
  const { groups, wave, error } = previewWaves(plan.rows)
  if (error) return <div className="thread-err">Cannot run this plan · {error} <button type="button" className="btn sm" onClick={() => { set((s) => ({ drafts: { ...s.drafts, [plan.sessionId]: `Make a new plan for “${plan.title}”. The last one could not run: ${error}` } })); document.getElementById('composer')?.focus() }}>Ask for a new one</button></div>
  const doneCount = plan.rows.filter((r) => r.status === 'done').length
  return (
    <div className="card rise" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 14px' }}>
      {plan.status === 'running' ? <span className="dot pulse" style={{ background: 'var(--ac)' }} /> : <span className="dot" style={{ background: plan.status === 'draft' ? 'var(--wn)' : plan.status === 'done' ? 'var(--ok)' : 'var(--bd)' }} />}
      <I n="threads" s={15} style={{ color: 'var(--tx3)' }} />
      <button type="button" style={{ all: 'unset', cursor: 'pointer', flexGrow: 1, minWidth: 0 }} onClick={() => set({ openPlanId: plan.id, pane: 'panel' })}>
        <div style={{ fontWeight: 600, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {plan.status === 'draft' ? (plan.rows.length === 1 ? `Start thread: ${plan.title}?` : `Run the plan for ${plan.title}?`) : plan.title}
        </div>
        <div style={{ fontSize: 12, color: 'var(--tx3)' }} title="Estimated share of each plan's 5-hour window, as a range">
          {plan.rows.length === 1 ? `Thread · ${modelLabel(plan.rows[0].assignment.model)}` : `${plan.rows.length} steps · ${groups.length} waves`} · {plan.status === 'draft' ? estLine(plan) : `${statusText[plan.status] ?? plan.status} · ${doneCount}/${plan.rows.length}`}
          {plan.status === 'draft' && !plan.withinBudget && <span style={{ color: 'var(--wn)' }}> · over budget</span>}
          {counting && <span style={{ color: 'var(--ac)' }}> · starting in {Math.ceil((autoAt - now) / 1000)}s</span>}
        </div>
      </button>
      {plan.status === 'draft' && (
        <>
          {counting ? (
            <button type="button" className="btn gh" onClick={() => void safe(api.call('cancelAutoApprove', plan.id))}>Cancel</button>
          ) : (
            <button type="button" className="btn gh" onClick={() => set({ openPlanId: plan.id, pane: 'panel' })}>Review</button>
          )}
          <button type="button" className="btn pr" title={wave ? undefined : 'Every step is skipped. Include one to run it.'} disabled={!wave} onClick={() => approveDraft(plan.id)}>{plan.reviewWaves ? `Run wave ${wave}` : 'Run'}</button>
        </>
      )}
      {plan.status !== 'draft' && <I n="chevr" s={14} style={{ color: 'var(--tx3)' }} />}
    </div>
  )
}

// Sign in first, then ask again.
function SignInNext({ m, session, engine }: { m: ChatMessage; session: Session; engine: string }) {
  const ready = useStore((s) => s.engines.find((e) => e.engine === engine)?.signedIn)
  return ready ? <AgainButton m={m} session={session} /> : <SignInButton engine={engine} />
}

function ReviewCard({ m, session }: { m: ChatMessage; session: Session }) {
  const meta = (m.meta ?? {}) as Record<string, any>
  const findings: any[] = meta.findings ?? []
  const [sel, setSel] = useState<number[]>(() => findings.map((_, i) => i))
  const [posting, setPosting] = useState(false)
  // Closing Thunder in the middle leaves the last stage behind.
  const stopped = meta.stage === 'error' || meta.stage !== 'done' && !meta.streaming
  useEffect(() => setSel(findings.map((_, i) => i)), [findings.length])
  const sev: Record<string, string> = { high: 'var(--bd)', medium: 'var(--wn)', low: 'var(--tx3)' }
  const stageText: Record<string, string> = { fetching: 'Reading the pull request', history: `Checking related PRs · ${meta.count}/25 found`, first: 'First pass on a light model', verify: `Verifying on ${meta.verifyModel ?? 'a heavy model'}` }
  return (
    <div className="card rise" style={{ overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--ln)' }}>
        <I n="pr" s={18} style={{ color: 'var(--ac)' }} />
        <div style={{ flexGrow: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta.info?.title ?? 'Pull request review'}</div>
          <a href={meta.pr} className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)' }} onClick={(e) => { e.preventDefault(); void api.call('openExternal', meta.pr) }}>{String(meta.pr).replace('https://github.com/', '')}</a>
          {meta.info && <span style={{ fontSize: 11.5, color: 'var(--tx3)' }}> · {meta.info.author} · +{meta.info.additions} −{meta.info.deletions} in {meta.info.changedFiles} files</span>}
        </div>
      </div>
      {meta.stage !== 'done' && !stopped && (
        <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 8, color: 'var(--tx2)', fontSize: 13 }}><span className="dot pulse" style={{ background: 'var(--ac)' }} />{stageText[meta.stage] ?? 'Working'}…</div>
      )}
      {stopped && <div className="err-line" style={{ padding: '12px 14px' }}><span>{meta.error ?? 'It stopped before it finished.'}</span>{authError(meta.error) && <SignInButton engine={session.engine} />}<AgainButton m={m} session={session} /></div>}
      {meta.stage === 'done' && (
        <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Markdown text={meta.summary || ''} />
          {meta.history && <div className="crs-hint">{meta.history.lookups[0]?.checked.length} related PRs checked · {meta.history.sources.length} comments used{meta.history.lookups[0]?.partial && ' · Partial history'}</div>}
          {meta.truncated && <div style={{ fontSize: 12, color: 'var(--wn)' }}>The diff was large, so part of it was left out of the review.</div>}
          {findings.length === 0 && <div style={{ color: 'var(--ok)', fontSize: 13 }}>No problems found.</div>}
          {findings.map((f, i) => (
            <label key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid var(--ln)', cursor: meta.posted ? 'default' : 'pointer' }}>
              {!meta.posted && <input type="checkbox" checked={sel.includes(i)} onChange={(e) => setSel(e.target.checked ? [...sel, i] : sel.filter((x) => x !== i))} style={{ marginTop: 4 }} aria-label={`Include ${f.title}`} />}
              <div style={{ flexGrow: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: sev[f.severity] }}>{f.severity}</span>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{f.title}</span>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--tx3)' }}>{f.file}{f.line ? `:${f.line}` : ''}</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--tx2)', marginTop: 2 }}><Markdown text={f.detail + (f.suggestion ? `\n\n**Suggestion:** ${f.suggestion}` : '')} /></div>
              </div>
            </label>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--ln)', paddingTop: 10 }}>
            <span style={{ fontSize: 12, color: 'var(--tx3)', flexGrow: 1 }}>{meta.firstModel} first pass · verified by {meta.verifyModel}</span>
            {meta.posted ? (
              <button type="button" className="btn gh" onClick={() => void api.call('openExternal', meta.posted)}><I n="link" s={14} />Posted {meta.postedCount} comment{meta.postedCount === 1 ? '' : 's'}</button>
            ) : (
              <button type="button" className="btn pr" disabled={posting} onClick={async () => {
                if (!confirm(`Post a review with ${sel.length} finding${sel.length === 1 ? '' : 's'} to ${String(meta.pr).replace('https://github.com/', '')}? It is posted as you and others on the PR will see it.`)) return
                setPosting(true)
                await safe(api.call('postReview', session.id, m.id, sel))
                setPosting(false)
              }}>{posting ? 'Posting…' : `Post to GitHub${findings.length ? ` (${sel.length})` : ''}`}</button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function MessageView({ m, session, plans, until, links, before, look }: { m: ChatMessage; session: Session; plans: Plan[]; until?: number; links?: boolean; before?: ChatMessage; look?: boolean }) {
  const [editing, setEditing] = useState(false)
  const meta = (m.meta ?? {}) as Record<string, any>
  const isFinal = meta.kind === 'final'
  const lane = useStore((s) => s.lanes[laneKey(session.id, isFinal ? `final:${meta.planId}` : null)])
  if (folderFailure(m)) return <div className="folder-failure" title={m.content}>
    <I n="folder" s={15} />{meta.engine === 'claude' ? 'Claude' : 'Thunder'} couldn’t open the working folder.
  </div>
  if (m.role === 'user' && meta.planId && session.projectId) return null
  if (meta.steer && session.projectId) return null
  if (m.role === 'user')
    return (
      <div className="msg" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
        {typeof meta.quote === 'string' && <SentQuotes quote={meta.quote} />}
        {meta.picture && <span className="asked-picture"><I n="palette" s={12} />Picture</span>}
        {(Array.isArray(meta.imagePaths) || Array.isArray(meta.files)) && <div className="attachments" style={{ justifyContent: 'flex-end', marginBottom: 2 }}>
          {((meta.imagePaths as string[]) ?? []).map((p) => <SentImage key={p} path={p} />)}
          {((meta.files as string[]) ?? []).map((p) => <button key={p} type="button" className="attach-file" title={p} onClick={() => openFile(p)}>{fileIcon(p, !/\.[a-z0-9]{1,8}$/i.test(p), 16)}<span>{middleTruncate(p.split('/').pop() ?? p, 26)}</span></button>)}
        </div>}
        {editing ? <EditBox m={m} session={session} onClose={() => setEditing(false)} /> : <div className="user-bubble-wrap" tabIndex={-1}>
          <UserTools m={m} session={session} onEdit={(!session.projectId || session.parentId) && !meta.planId ? () => setEditing(true) : undefined} />
          <div className="user-bubble" style={{ background: 'var(--rs)', borderRadius: 16, padding: '9px 14px', maxWidth: '100%', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</div>
        </div>}
        <VersionNav m={m} session={session} />
        <Reactions m={m} session={session} align="end" />
      </div>
    )
  // Told in the thread itself.
  if (m.role === 'system' && meta.kind === 'checks') return null
  if (m.role === 'system' && meta.kind === 'routed') {
    const target = plans.find((p) => p.id === meta.planId)
    return (
      <button type="button" className="fw-marker" title="Open the thread" onClick={() => set({ openPlanId: meta.planId, pane: 'panel', browsing: false })}>
        → {target?.title ?? m.content.replace(/^Sent to thread “|”$/g, '')}
      </button>
    )
  }
  if (meta.kind === 'skills') return <SkillCards hits={meta.skills as SkillHit[]} session={session} />
  if (meta.kind === 'app-off') return <AppOffCard noteId={m.id} label={String(meta.label)} project={/project/.test(m.content)} session={session} />
  if (meta.kind === 'side') return <SideNote m={m} />
  if (meta.kind === 'remembered') return <Remembered m={m} session={session} />
  if (m.role === 'system')
    return (
      <div style={{ fontSize: 12.5, color: meta.kind === 'error' ? 'var(--bd)' : meta.kind === 'goal' || meta.kind === 'short' ? 'var(--tx3)' : 'var(--wn)', display: 'flex', gap: 6, alignItems: 'center' }}>
        <I n={meta.kind === 'error' ? 'x' : meta.kind === 'goal' ? 'goal' : meta.kind === 'short' ? 'note' : 'refresh'} s={12} />
        {m.content}
        {meta.signIn && <SignInNext m={m} session={session} engine={String(meta.signIn)} />}
      </div>
    )
  if (meta.kind === 'review') return <ReviewCard m={m} session={session} />
  if (meta.kind === 'plan') {
    const plan = plans.find((p) => p.id === meta.planId)
    if (plan && session.projectId && meta.thread && plan.status === 'done') return null
    if (plan && session.projectId && meta.thread && plan.status !== 'draft') return <ThreadLink plan={plan} started />
    if (!plan) return null
    // The river already shows and starts this thread.
    if (links) return <ThreadLink plan={plan} />
    if (plan.status === 'draft' || plan.rows.length < 2) return <><PlanDecision plan={plan} /><PlanActivity plan={plan} /></>
    return look ? <PlanSteps plan={plan} /> : <ProgressCard plan={plan} />
  }
  const streaming = meta.streaming === true
  const text = streaming ? hideBrief(lane?.text ?? '') : m.content
  const claude = meta.engine === 'claude'
  const local = meta.engine === 'ollama'
  const name = local ? 'Ollama' : claude ? 'Claude' : 'Codex'
  const sameModel = !session.projectId && !!before && (look ? ['model'] : ['model', 'effort']).every((k) => before.meta?.[k] === meta[k])
  const threadPlan = session.projectId && isFinal && meta.planId ? plans.find((p) => p.id === meta.planId) : undefined
  return (
    <div className={`msg assistant-reply${streaming ? ' working' : ''}`}>
      {threadPlan && <ThreadLink plan={threadPlan} />}
      {meta.model && !sameModel && <div className="answer-header" title={look ? [meta.effort && `${EFFORT_LABEL[meta.effort as Effort] ?? meta.effort} effort`, meta.reason].filter(Boolean).join('\n') || undefined : meta.reason}>
        <span className="provider-symbol" style={{ color: engineColor(meta.engine) }}>
          {local ? <I n="cpu" s={18} /> : <ProviderLogo engine={claude ? 'claude' : 'codex'} size={look ? 16 : 20} />}
        </span>
        {!look && <strong>{name}</strong>}
        <ReplyModel model={meta.model} usage={streaming ? undefined : meta.usage} tip={streaming ? undefined : answeredTip(meta.answered, String(meta.engine))} />
        {!look && meta.effort && <EffortIcon effort={meta.effort} size={13} />}
      </div>}
      {!streaming && <SwapLine meta={meta} />}
      {!isFinal && lane && <StepsRow look={look} live={streaming} title={streaming ? 'Working on your request' : 'Activity'} events={lane.events.filter((e) => e.at >= m.createdAt && (!until || e.at < until) && (!meta.endedAt || e.at <= meta.endedAt))} answered={!!text} />}
      {text ? <Markdown text={text} reply /> : streaming ? null : meta.error ? null : meta.pictures || meta.pictureLimit ? null : <span style={{ color: 'var(--tx3)' }}>(no text)</span>}
      {Array.isArray(meta.pictures) && <div className="made-pictures">{(meta.pictures as string[]).map((p) => <SentImage key={p} path={p} />)}</div>}
      {meta.pictureLimit && <p className="answer-swap"><I n="warn" s={13} />Your ChatGPT plan has no pictures left for now{meta.pictureLimit.resetsAt ? `. More on ${new Date(meta.pictureLimit.resetsAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}` : ''}.</p>}
      {meta.error && meta.error !== text && !streaming && <div className="err-line"><span>{String(meta.error).slice(0, 400)}</span>{authError(meta.error) && <SignInButton engine={String(meta.engine ?? session.engine)} />}</div>}
      {meta.error && meta.error === text && !streaming && authError(meta.error) && <div className="err-line"><SignInButton engine={String(meta.engine ?? session.engine)} /></div>}
      {streaming && <ActivityLine events={(lane?.events ?? []).filter((e) => e.at >= m.createdAt)} engine={meta.engine} />}
      {!streaming && !!meta.leftOut && <p className="left-out">The first {meta.leftOut === 1 ? 'message' : `${meta.leftOut} messages`} of this chat did not fit, so this model has not read {meta.leftOut === 1 ? 'it' : 'them'}. <button type="button" onClick={() => set({ settingsOpen: true, settingsTab: 'local-models' })}>Let it read more</button></p>}
      {!streaming && text && <MsgActions text={m.content} session={session} m={m} look={look} />}
      <SecondOpinion m={m} session={session} />
      <Reactions m={m} session={session} align="start" />
    </div>
  )
}

function Remembered({ m, session }: { m: ChatMessage; session: Session }) {
  const { where, text, folder } = m.meta as { where: 'all' | 'here' | 'none'; text: string; folder: string | null }
  const move = (to: 'all' | 'here' | 'none') => void safe(api.call('moveRemembered', session.id, m.id, to))
  return <div className="kept-note" role="status">
    <I n="brain" s={14} />
    <span><b>{where === 'none' ? 'Not remembered' : where === 'all' ? 'Remembered in every chat' : `Remembered in ${folder ?? 'this chat'}`}</b> {text}</span>
    {where === 'none' ? <button type="button" onClick={() => move('all')}>Remember it</button> : <>
      <button type="button" onClick={() => move(where === 'all' ? 'here' : 'all')}>{where === 'all' ? `Only in ${folder ?? 'this chat'}` : 'Use in every chat'}</button>
      <button type="button" onClick={() => move('none')}>Forget</button>
    </>}
  </div>
}

function SelectionPopover({ session, container }: { session: Session; container: React.RefObject<HTMLDivElement | null> }) {
  const [pos, setPos] = useState<ReturnType<typeof picked>>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = container.current
    const bar = toolbar.current
    if (!el || !bar || !pos) return
    const place = () => {
      const bounds = el.getBoundingClientRect()
      const selection = pos.range.getBoundingClientRect()
      const zoom = bounds.width / el.offsetWidth || 1
      const center = (selection.left + selection.width / 2 - bounds.left) / zoom
      const above = (selection.top - bounds.top) / zoom - bar.offsetHeight - 6
      const below = (selection.bottom - bounds.top) / zoom + 6
      const x = Math.max(6, Math.min(center - bar.offsetWidth / 2, el.clientWidth - bar.offsetWidth - 6))
      const y = Math.max(6, Math.min(above >= 6 ? above : below, el.clientHeight - bar.offsetHeight - 6))
      bar.style.left = (x + el.scrollLeft) + 'px'
      bar.style.top = (y + el.scrollTop) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(bar)
    observer.observe(el)
    return () => observer.disconnect()
  }, [pos, container])
  useEffect(() => {
    const el = container.current
    if (!el) return
    const onUp = () => setTimeout(() => setPos(picked(el)), 0)
    // The mouse can be let go outside the chat, and Shift with the arrows changes a selection afterwards.
    const onOut = (e: MouseEvent) => { if (!el.contains(e.target as Node)) onUp() }
    const onDown = () => document.addEventListener('mouseup', onOut, { once: true })
    el.addEventListener('mouseup', onUp)
    const onChange = () => setPos((now) => now && (picked(el) ?? now))
    el.addEventListener('mousedown', onDown)
    document.addEventListener('selectionchange', onChange)
    return () => {
      el.removeEventListener('mousedown', onDown)
      el.removeEventListener('mouseup', onUp)
      document.removeEventListener('mouseup', onOut)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [container])
  useAway(!!pos, { el: () => toolbar.current, holds: (n) => !!toolbar.current?.contains(n), close: () => setPos(null) })
  if (!pos) return null
  const done = () => {
    window.getSelection()?.removeAllRanges()
    setPos(null)
  }
  return (
    <div ref={toolbar} className="selpop rise" role="toolbar" aria-label="Selection actions">
      <button type="button" onClick={() => { addQuote(session.id, pos.text); done() }}><I n="quote" s={15} />Reply</button>
      {!session.parentId && <button type="button" onClick={() => { void askInSideChat(session, pos.text); done() }}><I n="threads" s={15} />Ask in side chat</button>}
      <button type="button" aria-label="Save to memory" title="Save to memory" onClick={() => { openMemory(session.id, pos.text); done() }}><I n="brain" s={15} /></button>
      <button type="button" aria-label="Copy" title="Copy" onClick={() => { void navigator.clipboard.writeText(pos.exact); done() }}><I n="copy" s={15} /></button>
    </div>
  )
}

const PROJECT_STARTERS = [
  { label: 'Explore this project', icon: 'map', draft: 'Give me a tour of this project. Explain its structure and the best place to start.' },
  { label: 'Find the test commands', icon: 'terminal', draft: 'Find the test commands for this project and explain when to use each one.' }
]
const CHAT_STARTERS = [
  { label: 'Plan a task', icon: 'map', draft: 'Help me break this task into a plan: ' },
  { label: 'Explain code', icon: 'code', draft: 'Explain what this code does and point out any edge cases: ' }
]

function ChatStarters({ sessionId, project }: { sessionId: string; project: boolean }) {
  // What is already typed stays, after the starter.
  const start = (text: string) => {
    set((s) => {
      const typed = (s.drafts[sessionId] ?? '').trim()
      return typed.startsWith(text.trim()) ? {} : { drafts: { ...s.drafts, [sessionId]: !typed ? text : /\s$/.test(text) ? text + typed : `${text}\n\n${typed}` } }
    })
    document.getElementById('composer')?.focus()
  }
  return (
    <div className="chat-starters">
      {(project ? PROJECT_STARTERS : CHAT_STARTERS).map((starter) => (
        <button key={starter.label} type="button" className="btn" onClick={() => start(starter.draft)}><I n={starter.icon} s={15} />{starter.label}</button>
      ))}
    </div>
  )
}

export function ChatView({ session, compact, to }: { session: Session; compact?: boolean; to?: Destination }) {
  const sidebarHidden = useStore((s) => s.sidebarHidden)
  const loadedMessages = useStore((s) => s.messages[session.id])
  const messages = loadedMessages ?? []
  const plans = useStore((s) => s.plans[session.id]) ?? []
  const approvals = useStore((s) => s.approvals).filter((a) => a.sessionId === session.id)
  const project = useStore((s) => s.projects.find((p) => p.id === session.projectId))
  const pane = useStore((s) => s.pane)
  const settings = useStore((s) => s.settings)
  const mainLane = useStore((s) => s.lanes[laneKey(session.id, null)])
  const messageJump = useStore((s) => compact ? undefined : s.messageJump)
  const [foldedFor, setFoldedFor] = useState<string | null>(null)
  const canFold = !compact && !to && !project && messages.filter((m) => m.role === 'user').length > 1
  const folded = canFold && foldedFor === session.id
  const setFolded = (on: boolean) => setFoldedFor(on ? session.id : null)
  useEffect(() => {
    if (!canFold) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.key.toLowerCase() !== 'e' || e.repeat) return
      e.preventDefault()
      setFolded(!folded)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canFold, folded, session.id])
  const scroller = useRef<HTMLDivElement>(null)
  const browsing = useStore((s) => s.browsing)
  const filing = useStore((s) => s.filing) && !session.projectId
  const terming = useStore((s) => s.terming)
  const beside = browsing || filing || terming
  const isDiaChat = session.title.startsWith('Dia · ')
  const [showAll, setShowAll] = useState(false)
  const [away, setAway] = useState(false)
  const stick = useRef(true)
  const showStart = !compact && !to && loadedMessages?.length === 0 && session.status === 'idle' && approvals.length === 0
  const virtual = settings?.virtualization !== false && !showAll && messages.length > 60
  const shown = virtual ? messages.slice(-60) : messages
  // Outside the river a draft already carries its own Start button.
  const waiting = project && !compact ? needs({ projects: [project], sessions: [session], plans: { [session.id]: plans }, approvals }).filter((n) => n.plans.length && (to || n.approvals.length || n.plans[0]!.status !== 'draft')) : []
  const [allNeeds, setAllNeeds] = useState(false)
  const waitingFor = waiting.map((n) => n.key).join()
  const lastLen = (mainLane?.text.length ?? 0) + messages.length + approvals.length + (mainLane?.events.length ?? 0)
  const lastUserId = messages.findLast((m) => m.role === 'user')?.id
  const toLatest = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }
  useEffect(() => {
    if (!messages.length && !compact) void loadSessionData(session.id)
  }, [session.id])
  useLayoutEffect(() => {
    if (!showStart && stick.current && !messageJump) toLatest()
  }, [lastLen, waitingFor, session.id, showStart])
  useLayoutEffect(() => {
    if (lastUserId && settings?.scrollOnSend !== false) {
      stick.current = true
      if (!messageJump) toLatest()
    }
  }, [lastUserId])
  useLayoutEffect(() => {
    if (!messageJump) return
    if (virtual && !shown.some((m) => m.id === messageJump)) {
      setShowAll(true)
      return
    }
    const target = document.getElementById(`msg-${messageJump}`)
    if (scroller.current && target && scroller.current.contains(target)) {
      stick.current = false
      target.querySelector<HTMLElement>('.user-bubble-wrap')?.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'start', inline: 'nearest' })
    }
    set({ messageJump: undefined })
  }, [messageJump, virtual])
  useEffect(() => {
    const el = scroller.current
    if (!el || showStart) return
    const observer = new ResizeObserver(() => {
      if (stick.current) toLatest()
      setAway(el.scrollHeight - el.scrollTop - el.clientHeight >= 80)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [showStart])
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    setAway(!stick.current)
  }
  const busy = session.status !== 'idle' && session.status !== 'awaiting_approval'
  // A chat of its own, and its side chat. Projects and the river keep theirs.
  const look = !project && !to
  const strand = look && !compact && !showStart
  const running = busy || plans.some((p) => p.status === 'running')

  return (
    <div className={look ? `chat-look${compact ? ' side' : ''}` : undefined} style={{ flexGrow: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {strand && <Strand session={session} busy={running} state={approvals.length ? 'need' : running ? 'work' : 'ready'} />}
      {!compact && !to && (
        <header className="drag" style={{ height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: `0 10px 0 ${sidebarHidden ? 284 : 20}px` }}>
          {project ? (
            <>
              <ProjectIcon projectId={project.id} />
              <span style={{ fontWeight: 650, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={project.path}>{project.name}</span>
              <span className="nodrag"><ProjectMenu projectId={project.id} path={project.path} /></span>
              {plans.some((p) => p.status === 'running') && <span className="pill" style={{ height: 22 }}><span className="dot pulse" style={{ background: 'var(--ac)' }} />{plans.filter((p) => p.status === 'running').length} running</span>}
            </>
          ) : (
            <>
              <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{session.title}</span>
            </>
          )}
          <div style={{ flexGrow: 1 }} />
          {project && <button type="button" className="ib nodrag" title="River" aria-label="Open the river" onClick={() => void openRiver(project.id, getState().openPlanId)}><I n="river" s={17} /></button>}
          {canFold && <button type="button" className={`ib nodrag ${folded ? 'on' : ''}`} title={folded ? 'Show everything ⌘E' : 'Show only my questions ⌘E'} aria-label="Fold to questions" aria-pressed={folded} onClick={() => setFolded(!folded)}><I n="lines" s={16} /></button>}
          {project && <button className="ib nodrag" title="Shared memory" aria-label="Shared memory" onClick={() => openMemory(session.id)}><I n="brain" s={17} /></button>}
          {project && <button type="button" className="ib nodrag" title="Project settings" aria-label="Project settings" onClick={() => set({ projectSettings: project.id })}><I n="gear" s={16} /></button>}
          {(project || terming) && !isDiaChat && <button type="button" className={`ib nodrag ${terming ? 'on' : ''}`} title="Terminal ⌃`" aria-label="Terminal" aria-pressed={terming} onClick={() => set({ terming: !terming })}><I n="terminal" s={16} /></button>}
          <button className={`ib nodrag ${browsing && !filing && !terming ? 'on' : ''}`} title="Browser" aria-pressed={browsing && !filing && !terming} aria-label="Open browser" onClick={() => openBrowser()}><I n="browser" s={17} /></button>
          {!project && !isDiaChat && <button type="button" className={`ib nodrag ${filing ? 'on' : ''}`} title="Files" aria-label="Files" aria-pressed={filing} onClick={() => set({ filing: !filing })}><I n="folder" s={16} /></button>}
          <button type="button" className={`ib nodrag ${pane && !beside ? 'on' : ''}`} title="Workspace panel ⌘\\" aria-expanded={!!pane && !beside} aria-label="Toggle workspace panel" onClick={() => set({ browsing: false, filing: false, terming: false, pane: beside ? 'panel' : pane ? null : 'panel' })}><I n="pane" s={16} /></button>
        </header>
      )}
      <div className={`chat-body ${showStart ? 'chat-start scroll' : ''}`}>
        <div className="chat-history">
          <div ref={scroller} onScroll={onScroll} className="scroll transcript" tabIndex={showStart ? undefined : 0} role="region" aria-label={compact ? "Side chat messages" : "Chat messages"} style={{ position: 'relative', minHeight: 0, padding: compact ? '8px 14px 14px' : '8px 24px 24px', display: 'flex', justifyContent: 'center' }}>
            <div className="sr-only" role="status">{approvals.length ? 'Approval requested' : busy ? 'Working' : messages.length ? 'Conversation updated' : ''}</div>
            <SelectionPopover session={session} container={scroller} />
            <div className={strand ? 'strand' : undefined} style={{ width: '100%', maxWidth: 'var(--tw)', display: 'flex', flexDirection: 'column', gap: 16 }}>
              {showStart && (
                <div className="chat-welcome">
                  <I n="logo" s={60} />
                  <h1>{project ? `What should we do in ${project.name}?` : 'What should we work on?'}</h1>
                  <p>{project ? 'Ask about this project or start a task in its own thread.' : 'Ask a question, start a task, or paste a pull request link to review it.'}</p>
                </div>
              )}
              {messages.length === 0 && to && <div className="empty">Type a task to start.</div>}
              {messages.length === 0 && compact && <div className="empty">Ask about the quoted text without adding to the main chat.</div>}
              {virtual && <button type="button" className="btn gh" style={{ alignSelf: 'center' }} onClick={() => setShowAll(true)}>Show {messages.length - 60} earlier messages</button>}
              {folded && <Folded messages={messages} onOpen={(id) => { setFolded(false); set({ messageJump: id }) }} />}
              {!folded && shown.map((m, i) => <div key={m.id} id={`msg-${m.id}`} className="transcript-message"><MessageView m={m} session={session} plans={plans} until={shown[i + 1]?.createdAt} before={shown.slice(0, i).findLast((x) => x.role !== 'user' && x.meta?.model)} links={!!to} look={look} />{m.role === 'assistant' && !session.projectId && !session.parentId && !m.meta?.streaming && <ShowWorks session={session} id={m.id} fresh={!busy && !messages.slice(messages.indexOf(m) + 1).some((x) => x.role !== 'system')} />}</div>)}
              {waiting.length > 0 && <ThreadNeeds list={waiting} all={allNeeds} showAll={() => setAllNeeds(true)} />}
              {project && to && !busy && <RuleIdeas projectId={project.id} stamp={messages.length} one />}
              {!project && approvals.some((a) => a.subtaskId) && (
                <button type="button" className="btn" style={{ alignSelf: 'flex-start', color: 'var(--wn)' }} onClick={() => set({ pane: 'panel', openPlanId: approvals.find((a) => a.subtaskId)?.subtaskId?.split('/')[0] ?? null })}><I n="shield" />A step needs your input</button>
              )}
              {busy && !plans.some((p) => p.status === 'running') && !messages.some((x) => (x.meta as any)?.streaming) && <Typing since={session.updatedAt} />}
            </div>
          </div>
          {!showStart && away && <button type="button" className="btn jump-bottom" onClick={() => {
            scroller.current?.focus({ preventScroll: true })
            stick.current = true
            toLatest()
            setAway(false)
          }}><I n="down" s={15} />Jump to latest</button>}
        </div>
        <Composer key={session.id} session={session} compact={compact} to={to} />
        {showStart && project && <ChatStarters sessionId={session.id} project />}
      </div>
    </div>
  )
}

export function Home() {
  const project = useStore((s) => s.projects.find((p) => p.id === s.currentProjectId))
  const sessions = useStore((s) => s.sessions).filter((s) => !s.parentId && s.projectId === (project?.id ?? null))
  const plansBySession = useStore((s) => s.plans)
  const recent = useMemo(() => sessions.slice(0, 12), [sessions])
  const [external, setExternal] = useState<Awaited<ReturnType<typeof api.call<'externalSessions'>>>>([])
  useEffect(() => {
    void api.call('externalSessions', project?.id ?? null).then(setExternal).catch(() => setExternal([]))
  }, [project?.id])
  return (
    <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
      <header className="drag" style={{ height: 48, flexShrink: 0 }} />
      <div className="scroll" style={{ flexGrow: 1, display: 'flex', justifyContent: 'center', padding: 24 }}>
        <div style={{ width: '100%', maxWidth: 'var(--tw)', marginTop: '10vh' }}>
          <div style={{ fontSize: 22, fontWeight: 650 }}>{project ? project.name : 'Thunder'}</div>
          <div style={{ color: 'var(--tx3)', fontSize: 13, marginBottom: 18 }} className="mono">{project ? project.path.replace(/^\/Users\/[^/]+/, '~') : 'Chats without a project run in your home folder.'}</div>
          <button type="button" className="btn pr" onClick={() => void newChat(project?.id ?? null)}><I n="plus" />New chat</button>
          <div style={{ marginTop: 26 }}>
            {recent.map((s) => (
              <button key={s.id} type="button" className="row" style={{ width: '100%', border: 0, borderBottom: '1px solid var(--ln)', background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => void openSession(s.id)}>
                <span className="dot" style={{ background: engineColor(s.engine) }} />
                <span style={{ flexGrow: 1 }}>{s.title}</span>
                <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{(plansBySession[s.id] ?? []).length ? 'plan · ' : ''}{new Date(s.updatedAt).toLocaleDateString()}</span>
              </button>
            ))}
          </div>
          {external.length > 0 && (
            <div style={{ marginTop: 28 }}>
              <div className="lbl" style={{ marginBottom: 4 }}>Earlier in Claude Code and Codex</div>
              {external.slice(0, 15).map((e) => (
                <button key={e.nativeId} type="button" className="row" title="Continue this session in Thunder" style={{ width: '100%', border: 0, borderBottom: '1px solid var(--ln)', background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={async () => { const s = await safe(api.call('importSession', { engine: e.engine, nativeId: e.nativeId, title: e.title }, project?.id ?? null)); if (s) await openSession(s.id) }}>
                  <span className="dot" style={{ background: engineColor(e.engine) }} />
                  <span style={{ flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</span>
                  <span style={{ color: 'var(--tx3)', fontSize: 12 }}>{e.engine === 'claude' ? 'Claude Code' : 'Codex'} · {new Date(e.updatedAt).toLocaleDateString()}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function SentImage({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { void api.call('thumbUrl', path).then(setUrl).catch(() => {}) }, [path])
  return url ? <img className="sent-img" src={url} alt={path.split('/').pop()} title={path} onClick={() => openFile(path)} /> : null
}

function ThreadLink({ plan, started }: { plan: Plan; started?: boolean }) {
  const { bind, card } = useSteps(plan)
  const live = working(plan)
  return <>
    <button type="button" className="thread-link" title={live ? undefined : `Open “${plan.title}”`} {...bind} onClick={() => set({ openPlanId: plan.id, pane: 'panel', browsing: false })}>
      <span aria-hidden="true">↳</span>
      <span className="dot" style={{ background: threadColor(plan), width: 6, height: 6 }} />
      <span className="tt">{started ? `Started thread · ${plan.title}` : plan.title}</span>
      {live && <WorkDots />}
    </button>
    {card}
  </>
}

function ProjectMenu({ projectId, path }: { projectId: string; path: string }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  const act = (f: () => void) => () => { setOpen(false); f() }
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" title="Project menu" aria-label="Project menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><I n="dots" s={16} /></button>
      {open && <div className="pop rise" role="menu" style={{ top: 32, left: 0 }}>
        <button type="button" role="menuitem" onClick={act(() => set({ projectSettings: projectId }))}><I n="gear" s={14} />Project settings</button>
        <button type="button" role="menuitem" onClick={act(() => void api.call('revealPath', path))}><I n="folder" s={14} />Show in Finder</button>
        <button type="button" role="menuitem" onClick={act(() => void api.call('openTerminalAt', path))}><I n="terminal" s={14} />Open in Terminal</button>
        <button type="button" role="menuitem" onClick={act(() => { void api.call('copyText', path); toast('Path copied') })}><I n="copy" s={14} />Copy path</button>
      </div>}
    </span>
  )
}

export function StepStatus({ status }: { status: string }) {
  if (status === 'done') return <span role="img" className="pc-ic done" aria-label="Done"><I n="check" s={11} w={3} /></span>
  if (status === 'running') return <span role="img" className="pc-ic spin" aria-label="Running" />
  if (status === 'failed' || status === 'blocked') return <span role="img" className="pc-ic fail" aria-label={status === 'blocked' ? 'Blocked' : 'Failed'}><I n="x" s={11} w={3} /></span>
  if (status === 'skipped') return <span role="img" className="pc-ic skip" aria-label="Skipped" />
  return <span role="img" className="pc-ic wait" aria-label="Queued" />
}

function ProgressCard({ plan }: { plan: Plan }) {
  const [more, setMore] = useState(false)
  const rows = plan.rows
  const firstOpen = rows.findIndex((r) => r.status !== 'done' && r.status !== 'skipped')
  const start = more ? 0 : Math.max(0, Math.min(firstOpen < 0 ? rows.length - 5 : firstOpen - 1, rows.length - 5))
  const shown = more ? rows : rows.slice(start, start + 5)
  const hidden = rows.length - shown.length
  return (
    <div className={`progress-card rise${plan.status === 'running' ? ' live' : ''}`}>
      <button type="button" className="pc-head" onClick={() => set({ openPlanId: plan.id, pane: 'panel' })} title="Open plan details">
        <span className={`dot${plan.status === 'running' ? ' pulse' : ''}`} style={{ background: plan.status === 'done' ? 'var(--ok)' : plan.status === 'running' ? 'var(--ac)' : plan.status === 'paused' ? 'var(--wn)' : 'var(--bd)' }} />
        <span className="pc-title">{plan.title}</span>
        <span className="pc-count">{plan.status === 'paused' && 'Review wave · '}{rows.filter((r) => r.status === 'done').length}/{rows.filter((r) => r.status !== 'skipped').length}</span>
      </button>
      <ul className="pc-list">
        {shown.map((r) => {
          const spend = totalTokens(r) ? spendOf(r.assignment.model, r.usage!) : null
          const model = modelInfo(r.assignment.model)
          return (
            <li key={r.id} className={`pc-row ${r.status}`} title={`${r.title}\n${model?.label ?? r.assignment.model} · ${r.assignment.effort} effort${spend ? ` · ${dollars(spend)}\n${spendTip(spend)}` : ''}${r.assignment.reason ? `\n${r.assignment.reason}` : ''}`}>
              <StepStatus status={r.waitReason ? 'pending' : r.status} />
              <span className="pc-text">{r.title}</span>
              <span className="pc-model"><span className="dot" style={{ background: engineColor(model?.engine ?? r.assignment.engine), width: 6, height: 6 }} />{model?.label.replace(/^GPT-/, '').replace(/ \d+(\.\d+)?$/, '') ?? r.assignment.model}</span>
              <EffortIcon effort={r.assignment.effort} size={12} />
            </li>
          )
        })}
      </ul>
      {(hidden > 0 || more) && <button type="button" className="pc-more" onClick={() => setMore(!more)}>{more ? 'Show less' : `Show ${hidden} more`}</button>}
    </div>
  )
}

const EMOJI = ['👍', '❤️', '😂', '🎉', '👋', '🔥', '👀', '🔍', '🛠️', '✅', '🙏']

function ReactButton({ m, session }: { m: ChatMessage; session: Session }) {
  const [open, setOpen] = useState(false)
  const ref = usePopover(open, setOpen)
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} style={{ position: 'relative' }}>
      <button type="button" className="ib" style={{ height: 28, minWidth: 28 }} title="React" aria-label="Add reaction" aria-expanded={open} onClick={() => setOpen(!open)}><I n="smile" s={14} /></button>
      {open && <div className="pop rise emoji-pop" role="menu" style={{ bottom: 32, left: 0 }}>{EMOJI.map((e) => <button key={e} type="button" role="menuitem" aria-label={`React ${e}`} onClick={() => { setOpen(false); void api.call('react', session.id, m.id, e) }}>{e}</button>)}</div>}
    </span>
  )
}

function UserTools({ m, session, onEdit }: { m: ChatMessage; session: Session; onEdit?: () => void }) {
  const [rewind, setRewind] = useState(false)
  return (
    <div className="user-tools">
      {session.projectId && <ReactButton m={m} session={session} />}
      {onEdit && <button type="button" className="ib" style={{ height: 28, minWidth: 28 }} title={session.status === 'idle' ? 'Edit and send again' : 'Edit when the reply is done'} aria-label="Edit message" disabled={session.status !== 'idle'} onClick={onEdit}><I n="edit" s={14} /></button>}
      <button type="button" className="ib" style={{ height: 28, minWidth: 28 }} title="Reply" aria-label="Reply" onClick={() => addQuote(session.id, m.content.slice(0, 600))}><I n="reply" s={14} /></button>
      {onEdit && <button type="button" className="ib" style={{ height: 28, minWidth: 28 }} title={session.status === 'idle' ? 'Rewind to here' : 'Rewind when the reply is done'} aria-label="Rewind to here" disabled={session.status !== 'idle'} onClick={() => setRewind(true)}><I n="history" s={14} /></button>}
      <CopyMessage text={m.content} label="Copy message" />
      {rewind && <RewindDialog m={m} session={session} close={() => setRewind(false)} />}
    </div>
  )
}

function Reactions({ m, session, align }: { m: ChatMessage; session: Session; align: 'start' | 'end' }) {
  const r = ((m.meta as any)?.reactions ?? {}) as Record<string, string[]>
  const list = Object.entries(r).filter(([, who]) => who.length)
  if (!list.length) return null
  return (
    <div className="reactions" style={{ justifyContent: align === 'end' ? 'flex-end' : 'flex-start' }}>
      {list.map(([e, who]) => <button key={e} type="button" className={`rx ${who.includes('you') ? 'mine' : ''}`} title={who.map((w) => (w === 'ai' ? 'Thunder' : 'You')).join(', ')} onClick={() => void api.call('react', session.id, m.id, e)}>{e} <span>{who.length}</span></button>)}
      <ReactButton m={m} session={session} />
    </div>
  )
}

function Typing({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const sec = Math.max(0, Math.round((now - since) / 1000))
  return <div className="typing" role="status" aria-live="off"><span className="dots"><i /><i /><i /></span>Working {sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`}</div>
}
