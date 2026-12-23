import { describeView, holdReason, holdWords, parseSteps, type DiaHoldReason, type DiaStep, type DiaView } from '../../shared/dia-guard'
import { HandError, type Hand } from './hand'
import type { Pilot } from './pilot'

export type DriverState =
  | { phase: 'looking' | 'thinking' | 'taken'; app?: string }
  | { phase: 'acting'; say: string; app: string; x?: number; y?: number; box?: { x: number; y: number; w: number; h: number } }
  | { phase: 'hold'; reason: DiaHoldReason; title: string; say: string; app: string; x?: number; y?: number }
  | { phase: 'ask' | 'done' | 'error' | 'stopped'; say: string }

export interface DiaNote { title: string; text: string; daily?: boolean; frame: { x: number; y: number; w: number; h: number } }
export interface DiaInk { shape: 'circle' | 'underline' | 'arrow' | 'box'; label: string; x: number; y: number; w: number; h: number }
export interface DriverDeps {
  hand: Hand
  pilot: Pilot
  openApp: (name: string, signal: AbortSignal) => Promise<boolean>
  capture: (view: DiaView) => Promise<string | null>
  approve: (state: Extract<DriverState, { phase: 'hold' }>, signal: AbortSignal) => Promise<boolean>
  answer: (question: string, signal: AbortSignal) => Promise<string>
  onState: (state: DriverState) => void
  onNote?: (note: DiaNote) => void
  onDraw?: (ink: DiaInk) => void
  background?: (task: string) => boolean
  // What the user said or typed since the last call, while Dia was working.
  heard?: () => string[]
  glide?: number
  trace?: (kind: string, detail: string) => void
}
export interface DriverResult { ok: boolean; say: string; steps: { app: string; say: string; held?: boolean }[]; turns: number }

const MAX_TURNS = 40
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(Error('Stopped.'))
    const stop = () => { clearTimeout(timer); reject(Error('Stopped.')) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
const signature = (v: DiaView) => JSON.stringify([v.app, v.title, v.controls.map((c) => [c.role, c.name, c.value, c.selected, c.focused]), v.text])

export async function drive(task: string, deps: DriverDeps, signal: AbortSignal): Promise<DriverResult> {
  const { hand, pilot } = deps
  const steps: DriverResult['steps'] = []
  const notes: string[] = []
  let turns = 0
  let before = ''
  let acted = false
  let lastClick = ''
  let typedInto: string | undefined
  let pictures = false
  const finish = (phase: 'done' | 'error' | 'stopped', say: string): DriverResult => {
    deps.onState({ phase, say })
    return { ok: phase === 'done', say, steps, turns }
  }
  const handsOff = async () => {
    deps.onState({ phase: 'taken' })
    let last = await hand.pointer()
    for (let still = 0; still < 4;) {
      await sleep(300, signal)
      const now = await hand.pointer()
      still = Math.hypot(now.x - last.x, now.y - last.y) < 4 ? still + 1 : 0
      last = now
    }
    notes.push('The user used the mouse. Look again before going on, and keep what they changed.')
  }
  const listen = () => {
    const said = deps.heard?.() ?? []
    for (const text of said) notes.push(`The user now says: ${text}\nThat adds to or corrects the task. It wins over what came before.`)
    return said.length > 0
  }
  const stop = () => hand.stop()
  signal.addEventListener('abort', stop, { once: true })
  try {
    while (turns < MAX_TURNS) {
      signal.throwIfAborted()
      listen()
      deps.onState({ phase: 'looking' })
      let view = await hand.look()
      for (let i = 0; acted && i < 4 && signature(view) === before; i++) {
        await sleep(150, signal)
        view = await hand.look()
      }
      const now = signature(view)
      if (acted && now === before) notes.push('Nothing changed on the list after that.')
      before = now
      const thin = view.controls.filter((c) => !/^(Close|Minimise|Zoom) window$|^Full screen$/.test(c.name)).length < 8
      const image = thin || pictures ? await deps.capture(view) : null
      pictures = false
      deps.onState({ phase: 'thinking', app: view.app })
      const said = notes.splice(0).join('\n')
      const text = `${turns ? `${said || 'Done.'}\nThe window now:` : `Task: ${task}\nThe window now:`}\n${describeView(view, !!image)}`
      const raw = await pilot.turn({ text, images: image ? [image] : [], signal })
      turns++
      deps.trace?.('sent', text)
      deps.trace?.('got', raw)
      signal.throwIfAborted()
      let plan: DiaStep[]
      try { plan = parseSteps(raw) } catch (e) {
        if (turns > 2 && !acted) throw e
        notes.push(`${(e as Error).message} Reply with the JSON only.`)
        acted = false
        continue
      }
      acted = false
      const resting = await hand.pointer()
      for (const step of plan) {
        signal.throwIfAborted()
        if (listen()) break
        const pointer = await hand.pointer()
        if (Math.hypot(pointer.x - resting.x, pointer.y - resting.y) > 8) { await handsOff(); break }
        if (step.do === 'note') {
          // An empty or one-word note is a placeholder, written before she has read anything.
          if (!step.text || step.text.replace(/[^\p{L}\p{N}]/gu, '').length < 8) { notes.push('That note was empty, so it was not shown. First find what belongs in it, then pin it once, complete.'); break }
          deps.onNote?.({ title: step.name ?? '', text: step.text, frame: view.frame })
          steps.push({ app: view.app, say: step.say || 'Left a note' })
          notes.push('The note is showing beside the window.')
          continue
        }
        if (step.do === 'background') {
          if (!step.text || !deps.background?.(step.text)) { notes.push('That could not start in the background.'); break }
          steps.push({ app: 'Thunder', say: step.say || 'Started a background task' })
          notes.push('That is now running in the background. The user can see it. Do not wait for it.')
          continue
        }
        if (step.do === 'done') return finish('done', step.say || 'Done.')
        if (step.do === 'ask') {
          const question = step.say || step.text || 'What should Dia do?'
          deps.onState({ phase: 'ask', say: question })
          notes.push(`You asked: ${question}\nThe user says: ${await deps.answer(question, signal)}`)
          break
        }
        if (step.do === 'wait') { if (!acted) await sleep(900, signal); break }
        let control = view.controls.find((c) => c.id === step.id)
        if (step.id !== undefined && !control) { notes.push(`There is no control ${step.id}.`); break }
        const say = step.say || step.name || step.do
        try {
          if (step.do === 'app') {
            deps.onState({ phase: 'acting', say: say || `Opening ${step.text}`, app: view.app })
            if (!step.text || !(await deps.openApp(step.text, signal))) { notes.push(`There is no app called ${step.text}.`); break }
            steps.push({ app: step.text, say })
            await sleep(500, signal)
            acted = true
            break
          }
          const at = (x?: number, y?: number) =>
            x === undefined || y === undefined ? {} : { x: view.frame.x + view.frame.w * Math.min(Math.max(x, 0), 1), y: view.frame.y + view.frame.h * Math.min(Math.max(y, 0), 1) }
          if (step.do === 'draw') {
            const shape = (['circle', 'underline', 'arrow', 'box'] as const).find((s) => s === step.text) ?? 'circle'
            const from = at(step.x, step.y), to = at(step.x2, step.y2)
            const place = control ?? (from.x === undefined || from.y === undefined ? undefined
              : to.x === undefined || to.y === undefined ? { x: from.x - 40, y: from.y - 18, w: 80, h: 36 }
                : { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) })
            if (!place || place.w < 1) { notes.push('That is not on screen, so it cannot be marked. Scroll to it first.'); break }
            deps.onDraw?.({ shape, label: say, x: place.x, y: place.y, w: place.w, h: place.h })
            steps.push({ app: view.app, say: `Marked ${control?.name || say}` })
            notes.push('The mark is showing.')
            continue
          }
          let spot = control ? { target: control.id } : at(step.x, step.y)
          const find = () => (control || step.x !== undefined ? hand.locate(spot) : Promise.resolve({} as Awaited<ReturnType<Hand['locate']>>))
          const place = await find().catch(async (e) => {
            // Apps rebuild their controls as they load. Find the same one again before asking the model.
            if (!(e instanceof HandError) || e.code !== 'moved' || !control) throw e
            const old = control
            const fresh = await hand.look()
            const same = fresh.controls.filter((c) => c.role === old.role && c.name === old.name)
            if (fresh.pid !== view.pid || same.length !== 1) throw e
            view = fresh
            control = same[0]
            spot = { target: control.id }
            return find()
          })
          const named = control ? step : { ...step, name: [step.name, place.at?.name].filter(Boolean).join(' ').slice(0, 60) || undefined }
          const focus = place.focus ?? (step.do === 'key' ? (await hand.locate({})).focus : undefined)
          const live = step.do === 'key' && focus?.role
            ? { ...view, controls: [...view.controls.map((c) => ({ ...c, focused: false })), { id: -1, role: focus.role, name: focus.name ?? '', focused: true, x: 0, y: 0, w: 0, h: 0 }] }
            : view
          const reason = holdReason(named, live, typedInto)
          let held = false
          if (reason) {
            const target = step.do === 'key' ? `Press ${step.text}` : step.do === 'menu' ? step.text?.split('>').pop()?.trim() : control?.name || named.name
            const state = { phase: 'hold' as const, reason, title: `Shall I ${holdWords[reason]}?`, say: target ? `${target} in ${view.app}` : say, app: view.app, x: place.x, y: place.y }
            deps.onState(state)
            if (!(await deps.approve(state, signal))) {
              signal.throwIfAborted()
              if (listen()) { notes.push(`The user did not agree to "${target ?? say}" yet.`); break }
              return finish('stopped', 'Not done. Everything before that step stays as it is.')
            }
            held = true
            signal.throwIfAborted()
            if (control) {
              const again = await hand.locate(spot)
              if ((again.target?.name ?? '') !== (place.target?.name ?? '')) { notes.push('The window changed while the user decided. Look again.'); break }
            }
          }
          deps.onState({ phase: 'acting', say, app: view.app, x: place.x, y: place.y, box: control && { x: control.x, y: control.y, w: control.w, h: control.h } })
          if (place.x !== undefined && deps.glide) await sleep(deps.glide, signal)
          const key = `${control?.role}:${control?.name}:${step.do}`
          const did = await hand.act({
            kind: step.do, ...spot, text: step.text, replace: step.replace,
            ...(step.do === 'drag' ? ((end) => ({ x2: end.x, y2: end.y }))(at(step.x2, step.y2)) : {}),
            real: key === lastClick
          })
          deps.trace?.('did', `${key} ${did.how ?? ''}`)
          if (step.do === 'click') lastClick = key
          else lastClick = ''
          typedInto = step.do === 'type' ? `${control?.role ?? ''} ${control?.name ?? step.name ?? ''}` : step.do === 'key' ? typedInto : undefined
          steps.push({ app: view.app, say, ...(held ? { held } : {}) })
          acted = true
          await sleep(step.do === 'type' ? 40 : 110, signal)
        } catch (e) {
          if (signal.aborted) throw e
          if (!(e instanceof HandError)) throw e
          if (e.code === 'access' || e.code === 'error') throw e
          if (e.code === 'taken') { await handsOff(); break }
          if (e.code === 'password') {
            const question = 'Please type your password yourself, then tell me to go on.'
            deps.onState({ phase: 'ask', say: question })
            notes.push(`That is a password field. The user was asked to type it and says: ${await deps.answer(question, signal)}`)
            break
          }
          deps.trace?.('failed', `${say}: ${e.code} ${e.message}`)
          notes.push(`"${say}" did not work: ${e.message}`)
          pictures = ['covered', 'moved', 'target'].includes(e.code)
          break
        }
      }
    }
    return finish('error', 'This is taking too many steps, so I stopped. Tell me what to do next.')
  } catch (e) {
    if (signal.aborted) return finish('stopped', 'Stopped.')
    return finish('error', (e as Error).message)
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
