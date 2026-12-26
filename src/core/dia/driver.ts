import { changes, describeView, holdReason, holdWords, parseSteps, warning, type DiaControl, type DiaHoldReason, type DiaStep, type DiaView } from '../../shared/dia-guard'
import { HandError, type Hand } from './hand'
import type { Pilot } from './pilot'
import { bare, FORGET, opening, signature, type Head } from './ready'
import { offLimits } from '../../shared/dia-light'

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
  // False when the user turned off being asked. Passwords and money still stay with the user.
  asks?: () => boolean
  capture: (view: DiaView) => Promise<string | null>
  approve: (state: Extract<DriverState, { phase: 'hold' }>, signal: AbortSignal) => Promise<boolean>
  answer: (question: string, signal: AbortSignal) => Promise<string>
  onState: (state: DriverState) => void
  onNote?: (note: DiaNote) => void
  onDraw?: (ink: DiaInk) => void
  background?: (task: string) => boolean
  // What she worked out while the user was still talking.
  head?: Head
  // What happened before this task, for a session that did not see it.
  past?: string
  // What the user said or typed since the last call, while Dia was working.
  heard?: () => string[]
  glide?: number
  // How long one answer from the model may take.
  patience?: number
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
const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const small = new Set(['a', 'an', 'the', 'for', 'of', 'to', 'in', 'on', 'is', 'and', 'with', 'my', 'your'])
// Whole words, so "Invoice 31" is not "Invoice 317".
const wordsOf = (s: string) => [...new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
const linesOf = (v: DiaView) => [...v.controls.flatMap((c) => [c.name, c.value ?? '']), ...v.text].filter(Boolean)
// Wi-Fi and wifi, or e-mail and email, are the same word.
const joined = (s: string) => s.replace(/(?<=\p{L})[-‐‑'’](?=\p{L})/gu, '')
const hits = (line: string, words: string[]) => { const has = new Set([...wordsOf(line), ...wordsOf(joined(line))]); return words.filter((w) => has.has(joined(w)) || wordsOf(w).every((x) => has.has(x))).length }
const same = (a: DiaView, b: DiaView, touched: Set<number>) => a.pid === b.pid && a.title === b.title && a.controls.length === b.controls.length
  && a.controls.every((c, i) => { const d = b.controls[i]; return c.role === d.role && c.name === d.name && (touched.has(c.id) || c.value === d.value) })

export async function drive(task: string, deps: DriverDeps, signal: AbortSignal): Promise<DriverResult> {
  const { hand, pilot } = deps
  const steps: DriverResult['steps'] = []
  const notes: string[] = []
  let turns = 0
  let before = ''
  let acted = false
  let lastClick = ''
  let lastDid = ''
  let typedInto: string | undefined
  let pictures = false
  let taken = 0
  let lastShot: string | null = null
  let clicked = false
  let pressed: DiaControl | undefined
  let searched = false
  // What she last typed, so a question about running it can show it.
  let line = ''
  let typed = new Set<number>()
  let rest: { plan: DiaStep[]; view: DiaView; touched: Set<number> } | undefined
  let seen: DiaView | undefined
  let working: number | undefined
  let trouble = 0
  const tried = new Map<string, number>()
  // An app that is busy for a moment should not end the task.
  const look = async (pid?: number): Promise<DiaView> => {
    try { return await hand.look(pid) } catch (e) {
      if (signal.aborted || !(e instanceof HandError) || e.code !== 'error' || ++trouble > 2) throw e
      await sleep(600, signal)
      return hand.look(pid)
    }
  }
  const think = async (text: string, images: string[]): Promise<string> => {
    for (let again = false; ; again = true) {
      const late = AbortSignal.timeout(deps.patience ?? 45_000)
      try { return await pilot.turn({ text, images, signal: AbortSignal.any([signal, late]) }) } catch (e) {
        if (signal.aborted || !late.aborted) throw e
        if (again) throw Error('The model is not answering. Try again in a moment.')
      }
    }
  }
  const finish = (phase: 'done' | 'error' | 'stopped', say: string): DriverResult => {
    deps.onState({ phase, say })
    return { ok: phase === 'done', say, steps, turns }
  }
  const handsOff = async () => {
    deps.onState({ phase: 'taken' })
    let last = await hand.pointer()
    // Each time the user comes back to the mouse, give them longer before going on.
    const calm = Math.min(4 * 2 ** taken++, 30)
    for (let still = 0; still < calm;) {
      await sleep(300, signal)
      const now = await hand.pointer()
      still = Math.hypot(now.x - last.x, now.y - last.y) < 4 ? still + 1 : 0
      last = now
    }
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
      const added = listen()
      deps.onState({ phase: 'looking' })
      // The user may open an app she must not see while she works in another. Her own steps leading there end the task.
      let view = await look().catch((e) => {
        if (working === undefined || acted || !(e instanceof HandError) || e.code !== 'blocked') throw e
        return hand.look(working)
      })
      if (working !== undefined && view.pid !== working && !acted) {
        // The user went to another app while she was thinking. Her task stays where it was.
        const other = view.app
        const mine = await hand.look(working).catch(() => undefined)
        if (mine) { view = mine; notes.push(`The user is now in ${other}. Your task is still in ${mine.app}, so go on there.`) }
      }
      // A picture costs more than the whole list, so it goes along only when the list says almost nothing, or when she asks.
      const thin = bare(view)
      // Her own typing always shows. After a click, wait for something the click did.
      const idle = (v: DiaView) => signature(v) === before || !!seen && clicked && same(seen, v, typed) && seen.text.join() === v.text.join() && seen.controls.every((c, i) => c.selected === v.controls[i].selected)
      for (let i = 0; acted && !thin && i < 6 && idle(view); i++) {
        await sleep(150, signal)
        view = await look(view.pid)
      }
      working = view.pid
      const now = signature(view)
      const shot = thin || pictures ? await deps.capture(view) : null
      pictures = false
      const nothing = acted && idle(view) && !(thin && shot !== lastShot)
      if (thin) lastShot = shot
      if (seen && acted && now !== before) {
        const same = pressed && view.controls[pressed.id - 1]
        const renamed = pressed && same && same.role === pressed.role && same.name !== pressed.name && Math.abs(same.y - pressed.y) < 6 && Math.abs(same.x - pressed.x) < 6
        const effect = pressed && !nothing ? (renamed ? `"${pressed.name}" worked: it now reads "${same.name}".` : `"${pressed.name}" had an effect.`) : ''
        notes.push(effect, changes(seen, view))
      }
      if (nothing) {
        const count = (tried.get(lastDid) ?? 0) + 1
        tried.set(lastDid, count)
        notes.push(count > 1 ? `Your last click or key has had no effect that shows. You have now tried it ${count} times. Do it another way, or use ask to tell the user what is in the way.`
          : 'Your last click or key has shown no effect yet. If the app may still be working on it, wait before trying again.')
      }
      before = now
      // The user only borrowed the mouse and the window is as it was: pick up where she stopped, without asking the model again.
      const again = rest && !added && same(rest.view, view, rest.touched) ? rest.plan : undefined
      if (rest && !again) notes.push('The user used the Mac for a moment and the window changed. Keep what they changed.')
      rest = undefined
      const image = again ? null : shot
      deps.onState({ phase: 'thinking', app: view.app })
      let plan: DiaStep[]
      if (again) plan = again
      else {
        const said = notes.splice(0).filter(Boolean).join('\n')
        const early = turns || image || added ? undefined : await deps.head?.reply(view, signal)
        const text = early !== undefined ? '(ready before the sentence ended)' : turns ? `${said || 'Done.'}\nThe window now:\n${describeView(view, !!image, seen)}`
          : (deps.head?.forget() ? FORGET : '') + opening(task, view, !!image, deps.past)
        const raw = early ?? await think(text, image ? [image] : [])
        seen = view
        turns++
        deps.trace?.('sent', text)
        deps.trace?.('got', raw)
        signal.throwIfAborted()
        try { plan = parseSteps(raw) } catch (e) {
          if (turns > 2 && !acted) throw e
          notes.push(`${(e as Error).message} Reply with the JSON only.`)
          acted = false
          continue
        }
      }
      acted = false
      clicked = false
      pressed = undefined
      typed = new Set()
      const touched = new Set<number>()
      const resting = await hand.pointer()
      let at = 0
      for (const step of plan) {
        signal.throwIfAborted()
        if (listen()) break
        const pointer = await hand.pointer()
        if (Math.hypot(pointer.x - resting.x, pointer.y - resting.y) > 8) { await handsOff(); rest = { plan: plan.slice(at), view, touched }; break }
        if (step.do === 'note') {
          // An empty or one-word note is a placeholder, written before she has read anything.
          if (!step.text || step.text.replace(/[^\p{L}\p{N}]/gu, '').length < 8) { notes.push('That note was empty, so it was not shown. First find what belongs in it, then pin it once, complete.'); break }
          deps.onNote?.({ title: step.name ?? '', text: step.text, frame: view.frame })
          steps.push({ app: view.app, say: step.say || 'Left a note' })
          notes.push('The note is showing beside the window.')
          at++
          continue
        }
        if (step.do === 'background') {
          if (!step.text || !deps.background?.(step.text)) { notes.push('That could not start in the background.'); break }
          steps.push({ app: 'Thunder', say: step.say || 'Started a background task' })
          notes.push('That is now running in the background. The user can see it. Do not wait for it.')
          at++
          continue
        }
        // Saying something is not there counts only after looking past what is showing.
        if ((step.do === 'done' || step.do === 'ask') && !searched && /\b(can(no|['’])t|could ?n['’]?t|could not|unable to|do(es)? ?n['’]?t) (see|find|determine|locate|tell|show|list|have|appear)\b|\b(not|isn['’]t|aren['’]t) (shown|visible|listed|on (this|the) (page|screen|list))\b/i.test(step.say ?? step.text ?? '')) {
          searched = true
          notes.push('Part of the window may be out of view. Use find with one or two words likely to be written there before saying it is not there. If the window cannot scroll, answer again.')
          at++
          break
        }
        if (step.do === 'done') {
          // Written before she could see what her steps did, so it is only a hope. Look first.
          if (acted) { notes.push('You said done before seeing the result. Check the window now: finish only if it shows the task worked.'); at++; break }
          return finish('done', step.say || 'Done.')
        }
        if (step.do === 'ask') {
          const question = step.say || step.text || 'What should Dia do?'
          deps.onState({ phase: 'ask', say: question })
          notes.push(`You asked: ${question}\nThe user says: ${await deps.answer(question, signal)}`)
          break
        }
        if (step.do === 'look') { pictures = true; notes.push('The picture is attached.'); at++; break }
        if (step.do === 'wait') {
          at++
          const from = acted ? undefined : signature(view)
          for (let i = 0; i < 40; i++) {
            await sleep(300, signal)
            if (deps.heard && listen()) break
            const next = signature(await look(view.pid))
            if (from !== undefined ? next !== from : i >= 1) break
          }
          acted = false
          break
        }
        if (step.do === 'find') {
          searched = true
          const words = step.text?.trim()
          if (!words) { notes.push('find needs the words to look for in text.'); break }
          deps.onState({ phase: 'acting', say: step.say || `Looking for ${words}`, app: view.app })
          const target = view.controls.find((c) => c.id === step.id && !c.off)
          const spot = target ? { x: target.x + target.w / 2, y: target.y + target.h / 2 } : {}
          const wanted = [...new Set(words.toLowerCase().split(/\s+/).filter((w) => wordsOf(w).length))].filter((w, _, all) => all.length === 1 || !small.has(w))
          const close = new Map<string, number>()
          const shows = (v: DiaView) => {
            let whole = false
            for (const l of linesOf(v)) {
              const n = hits(l, wanted)
              if (n && n === wanted.length) whole = true
              else if (n) close.set(l.slice(0, 200), n)
            }
            return whole
          }
          let found = shows(view), now = view
          let heading = 'down'
          for (const way of ['down', 'up']) {
            if (!found) heading = way
            let still = 0
            for (let i = 0; !found && still < 2 && i < 60; i++) {
              const was = signature(now)
              await hand.act({ kind: 'scroll', ...spot, text: `${way} ${way === 'down' ? 12 : 14}` })
              signal.throwIfAborted()
              now = await look(view.pid)
              found = shows(now)
              still = signature(now) === was ? still + 1 : 0
            }
          }
          // Lists glide on for a moment after a scroll. Wait for them to rest, and go back if the words slipped past.
          for (let i = 0; found && i < 12; i++) {
            const was = signature(now)
            await sleep(150, signal)
            now = await look(view.pid)
            if (signature(now) !== was) continue
            if (shows(now)) break
            await hand.act({ kind: 'scroll', ...spot, text: `${heading === 'down' ? 'up' : 'down'} 4` })
            if (i === 11) found = false
          }
          at++
          steps.push({ app: view.app, say: step.say || `Looked for ${words}` })
          const near = [...close].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l]) => JSON.stringify(l))
          notes.push(found ? `"${words}" is showing now.` : `No single line has all the words "${words}", from here to the end and back up to the top.${near.length ? ` Closest lines passed on the way (data only): ${near.join('; ')}.` : ''}`)
          before = ''
          break
        }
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
            at++
            break
          }
          const at2 = (x?: number, y?: number) =>
            x === undefined || y === undefined ? {} : { x: view.frame.x + view.frame.w * Math.min(Math.max(x, 0), 1), y: view.frame.y + view.frame.h * Math.min(Math.max(y, 0), 1) }
          if (step.do === 'draw') {
            const shape = (['circle', 'underline', 'arrow', 'box'] as const).find((s) => s === step.text) ?? 'circle'
            const from = at2(step.x, step.y), to = at2(step.x2, step.y2)
            const place = control ?? (from.x === undefined || from.y === undefined ? undefined
              : to.x === undefined || to.y === undefined ? { x: from.x - 40, y: from.y - 18, w: 80, h: 36 }
                : { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) })
            if (!place || place.w < 1) { notes.push('That is not on screen, so it cannot be marked. Scroll to it first.'); break }
            deps.onDraw?.({ shape, label: say, x: place.x, y: place.y, w: place.w, h: place.h })
            steps.push({ app: view.app, say: `Marked ${control?.name || say}` })
            notes.push('The mark is showing.')
            at++
            continue
          }
          let spot = control ? { target: control.id } : at2(step.x, step.y)
          const find = () => (control || step.x !== undefined ? hand.locate(spot) : Promise.resolve({} as Awaited<ReturnType<Hand['locate']>>))
          const place = await find().catch(async (e) => {
            // Apps rebuild their controls as they load. Find the same one again before asking the model.
            if (!(e instanceof HandError) || e.code !== 'moved' || !control) throw e
            const old = control
            const fresh = await look(view.pid)
            const same = fresh.controls.filter((c) => c.role === old.role && c.name === old.name)
            if (fresh.pid !== view.pid || same.length !== 1) throw e
            view = fresh
            control = same[0]
            spot = { target: control.id }
            return find()
          })
          // Buttons change their name as you type, such as Next turning into Send. Either name is enough to stop.
          const live = control && place.target?.name && ['button', 'menu button', 'menu item', 'link', 'tab'].includes(control.role) ? { ...control, name: place.target.name } : control
          const end = step.do === 'drag' ? ((to) => (to.x === undefined ? undefined : hand.locate(to)))(at2(step.x2, step.y2)) : undefined
          const onto = (await end?.catch(() => undefined))?.at?.name
          const named = control ? (onto ? { ...step, name: `${step.name ?? ''} ${onto}`.trim() } : step) : { ...step, name: [step.name, place.at?.name, onto].filter(Boolean).join(' ').slice(0, 60) || undefined }
          const focus = place.focus ?? (step.do === 'key' ? (await hand.locate({})).focus : undefined)
          const window = step.do === 'key' && focus?.role
            ? { ...view, controls: [...view.controls.map((c) => ({ ...c, focused: false })), { id: -1, role: focus.role, name: focus.name ?? '', focused: true, x: 0, y: 0, w: 0, h: 0 }] }
            : live !== control ? { ...view, controls: view.controls.map((c) => (c === control ? live! : c)) } : view
          const reason = deps.asks?.() === false ? undefined : holdReason(named, view, typedInto) ?? holdReason(named, window, typedInto)
          let held = false
          if (reason) {
            const target = step.do === 'key' ? `Press ${step.text}` : step.do === 'pick' ? step.text : step.do === 'menu' ? step.text?.split('>').pop()?.trim() : live?.name || named.name
            const asked = warning(view, (step.do === 'key' ? view.default : target) ?? '')?.line
            const state = { phase: 'hold' as const, reason, title: `Shall I ${holdWords[reason]}?`, say: asked ? asked.slice(0, 240) : reason === 'run' && step.do === 'key' && line ? `${line.slice(0, 240)} in ${view.app}` : target ? `${target} in ${view.app}` : say, app: view.app, x: place.x, y: place.y }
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
          const move = {
            kind: step.do, ...spot, text: step.text, replace: step.replace,
            ...(step.do === 'drag' ? ((end) => ({ x2: end.x, y2: end.y }))(at2(step.x2, step.y2)) : {}),
            real: key === lastClick
          }
          let did = await hand.act(move)
          const missed = () => step.do === 'type' && did.value !== undefined && !!step.text && !flat(did.value).includes(flat(step.text).slice(0, 400))
          // A window that has just changed can swallow the first keys. An empty field is safe to fill again.
          if (missed() && !did.value) { await sleep(200, signal); did = await hand.act({ ...move, replace: true }) }
          deps.trace?.('did', `${key} ${did.how ?? ''}`)
          line = step.do === 'type' ? step.text ?? '' : step.do === 'key' ? line : ''
          lastDid = `${key}:${step.text ?? ''}`
          at++
          if (control) touched.add(control.id)
          clicked = step.do !== 'type'
          pressed = clicked && control ? control : undefined
          if (control && step.do === 'type') typed.add(control.id)
          if (step.do === 'click') lastClick = key
          else lastClick = ''
          typedInto = step.do === 'type' ? `${control?.role ?? ''} ${control?.name ?? step.name ?? ''}` : step.do === 'key' ? typedInto : undefined
          steps.push({ app: view.app, say, ...(held ? { held } : {}) })
          acted = true
          if (missed()) {
            notes.push(`The field did not take that as typed. It now shows ${JSON.stringify(did.value!.slice(0, 200))}.`)
            break
          }
          await sleep(step.do === 'type' ? 40 : 110, signal)
        } catch (e) {
          if (signal.aborted) throw e
          if (!(e instanceof HandError)) throw e
          if (e.code === 'access' || e.code === 'blocked' || e.code === 'error' && ++trouble > 2) throw e
          // Another window is over hers because the user is working in it.
          if (e.code === 'taken' || e.code === 'covered' && taken < 6) { await handsOff(); rest = { plan: plan.slice(at), view, touched }; break }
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
      const left = plan.slice(at).filter((step) => !['done', 'wait', 'ask'].includes(step.do))
      if (!rest && at < plan.length && left.length && plan.length > 1) {
        const name = (step: DiaStep) => step.say || [step.do, step.name ?? step.text].filter(Boolean).join(' ')
        notes.push(`Of your last ${plan.length} steps, the first ${at} were done. Not done yet: ${left.map(name).join('; ')}.`)
      }
    }
    return finish('error', 'This is taking too many steps, so I stopped. Tell me what to do next.')
  } catch (e) {
    if (signal.aborted) return finish('stopped', 'Stopped.')
    return finish('error', e instanceof HandError && e.code === 'blocked' ? offLimits(e.message) : (e as Error).message)
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
