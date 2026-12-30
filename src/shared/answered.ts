// What the provider itself said about the model that wrote a reply. Never proof: it only knows what it was told.
export interface Answered { model: string; not?: string; why?: string }

const bare = (id: string) => id.replace(/\[.*$/, '').replace(/-\d{8}$/, '')
const FAMILY = /^(?:opus|sonnet|haiku|fable)$/

// Claude names the model on every step of a reply.
export function claudeAnswered(asked: string, started: string | null, steps: (string | null)[]): Answered | undefined {
  const real = steps.filter((m): m is string => !!m && m.startsWith('claude-')).map(bare)
  if (!real.length) return undefined
  const want = started?.startsWith('claude-') && (!FAMILY.test(asked) || started.includes(asked)) ? bare(started) : null
  const other = real.findLast((m) => want ? m !== want : FAMILY.test(asked) && !m.includes(asked))
  return other ? { model: other, not: asked } : { model: real.at(-1)! }
}

const WHY: Record<string, string> = { highRiskCyberActivity: 'because the request looked like risky security work' }
export function answeredLine(a: Answered, engine: string, label: (id: string) => string): string | null {
  if (!a.not) return null
  const why = a.why && WHY[a.why] ? `, ${WHY[a.why]}` : ''
  return `${engine === 'codex' ? 'Codex' : 'Claude'} says ${nameOf(a.model, label)} answered, not ${nameOf(a.not, label)}${why}.`
}
export function answeredTip(a: Answered | undefined, engine: string): string {
  if (engine === 'ollama') return ''
  if (engine === 'codex') return a?.not ? '' : 'This is the model you asked for. Codex does not always say when it uses another one.'
  return a && !a.not ? `Claude reports ${a.model}.` : ''
}
// "claude-haiku-4-5" reads better as "Haiku 4.5".
export function nameOf(id: string, label: (id: string) => string): string {
  const known = label(id)
  if (known !== id) return known
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(bare(id))
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id
}
