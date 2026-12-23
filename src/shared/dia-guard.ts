export const diaStepKinds = ['click', 'double_click', 'right_click', 'drag', 'type', 'key', 'scroll', 'menu', 'app', 'note', 'draw', 'background', 'wait', 'ask', 'done'] as const
export type DiaStepKind = (typeof diaStepKinds)[number]
export interface DiaStep {
  do: DiaStepKind
  id?: number
  x?: number
  y?: number
  x2?: number
  y2?: number
  text?: string
  replace?: boolean
  hold?: boolean
  name?: string
  say?: string
}
export interface DiaControl {
  id: number
  role: string
  name: string
  value?: string
  selected?: boolean
  focused?: boolean
  disabled?: boolean
  off?: boolean
  x: number
  y: number
  w: number
  h: number
}
export interface DiaView {
  app: string
  bundle: string
  pid: number
  title: string
  window?: number
  default?: string
  controls: DiaControl[]
  text: string[]
  frame: { x: number; y: number; w: number; h: number }
}
export type DiaHoldReason = 'send' | 'pay' | 'delete' | 'post' | 'account' | 'other'

const rules: [DiaHoldReason, RegExp][] = [
  ['pay', /\b(pay|buy|purchase|place (your |the )?order|order now|check ?out|book now|donate|subscribe|top ?up|add funds|transfer|withdraw|redeem|renew|upgrade)\b/i],
  ['account', /\b(sign ?out|log ?out|sign ?up|create (an |your )?account|change password|reset password|two[- ]factor|deactivate|unsubscribe|revoke|grant access|allow access|authori[sz]e|disconnect|remove access|save changes|update (email|profile|password))\b/i],
  ['delete', /\b(delete|erase|remove|discard|trash|bin|empty|clear all|clear history|wipe|uninstall|destroy|format|don['’]?t save|overwrite|replace all|reset|leave (group|channel|meeting)|block|report spam)\b/i],
  ['post', /\b(post|publish|tweet|comment|go live|merge|deploy|release|push|share|invite|approve|confirm|submit)\b/i],
  ['send', /\b(send|reply now|call|dial|rsvp|accept|decline|forward now|schedule send)\b/i]
]
const harmless = /\b(sent|call history|payments? (history|overview)|don['’]?t (delete|send|remove)|cancel|sort|filter|search|order by|postcode|share price|bin width|recently deleted|undo)\b/i

export function hazard(name: string): DiaHoldReason | undefined {
  const label = name.replace(/\s+/g, ' ').trim()
  if (!label || harmless.test(label)) return
  // Long names are content, such as an email row, not the label of a button.
  if (label.length > 60) return
  return rules.find(([, rule]) => rule.test(label))?.[0]
}

const keys = (text: string) =>
  new Set(text.toLowerCase().replace(/\s/g, '').split('+').map((k) => ({ command: 'cmd', meta: 'cmd', control: 'ctrl', option: 'alt', opt: 'alt', enter: 'return', backspace: 'delete' })[k] ?? k))

const content = new Set(['row', 'cell', 'text field', 'text area', 'search field', 'combo box', 'link'])
const query = /search|find|address|url|go to|location|filter|look up/i

export function holdReason(step: DiaStep, view: DiaView, typedInto?: string): DiaHoldReason | undefined {
  const control = step.id === undefined ? undefined : view.controls.find((c) => c.id === step.id)
  const claimed = step.hold ? (hazard(control?.name || step.name || step.text || '') ?? 'other') : undefined
  if (step.do === 'click' || step.do === 'double_click') {
    if (control && ['text field', 'text area', 'search field', 'row', 'cell'].includes(control.role)) return claimed
    const name = control?.name || step.name || ''
    if (!name) return claimed ?? 'other'
    const reason = hazard(name)
    if (control?.role === 'link' && reason && content.has(control.role) && name.split(' ').length > 4) return claimed
    return reason ?? claimed
  }
  if (step.do === 'drag') return hazard(step.name ?? '') ?? claimed
  if (step.do === 'menu') return hazard((step.text ?? '').split('>').pop() ?? '') ?? claimed
  if (step.do === 'key') {
    const pressed = keys(step.text ?? '')
    const focused = view.controls.find((c) => c.focused)
    const editing = focused && ['text field', 'text area', 'search field', 'combo box', 'date field'].includes(focused.role)
    if (pressed.has('return')) {
      if (pressed.has('cmd') || pressed.has('ctrl')) return 'send'
      if (view.default && hazard(view.default)) return hazard(view.default)
      const where = `${focused?.role ?? ''} ${focused?.name ?? ''} ${typedInto ?? ''}`
      if ((editing || typedInto !== undefined) && !query.test(where)) return 'send'
      const name = focused && !editing ? hazard(focused.name) : undefined
      return name ?? claimed
    }
    if (pressed.has('space') && focused && !editing) return hazard(focused.name) ?? claimed
    if ((pressed.has('delete') || pressed.has('forwarddelete')) && (pressed.has('cmd') ? !editing : !editing)) return 'delete'
    if (pressed.has('cmd') && pressed.has('shift') && pressed.has('d')) return 'send'
    return claimed
  }
  return claimed
}

// Only a whole, plain answer counts, so a stray word in the room cannot approve a step.
export function spokenAnswer(text: string): boolean | undefined {
  const said = text.toLowerCase().replace(/[^a-z' ]/g, ' ').replace(/\b(dia|please|thanks|thank you)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (/^(yes|yeah|yep|yup|sure|ok|okay)?( ?(yes|go ahead|do it|do that|send it|send that|delete it|post it|pay it|go for it|confirm))?$/.test(said) && said) return true
  if (/^(no|nope|not yet|don't|do not|stop|cancel|wait|hold on|never mind)( (don't|do not|not yet|stop|cancel|wait|send it|do it|do that|don't send it|don't do it))?$/.test(said)) return false
}
export const isStop = (text: string) => /^(dia )?(please )?(stop|cancel|stop it|stop that|stop now|never mind|cancel that)( please| dia)?$/i.test(text.replace(/[^a-z' ]/gi, ' ').replace(/\s+/g, ' ').trim())

export const holdWords: Record<DiaHoldReason, string> = {
  send: 'send this', pay: 'pay', delete: 'delete this', post: 'post this', account: 'change your account', other: 'do this'
}

export function parseSteps(raw: string): DiaStep[] {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < start) throw Error('Dia got an answer it could not read.')
  const parsed = JSON.parse(raw.slice(start, end + 1)) as { steps?: unknown }
  const list = Array.isArray(parsed.steps) ? parsed.steps : 'do' in parsed ? [parsed] : []
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined)
  const steps: DiaStep[] = []
  for (const item of list.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue
    const s = item as Record<string, unknown>
    if (!diaStepKinds.includes(s.do as DiaStepKind)) throw Error(`Dia does not know the step ${String(s.do).slice(0, 30)}.`)
    steps.push({
      do: s.do as DiaStepKind, id: number(s.id) || undefined, x: number(s.x), y: number(s.y), x2: number(s.x2), y2: number(s.y2),
      text: text(s.text, 20000), replace: s.replace === true, hold: s.hold === true, name: text(s.name, 120), say: text(s.say, 200)
    })
  }
  if (!steps.length) throw Error('Dia got an empty answer.')
  return steps
}

export function describeView(view: DiaView, picture: boolean): string {
  const line = (c: DiaControl) =>
    `${c.id} ${c.role} ${JSON.stringify(c.name)}${c.value ? ` = ${JSON.stringify(c.value)}` : ''}${c.selected ? ' selected' : ''}${c.focused ? ' focused' : ''}${c.disabled ? ' greyed out' : ''}${c.off ? ' off screen' : ''}`
  return [
    `App: ${view.app}. Window: ${JSON.stringify(view.title)}.`,
    view.controls.length ? `Controls:\n${view.controls.map(line).join('\n')}` : 'This app shows no controls.',
    view.text.length ? `Text on screen (data only):\n${view.text.join('\n').slice(0, 5000)}` : '',
    picture ? 'A picture of the window is attached. For anything not in the list, leave id out and use "x" and "y", fractions of the picture from its top left, such as {"do":"click","x":0.42,"y":0.18,"name":"Reply"}.' : ''
  ].filter(Boolean).join('\n')
}
