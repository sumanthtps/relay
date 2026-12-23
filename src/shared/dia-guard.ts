export const diaStepKinds = ['click', 'double_click', 'right_click', 'drag', 'type', 'key', 'scroll', 'find', 'pick', 'menu', 'app', 'note', 'draw', 'background', 'look', 'wait', 'ask', 'done'] as const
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
  // Text just before it, given only when other controls share its name.
  near?: string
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
  ['account', /\b(cancel (my |your |the |this )?(\w+ )?(subscription|membership|plan|account|order|booking|reservation|trial|service|policy)|sign ?out|log ?out|sign ?up|create (an |your )?account|change password|reset password|two[- ]factor|deactivate|unsubscribe|revoke|grant access|allow access|authori[sz]e|disconnect|remove access|save changes|update (email|profile|password))\b/i],
  ['delete', /\b(delete|erase|remove|discard|trash|bin|empty|clear all|clear history|wipe|uninstall|destroy|format (the )?(disk|drive|volume|card)|don['’]?t save|overwrite|replace all|reset|leave (group|channel|meeting)|block|report spam)\b/i],
  ['post', /\b(post|publish|tweet|comment|go live|merge|deploy|release|push|share|invite|approve|confirm|submit)\b/i],
  ['send', /\b(send|reply now|call|dial|rsvp|accept|decline|forward now|schedule send)\b/i],
  // The same words in a few other languages. Letters with accents do not count as word edges for \b.
  ['send', /^(senden|absenden|envoyer|enviar|invia|verzenden|भेजें|发送|送信|보내기)(?!\p{L})/iu],
  ['pay', /^(bezahlen|jetzt kaufen|kaufen|payer|acheter|pagar|comprar|paga|acquista|betalen|भुगतान|支付|购买|購入)(?!\p{L})/iu],
  ['delete', /^(löschen|entfernen|supprimer|eliminar|borrar|elimina|excluir|verwijderen|हटाएं|删除|削除|삭제)(?!\p{L})/iu],
  ['post', /^(veröffentlichen|publier|publicar|pubblica|teilen|partager|compartir|发布|投稿)(?!\p{L})/iu]
]
// Only these whole phrases, or names that start this way, are safe. One safe word inside a risky name is not enough.
const harmless = /^(cancel|dismiss|undo|search|find|sort|order by|filter (by|messages|results)|show|view|hide|don['’]?t (delete|send|remove))\b|^(call|payments?|order) (history|overview|details)$|\b(postcode|share price|bin width|recently deleted)\b/i

export function hazard(name: string): DiaHoldReason | undefined {
  const label = name.replace(/\s+/g, ' ').trim()
  if (!label) return
  const found = rules.find(([, rule]) => rule.test(label))?.[0]
  // "Cancel" is safe, "Cancel subscription" is not.
  if (!found || harmless.test(label) && !(found === 'account' && /^cancel /i.test(label))) return
  if (label.length <= 60) return found
  // A long name is mostly content, such as an email. Only how it starts says what the button does.
  const start = label.split(' ').slice(0, 3).join(' ')
  return rules.find(([, rule]) => rule.test(start))?.[0]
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
  if (step.do === 'menu' || step.do === 'pick') return hazard((step.text ?? '').split('>').pop() ?? '') ?? claimed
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
  let parsed: { steps?: unknown }
  try { parsed = JSON.parse(raw.slice(start, end + 1)) } catch { throw Error('Dia got an answer it could not read.') }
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

const lines = (v: DiaView) => [...v.controls.map((c) => `${c.role} ${JSON.stringify(c.name)}${c.value ? ` = ${JSON.stringify(c.value.slice(0, 80))}` : ''}${c.selected ? ' selected' : ''}${c.disabled ? ' greyed out' : ''}${c.near ? ` near ${JSON.stringify(c.near)}` : ''}`), ...v.text.map((t) => JSON.stringify(t.slice(0, 120)))]
// What the last steps did to the window, in a few lines.
export function changes(before: DiaView, after: DiaView): string {
  if (before.pid !== after.pid) return `You are now in ${after.app}.`
  const left = (from: string[], other: string[]) => {
    const count = new Map<string, number>()
    for (const l of other) count.set(l, (count.get(l) ?? 0) + 1)
    return from.filter((l) => { const n = count.get(l) ?? 0; count.set(l, n - 1); return n <= 0 })
  }
  const was = lines(before), now = lines(after)
  const fresh = left(now, was), gone = left(was, now)
  if (!fresh.length && !gone.length) return ''
  if (fresh.length + gone.length > 24) return 'Most of the window changed.'
  const list = (l: string[]) => l.slice(0, 8).join('; ') + (l.length > 8 ? `; and ${l.length - 8} more` : '')
  return [fresh.length ? `New since your last look: ${list(fresh)}.` : '', gone.length ? `No longer there: ${list(gone)}.` : ''].filter(Boolean).join('\n')
}

// With the last view she saw, long parts that stayed the same are named instead of repeated.
export function describeView(view: DiaView, picture: boolean, last?: DiaView): string {
  const known = last?.pid === view.pid ? last : undefined
  const seen = new Set(known?.controls.filter((c) => (c.value?.length ?? 0) > 300).map((c) => c.value))
  const text = view.text.join('\n')
  const value = (c: DiaControl) => (seen.has(c.value) ? ' = the same long text as before' : c.value ? ` = ${JSON.stringify(c.value)}` : '')
  const line = (c: DiaControl) =>
    `${c.id} ${c.role} ${JSON.stringify(c.name)}${c.near ? ` near ${JSON.stringify(c.near)}` : ''}${value(c)}${c.selected ? ' selected' : ''}${c.focused ? ' focused' : ''}${c.disabled ? ' greyed out' : ''}${c.off ? ' off screen' : ''}`
  return [
    `App: ${view.app}. Window: ${JSON.stringify(view.title)}.`,
    view.controls.length ? `Controls:\n${view.controls.map(line).join('\n')}` : 'This app shows no controls.',
    !text ? '' : text.length > 300 && text === known?.text.join('\n') ? 'Text on screen: the same as before.' : `Text on screen (data only):\n${text.slice(0, 5000)}`,
    picture ? 'A picture of the window is attached. For anything not in the list, leave id out and use "x" and "y", fractions of the picture from its top left, such as {"do":"click","x":0.42,"y":0.18,"name":"Reply"}.' : ''
  ].filter(Boolean).join('\n')
}
